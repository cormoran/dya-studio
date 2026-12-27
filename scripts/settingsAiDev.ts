// Only the dev deployment includes this entry point.
import { devOrigin } from "../src/lib/settingsAiSiteKey";
import { accessContext } from "./settingsAiAccess";
import { generatePlan } from "./settingsAiBackend";
import { parseConversation } from "./settingsAiPolicy";
import { eventFor, type AccessContext } from "./settingsAiStats";
import worker from "./settingsAiWorker";
export { AiClient, AiStats } from "./settingsAiWorker";

type Env = Parameters<typeof worker.fetch>[1] & {
  AI_CHECK_AUD?: string;
  AI_ACCESS_ISSUER?: string;
};

function adminAudience(config?: string): unknown {
  try {
    return config && JSON.parse(config)?.aud;
  } catch {
    return undefined;
  }
}

export default {
  async fetch(request: Request, env: Env, ctx?: AccessContext) {
    const url = new URL(request.url);
    const check = url.pathname === "/api/settings-ai/check";
    const admin = url.pathname === "/api/settings-ai/admin";
    // The static assets router does not forward the native Access context.
    if (
      !ctx?.access &&
      url.origin === devOrigin &&
      env.SETTINGS_AI_ORIGIN === devOrigin &&
      ((check && request.method === "POST") ||
        (admin && request.method === "GET"))
    )
      ctx = await accessContext(
        request,
        env.AI_ACCESS_ISSUER,
        check ? env.AI_CHECK_AUD : adminAudience(env.AI_ADMIN),
      );
    if (!check) return worker.fetch(request, env, ctx);
    // Dedicated Access application with Service Auth only. No identity header
    // supplied by the caller can select the audience or the storage object.
    if (
      request.method !== "POST" ||
      env.SETTINGS_AI_ORIGIN !== devOrigin ||
      url.origin !== devOrigin ||
      !env.AI_CHECK_AUD ||
      ctx?.access?.aud !== env.AI_CHECK_AUD ||
      !env.STATS
    )
      return new Response(null, {
        status: 403,
        headers: { "Cache-Control": "no-store" },
      });
    const stats = env.STATS.get(
      env.STATS.idFromName("check:" + crypto.randomUUID()),
    );
    const visitor = crypto.randomUUID();
    for (const [keyboard, share] of [
      ["Check A", "1"],
      ["Check B", "0"],
    ]) {
      const prompt = share === "1" ? "shared request" : "private request";
      const headers = new Headers({
        "x-ai-visitor": visitor,
        "x-ai-keyboard": keyboard,
        "x-ai-error-details": share,
      });
      const conversation = parseConversation(
        JSON.stringify([
          {
            role: "user",
            content: JSON.stringify({
              tab: "subsystems",
              full: {},
              request: prompt,
            }),
          },
        ]),
      );
      // Exercise the same schema rejection, repair, privacy and aggregation
      // paths without accepting arbitrary text or spending inference quota.
      const events: ReturnType<typeof eventFor>[] = [];
      const result = await generatePlan(
        conversation,
        {},
        async () => ({
          content: events.length
            ? '{"reply":"success","operations":{"changes":[],"edits":[]}}'
            : share === "1"
              ? "<shared output>"
              : "private output",
          usage: { input: 10, output: 3, context: 10 },
        }),
        ({ usage, content }, invalid) => {
          events.push(
            eventFor(headers, undefined, prompt, {
              input: usage.input,
              output: usage.output,
              answer: content,
              error: invalid ? "schema" : undefined,
            }),
          );
        },
      );
      if (result.error) throw Error("Unexpected verification plan");
      for (const event of events) {
        const response = await stats.fetch(
          new Request("https://internal/record", {
            method: "POST",
            body: JSON.stringify(event),
          }),
        );
        if (!response.ok) throw Error("Verification storage failed");
      }
    }
    return stats.fetch(new Request("https://internal/report"));
  },
};
