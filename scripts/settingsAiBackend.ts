import { parseResponse, type parseConversation } from "./settingsAiPolicy";
import {
  accumulateUsage,
  type ChatMessage,
  type AiUsage,
} from "../src/lib/aiConversation";

type PromptMessage = ChatMessage | { role: "system"; content: string };

// Use one tokenizer for a consistent budget across providers. Include the
// exact CLI serialization or the chat template with its role overhead.
export async function prepareInput(
  system: string,
  messages: ChatMessage[],
  codex: boolean,
  maxTokens: number,
) {
  const prompt: string | PromptMessage[] = codex
    ? system +
      "\nNever use tools. Return raw JSON without Markdown. Input data:\n" +
      // parseConversation canonicalizes each content as a single JSON line.
      // Avoid double-escaping device data, operation tuples and tab guides.
      messages.map((m) => m.role + ": " + m.content).join("\n")
    : [{ role: "system", content: system }, ...messages];
  const { isWithinTokenLimit } = await import("gpt-tokenizer/model/gpt-4o");
  const tokens = isWithinTokenLimit(prompt, maxTokens, {
    disallowedSpecial: new Set(),
  });
  return tokens === false ? null : { tokens, prompt };
}

export const routerPrivacy = { data_collection: "deny" } as const;
export const routerModel = "deepseek/deepseek-v4.1-flash-1214";
export function chatBackend(provider: string, env: Record<string, string>) {
  const account = encodeURIComponent(env.CLOUDFLARE_ACCOUNT_ID ?? "");
  if (provider === "codex") return;
  if (provider === "cloudflare") {
    if (!account || !env.CLOUDFLARE_API_TOKEN) return;
    return {
      provider,
      url: `https://api.cloudflare.com/client/v4/accounts/${account}/ai/v1/chat/completions`,
      headers: { Authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}` },
      params: {
        model: "@cf/deepseek-ai/deepseek-v4.1-flash-1214",
        reasoning_effort: "none",
        max_completion_tokens: 2048,
      },
    };
  }
  if (provider !== "openrouter")
    throw Error(
      "VITE_SETTINGS_AI_PROVIDER must be cloudflare, openrouter or codex",
    );
  const gateway = env.CLOUDFLARE_AI_GATEWAY_ID;
  const auth = env.CLOUDFLARE_AI_GATEWAY_TOKEN;
  const key = env.OPENROUTER_API_KEY;
  const alias = env.OPENROUTER_BYOK_ALIAS;
  const stored = !!alias || !key;
  if (!account || !gateway || (stored && !auth)) return;
  // Gateway only substitutes stored keys when provider Authorization is absent.
  const providerHeaders: Record<string, string> = {};
  if (stored) providerHeaders["cf-aig-byok-alias"] = alias || "default";
  else providerHeaders.Authorization = `Bearer ${key}`;
  return {
    provider,
    url: `https://gateway.ai.cloudflare.com/v1/${account}/${encodeURIComponent(gateway)}/openrouter/chat/completions`,
    headers: {
      ...providerHeaders,
      ...(auth ? { "cf-aig-authorization": `Bearer ${auth}` } : {}),
      "cf-aig-collect-log-payload": "false",
      "cf-aig-skip-cache": "true",
    },
    params: {
      provider: routerPrivacy,
      model: env.OPENROUTER_MODEL || routerModel,
      max_tokens: 2048,
    },
  };
}

export async function runChat(
  backend: NonNullable<ReturnType<typeof chatBackend>>,
  messages: PromptMessage[],
  session: string,
  tokens: number,
) {
  const response = await fetch(backend.url, {
    method: "POST",
    redirect: "error",
    headers: {
      ...backend.headers,
      "x-session-affinity": session,
      "Content-Type": "application/json",
    },
    signal: AbortSignal.timeout(30000),
    body: JSON.stringify({
      ...backend.params,
      // OpenRouter uses the body field for sticky provider routing.
      session_id: backend.provider === "openrouter" ? session : undefined,
      temperature: 0,
      response_format: { type: "json_object" },
      messages,
    }),
  });
  return readChat(response, tokens);
}
type Completion = { content: string; usage: AiUsage };

async function completion(
  content: string,
  tokens: number,
  input?: number,
  output?: number,
  cached?: number,
): Promise<Completion> {
  if (
    typeof input === "number" &&
    Number.isSafeInteger(input) &&
    input > 0 &&
    typeof output === "number" &&
    Number.isSafeInteger(output) &&
    output >= 0
  ) {
    const usage: AiUsage = { input, output, context: tokens };
    if (
      typeof cached === "number" &&
      Number.isSafeInteger(cached) &&
      cached >= 0 &&
      cached <= input
    )
      usage.cached = cached;
    return { content, usage };
  }
  const { encode } = await import("gpt-tokenizer/model/gpt-4o");
  return {
    content,
    usage: {
      context: tokens,
      input: tokens,
      output: encode(content, { disallowedSpecial: new Set() }).length,
      estimated: true,
    },
  };
}

export function readCodex(jsonl: string, tokens: number) {
  let content: string | undefined;
  for (const line of jsonl.trim().split("\n")) {
    const event = JSON.parse(line);
    if (
      event.type === "item.completed" &&
      event.item?.type === "agent_message" &&
      typeof event.item.text === "string"
    )
      content = event.item.text;
    if (event.type === "turn.completed" && content !== undefined)
      return completion(
        content,
        tokens,
        event.usage?.input_tokens,
        event.usage?.output_tokens,
        event.usage?.cached_input_tokens,
      );
  }
  throw Error("Incomplete Codex turn");
}

export async function readChat(response: Response, tokens: number) {
  if (!response.ok) throw Error("AI request failed");
  const data = (await response.json()) as {
    choices: { message: { content: string } }[];
    usage?: {
      prompt_tokens: number;
      completion_tokens: number;
      prompt_tokens_details?: { cached_tokens?: number };
    };
  };
  const content = data.choices?.[0]?.message?.content;
  if (typeof content !== "string") throw Error("Missing AI completion");
  return completion(
    content,
    tokens,
    data.usage?.prompt_tokens,
    data.usage?.completion_tokens,
    data.usage?.prompt_tokens_details?.cached_tokens,
  );
}

// Request-local so a failed repair can still report the first completion.
export type RequestMetrics = { usage?: AiUsage };

// Only model output is repairable. Transport errors and budget failures
// leave immediately. Never copy unvalidated output into the next prompt.
export async function generatePlan(
  conversation: ReturnType<typeof parseConversation>,
  metrics: RequestMetrics,
  infer: (
    messages: ChatMessage[],
  ) => Promise<
    Completion | { error: "tokens" } | { error: "quota"; retry: number }
  >,
  observe?: (completion: Completion, invalid: boolean) => void,
) {
  const { messages, activeTab } = conversation;
  async function attempt(input: ChatMessage[]) {
    const output = await infer(input);
    if ("error" in output) return output;
    metrics.usage = accumulateUsage(metrics.usage, output.usage);
    try {
      const plan = parseResponse(JSON.parse(output.content), activeTab);
      observe?.(output, false);
      return { plan: { ...plan, ...metrics } };
    } catch (error) {
      observe?.(output, true);
      return {
        error: "schema" as const,
        problem:
          error instanceof SyntaxError
            ? "Your previous response was not valid JSON."
            : "Your previous JSON failed validation against the response schema or the allowed operations for this tab.",
      };
    }
  }
  const first = await attempt(messages);
  if (!("problem" in first)) return first;
  const last = messages[messages.length - 1];
  const corrected = {
    ...last,
    content: JSON.stringify({
      ...JSON.parse(last.content),
      formatReminder:
        first.problem +
        ' No operation was applied. Regenerate the same request. Return only a JSON object with reply (string, max 1000 characters) and operations. Use {"changes":[],"edits":[]} for questions, both arrays for edits, {"tab":"keymap","continue":true} for navigation (choose the correct tab and continue flag), {"refresh":true} to request the full current page once, or null for rejection. Respect the current tab. No Markdown or extra fields.',
    }),
  };
  return attempt([...messages.slice(0, -1), corrected]);
}
