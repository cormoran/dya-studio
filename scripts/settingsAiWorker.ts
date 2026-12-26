import { devOrigin, previewId } from "../src/lib/settingsAiSiteKey";
import { previewVerification } from "./previewVerification";
import { system } from "./settingsAiPrompt";
import {
  inputLimit,
  parseConversation,
  reserve,
  type Usage,
} from "./settingsAiPolicy";
import {
  generatePlan,
  type RequestMetrics,
  prepareInput,
  readChat,
  routerModel,
  routerPrivacy,
} from "./settingsAiBackend";
import type { PublicAiError } from "../src/lib/settingsAiErrors";

import {
  eventFor,
  owner,
  type AccessContext,
  type Inference,
} from "./settingsAiStats";
export { AiStats } from "./settingsAiStats";

const api = "/api/settings-ai";
const duration = 1800;
const cookie = "__Host-dya-ai";
type Env = {
  SETTINGS_AI_ORIGIN: string;
  SETTINGS_AI_GATEWAY: string;
  SETTINGS_AI_PR_GATEWAY?: string;
  SETTINGS_AI_SITE_KEY?: string;
  TURNSTILE_SECRET?: string;
  AI_ADMIN?: string;
  STATS?: Env["CLIENTS"];
  CLIENTS: {
    idFromName(name: string): unknown;
    get(id: unknown): { fetch(req: Request): Promise<Response> };
  };
  AI: {
    gateway(name: string): {
      run(query: unknown, options: unknown): Promise<Response>;
    };
  };
};
type Storage = {
  get<T>(key: string): Promise<T | undefined>;
  put(key: string, value: unknown): Promise<void>;
  setAlarm(time: number): Promise<void>;
  deleteAll(): Promise<void>;
};
function json(
  data: unknown,
  status = 200,
  headers: Record<string, string> = {},
) {
  return Response.json(data, {
    status,
    headers: { "Cache-Control": "no-store", ...headers },
  });
}
function fail(reason: PublicAiError, status: number) {
  return json({ reason }, status);
}

export default {
  async fetch(request: Request, env: Env, ctx?: AccessContext) {
    const url = new URL(request.url);
    if (url.pathname === api + "/admin") {
      if (
        request.method !== "GET" ||
        url.origin !== env.SETTINGS_AI_ORIGIN ||
        !env.STATS ||
        !(await owner(env.AI_ADMIN, ctx))
      )
        return fail("verification", 403);
      return env.STATS.get(env.STATS.idFromName("usage")).fetch(
        new Request("https://internal/report"),
      );
    }
    const dev = env.SETTINGS_AI_ORIGIN === devOrigin;
    if (
      dev &&
      url.origin === devOrigin &&
      url.pathname === api + "/preview" &&
      request.method === "GET" &&
      env.SETTINGS_AI_SITE_KEY &&
      env.SETTINGS_AI_PR_GATEWAY
    )
      return previewVerification(
        url.searchParams.get("parent") ?? "",
        env.SETTINGS_AI_SITE_KEY,
      );
    const preview = dev && previewId(url.origin);
    const ip = request.headers.get("CF-Connecting-IP");
    if (
      (!preview && url.origin !== env.SETTINGS_AI_ORIGIN) ||
      ![api, api + "/session"].includes(url.pathname) ||
      request.method !== "POST" ||
      !ip ||
      request.headers.get("Origin") !== url.origin ||
      request.headers.get("Sec-Fetch-Site") !== "same-origin" ||
      request.headers.get("Content-Type")?.split(";")[0].trim() !==
        "application/json"
    )
      return fail("verification", 403);
    if (
      !env.TURNSTILE_SECRET ||
      !(preview ? env.SETTINGS_AI_PR_GATEWAY : env.SETTINGS_AI_GATEWAY)
    )
      return fail("verification", 503);
    return env.CLIENTS.get(
      env.CLIENTS.idFromName(preview ? "pr:" + ip : ip),
    ).fetch(request);
  },
};

