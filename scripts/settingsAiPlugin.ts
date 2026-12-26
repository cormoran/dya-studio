import {
  generatePlan,
  type RequestMetrics,
  chatBackend,
  prepareInput,
  runChat,
  readCodex,
} from "./settingsAiBackend";
import { createQuota, inputLimit, parseConversation } from "./settingsAiPolicy";
import { system } from "./settingsAiPrompt";
import { requestRejection } from "../src/lib/settingsAiRequest";
import { execFile } from "node:child_process";
import { mkdtemp, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadEnv, type Plugin } from "vite";

import {
  codexFailure,
  type settingsAiErrors,
} from "../src/lib/settingsAiErrors";

class CodexError extends Error {
  readonly reason: keyof typeof settingsAiErrors;
  readonly exit?: string | number;
  constructor(reason: keyof typeof settingsAiErrors, exit?: string | number) {
    super(reason);
    this.reason = reason;
    this.exit = exit;
  }
}

async function runCodex(prompt: string, signal: AbortSignal, cwd: string) {
  const { HOME, PATH, CODEX_HOME, USERPROFILE, SystemRoot } = process.env;
  const output = await new Promise<string>((resolve, reject) => {
    const child = execFile(
      "codex",
      [
        "exec",
        "--ephemeral",
        "--json",
        "--ignore-user-config",
        "--skip-git-repo-check",
        "--sandbox",
        "read-only",
        "--model",
        "gpt-6-luna",
        "-c",
        'model_reasoning_effort="low"',
        "-c",
        'web_search="disabled"',
        ...[
          "shell_tool",
          "unified_exec",
          "apps",
          "hooks",
          "image_generation",
          "view_image",
          "multi_agent",
        ].flatMap((feature) => ["--disable", feature]),
        "-",
      ],
      {
        cwd,
        env: { HOME, PATH, CODEX_HOME, USERPROFILE, SystemRoot },
        timeout: 60000,
        signal,
        maxBuffer: 256 * 1024,
        encoding: "utf8",
      },
      (error, stdout, stderr) => {
        if (error)
          reject(
            new CodexError(
              codexFailure(
                { code: error.code ?? undefined, killed: error.killed },
                stderr,
              ),
              error.code ?? undefined,
            ),
          );
        else resolve(stdout);
      },
    );
    child.stdin?.on("error", reject);
    child.stdin?.end(prompt);
  });
  return output;
}

export function settingsAiPlugin(mode: string): Plugin {
  return {
    name: "local-settings-ai",
    apply: "serve",
    async configureServer(server) {
      const env = loadEnv(mode, process.cwd(), [
        "SETTINGS_AI_",
        "CLOUDFLARE_",
        "OPENROUTER_",
        "VITE_SETTINGS_AI_PROVIDER",
      ]);
      const provider = env.VITE_SETTINGS_AI_PROVIDER ?? "cloudflare";
      const quota = createQuota(env);
      const maxTokens = inputLimit(env);
      const backend = chatBackend(provider, env);
      // A stable empty cwd keeps paths in the Codex instruction prefix stable.
      const cwd =
        provider === "codex"
          ? await mkdtemp(join(tmpdir(), "dya-settings-"))
          : undefined;
      if (cwd)
        server.httpServer?.once("close", () => void rmdir(cwd).catch(() => {}));
      server.middlewares.use("/api/settings-ai", async (req, res) => {
        const started = Date.now();
        const metrics: RequestMetrics = {};
        const fail = (
          code: number,
          reason: keyof typeof settingsAiErrors,
          exit?: number | string,
        ) => {
          server.config.logger.warn(
            `[settings-ai] ${provider} HTTP ${code} ${reason} detail=${exit ?? "-"} ${Date.now() - started}ms`,
          );
          res.setHeader("Content-Type", "application/json");
          res.statusCode = code;
          res.end(JSON.stringify({ reason, ...metrics }));
        };
        const address = req.socket.remoteAddress;
        const rejection = requestRejection(
          req.method,
          address,
          req.headers,
          !!server.config.server.https,
        );
        if (!address || rejection)
          return fail(403, "origin", rejection ?? "remote");
        if (!cwd && !backend)
          return fail(
            503,
            provider === "openrouter" ? "routerConfig" : "config",
          );
        try {
          let content = "";
          req.setEncoding("utf8");
          for await (const chunk of req) {
            content += chunk;
            if (content.length > 4 * 1024 * 1024) return fail(413, "size");
          }
          const session = req.headers["x-session-affinity"];
          if (
            typeof session !== "string" ||
            !/^[a-z0-9-]{16,64}$/i.test(session)
          )
            return fail(400, "request");
          let conversation;
          try {
            conversation = parseConversation(content);
          } catch {
            return fail(400, "request");
          }
          // Older clients sent their own repair POST after a schema 502.
          if (req.headers["x-ai-repair"] === "1") return fail(502, "schema");
          const controller = new AbortController();
          res.once("close", () => controller.abort());
          const result = await generatePlan(
            conversation,
            metrics,
            async (messages) => {
              const input = await prepareInput(
                system,
                messages,
                !!cwd,
                maxTokens,
              );
              if (!input) return { error: "tokens" };
              controller.signal.throwIfAborted();
              const retry = quota(address, input.tokens);
              if (retry) return { error: "quota", retry };
              if (cwd && typeof input.prompt === "string")
                return readCodex(
                  await runCodex(input.prompt, controller.signal, cwd),
                  input.tokens,
                );
              if (backend && typeof input.prompt !== "string")
                return runChat(backend, input.prompt, session, input.tokens);
              throw Error();
            },
          );
          if (result.error === "tokens") return fail(413, "tokens");
          if (result.error === "quota") {
            res.setHeader("Retry-After", result.retry);
            return fail(429, "quota");
          }
          if (result.error === "schema") return fail(502, "schema");
          res.setHeader("Content-Type", "application/json");
          res.setHeader("Cache-Control", "no-store");
          res.end(JSON.stringify(result.plan));
        } catch (error) {
          if (error instanceof CodexError)
            return fail(
              error.reason === "timeout" ? 504 : 502,
              error.reason,
              error.exit,
            );
          return fail(
            502,
            provider === "codex"
              ? "cli"
              : provider === "openrouter"
                ? "openrouter"
                : "cloudflare",
          );
        }
      });
    },
  };
}