async function verifyToken(
  token: string,
  secret: string,
  ip: string,
  host: string,
  version?: string,
) {
  const response = await fetch(
    "https://challenges.cloudflare.com/turnstile/v0/siteverify",
    {
      method: "POST",
      body: new URLSearchParams({ secret, response: token, remoteip: ip }),
      signal: AbortSignal.timeout(10000),
    },
  );
  if (!response.ok) return false;
  const proof = (await response.json()) as {
    success: boolean;
    hostname: string;
    action: string;
    cdata?: string;
  };
  return (
    proof.success === true &&
    proof.hostname === host &&
    (version
      ? proof.action === "settings_ai_pr" && proof.cdata === version
      : proof.action === "settings_ai")
  );
}

// One object per Cloudflare client IP. Keep only random session IDs and usage,
// never prompts or Turnstile tokens. New sessions share the same quota.
export class AiClient {
  private storage: Storage;
  private env: Env;
  private waitUntil?: (job: Promise<void>) => void;
  private attempts: number[] = [];
  constructor(
    state: { storage: Storage; waitUntil?: (job: Promise<void>) => void },
    env: Env,
  ) {
    this.storage = state.storage;
    this.env = env;
    this.waitUntil = state.waitUntil?.bind(state);
  }
  async alarm() {
    await this.storage.deleteAll();
  }
  async fetch(request: Request) {
    const { hostname, pathname, origin } = new URL(request.url);
    const version = previewId(origin);
    // Only reachable through a server-side stub. The public entry point
    // accepts exactly the two API paths above and never forwards this path.
    if (pathname === "/budget") {
      const { retry, times } = reserve(
        (await this.storage.get<Usage[]>("budget")) ?? [],
        Number(request.headers.get("x-input-tokens")),
        Date.now(),
        {
          SETTINGS_AI_REQUESTS_PER_MINUTE: "100",
          SETTINGS_AI_REQUESTS_PER_HOUR: "600",
          SETTINGS_AI_INPUT_TOKENS_PER_HOUR: "5000000",
        },
      );
      if (!retry) {
        await this.storage.put("budget", times);
        await this.storage.setAlarm(Date.now() + 3600000);
      }
      return json({ retry });
    }
    // Bound verification and parsing work per active IP before reading bodies.
    const now = Date.now();
    this.attempts = this.attempts.filter((at) => at > now - 60000);
    if (this.attempts.length >= 60)
      return json({ reason: "quota" }, 429, { "Retry-After": "60" });
    this.attempts.push(now);
    const sessionPath = pathname === api + "/session";
    // Share usage per IP but do not accept cookies minted on another host.
    const sessionKey = "sessions:" + hostname;
    const length = Number(request.headers.get("content-length") ?? Infinity);
    if (length > (sessionPath ? 4096 : 4194304)) return fail("size", 413);
    const id = request.headers
      .get("cookie")
      ?.match(/(?:^|;\s*)__Host-dya-ai=([a-f0-9-]{36})(?:;|$)/)?.[1];
    const sessions =
      (await this.storage.get<Record<string, number>>(sessionKey)) ?? {};
    const ttl = id ? Math.floor(((sessions[id] ?? 0) - Date.now()) / 1000) : 0;
    if (sessionPath) {
      if (ttl > 30) return json({ ttl });
      const { token } =
        ((await request.json().catch(() => null)) as { token?: unknown }) ?? {};
      if (typeof token !== "string" || !token || token.length > 2048)
        return fail("verification", 401);
      const ip = request.headers.get("CF-Connecting-IP");
      if (
        !ip ||
        !this.env.TURNSTILE_SECRET ||
        !(await verifyToken(
          token,
          this.env.TURNSTILE_SECRET,
          ip,
          version ? new URL(devOrigin).hostname : hostname,
          version,
        ).catch(() => false))
      )
        return fail("verification", 403);
      const now = Date.now();
      const active = Object.entries(
        (await this.storage.get<Record<string, number>>(sessionKey)) ?? {},
      ).filter(([, expires]) => expires > now);
      const sid = crypto.randomUUID();
      await this.storage.put(sessionKey, {
        ...Object.fromEntries(active.slice(-63)),
        [sid]: now + duration * 1000,
      });
      await this.storage.setAlarm(now + 3600000);
      return json({ ttl: duration }, 200, {
        "Set-Cookie":
          cookie +
          "=" +
          sid +
          "; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=" +
          duration,
      });
    }
    if (ttl <= 0) return fail("verification", 401);
    const affinity = request.headers.get("x-session-affinity");
    if (!affinity || !/^[a-z0-9-]{16,64}$/i.test(affinity))
      return fail("request", 400);
    let conversation;
    try {
      conversation = parseConversation(await request.text());
    } catch {
      return fail("request", 400);
    }
    // Do not let a stale client start another inference after a final 502.
    if (request.headers.get("x-ai-repair") === "1") return fail("schema", 502);
    const metrics: RequestMetrics = {};
    const prompt = JSON.parse(conversation.messages.at(-1)!.content).request;
    const record = (result: Inference) => {
      const job = this.record(request.headers, version, prompt, result).catch(
        () => {
          console.warn("AI statistics unavailable");
        },
      );
      this.waitUntil?.(job);
    };
    let inFlight: number | undefined;
    try {
      const result = await generatePlan(
        conversation,
        metrics,
        async (messages) => {
          const input = await prepareInput(
            system,
            messages,
            false,
            inputLimit({}),
          );
          if (!input) return { error: "tokens" };
          const { retry, times } = reserve(
            (await this.storage.get<Usage[]>("usage")) ?? [],
            input.tokens,
            Date.now(),
          );
          if (retry) return { error: "quota", retry };
          await this.storage.put("usage", times);
          await this.storage.setAlarm(Date.now() + 3600000);
          const budget = this.env.CLIENTS.get(
            this.env.CLIENTS.idFromName(
              version ? "pr:global-budget" : "global-budget",
            ),
          );
          const allowance = await budget.fetch(
            new Request("https://internal/budget", {
              headers: { "x-input-tokens": String(input.tokens) },
            }),
          );
          if (!allowance.ok) throw Error();
          const global = (await allowance.json()) as { retry: number };
          if (global.retry) return { error: "quota", retry: global.retry };
          const gateway = version
            ? this.env.SETTINGS_AI_PR_GATEWAY
            : this.env.SETTINGS_AI_GATEWAY;
          if (!gateway) throw Error();
          inFlight = input.tokens;
          const response = await this.env.AI.gateway(gateway).run(
            {
              provider: "openrouter",
              endpoint: "chat/completions",
              headers: {
                "x-session-affinity": affinity,
                "Content-Type": "application/json",
              },
              query: {
                model: routerModel,
                provider: routerPrivacy,
                session_id: affinity,
                temperature: 0,
                max_tokens: 2048,
                response_format: { type: "json_object" },
                messages: input.prompt,
              },
            },
            {
              signal: AbortSignal.timeout(30000),
              extraHeaders: {
                "cf-aig-skip-cache": "true",
                "cf-aig-collect-log-payload": "false",
              },
            },
          );
          return readChat(response, input.tokens);
        },
        ({ content, usage }, invalid) => {
          inFlight = undefined;
          record({
            input: usage.input,
            output: usage.output,
            error: invalid ? "schema" : undefined,
            answer: content,
          });
        },
      );
      if (result.error === "tokens")
        return json({ reason: "tokens", ...metrics }, 413);
      if (result.error === "quota")
        return json({ reason: "quota", ...metrics }, 429, {
          "Retry-After": String(result.retry),
        });
      if (result.error === "schema")
        return json({ reason: "schema", ...metrics }, 502);
      return json(result.plan);
    } catch {
      if (inFlight !== undefined)
        record({ input: inFlight, output: 0, error: "service" });
      return json({ reason: "service", ...metrics }, 502);
    }
  }

  private async record(
    headers: Headers,
    version: string | undefined,
    prompt: string,
    result: Inference,
  ) {
    const stats = this.env.STATS;
    if (!stats) return;
    const response = await stats.get(stats.idFromName("usage")).fetch(
      new Request("https://internal/record", {
        method: "POST",
        body: JSON.stringify(eventFor(headers, version, prompt, result)),
      }),
    );
    if (!response.ok) throw Error();
  }
}
