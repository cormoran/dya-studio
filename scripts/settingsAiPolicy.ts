import { tabReferences } from "./settingsAiGuides";
import { z } from "zod";
import {
  aiTabs,
  checkScope,
  summaryLimit,
  actionLimit,
} from "../src/lib/aiConversation";

const index = z.int().nonnegative();
const text = z.string().min(1).max(256);
const target = z.union([index, text]);
const step = z.union([text, index, z.tuple([z.enum(["down", "up"]), text])]);
const combo = z
  .strictObject({
    keyPositions: z.array(target),
    binding: text,
    enabled: z.boolean(),
    timeoutMs: index,
    requirePriorIdleMs: index,
    slowReleaseOverride: index,
    layerMask: index,
  })
  .partial();
const edit = z.union([
  z.tuple([z.literal("swap"), index, target, target]),
  z.tuple([z.literal("bind"), index, target, text]),
  z.tuple([z.literal("copy"), index, target, index, target]),
  z.tuple([z.literal("addLayer"), text]),
  z.tuple([z.enum(["revertKey", "defaultKey"]), index, target]),
  z.tuple([
    z.literal("encoder"),
    index,
    index,
    z.enum(["cw", "ccw"]),
    text.nullable(),
    index.nullable(),
  ]),
  z.tuple([z.enum(["saveKeymap", "discardKeymap"])]),
  z.tuple([
    z.enum([
      "selectLayer",
      "deleteMacro",
      "deleteCombo",
      "deleteTapdance",
      "physicalLayout",
      "deleteLayer",
      "restoreLayer",
      "priority",
      "switchProfile",
      "unpair",
      "saveSection",
      "discardSection",
    ]),
    index,
  ]),
  z.tuple([z.literal("profileName"), index, z.string().min(1).max(31)]),
  z.tuple([z.enum(["bleOs", "endpointLayer", "osLayer"]), index, z.int()]),
  z.tuple([
    z.literal("processor"),
    index,
    text,
    z.union([z.number(), z.boolean()]),
  ]),
  z.tuple([z.literal("swapLayers"), index, index]),
  z.tuple([
    z.enum(["layerName", "macroName", "comboName", "tapdanceName"]),
    index,
    text,
  ]),
  z.tuple([
    z.enum([
      "macroTapMs",
      "comboTimeoutMs",
      "comboPriorIdleMs",
      "tapdanceIntervalMs",
    ]),
    index,
  ]),
  z.tuple([z.literal("comboSlowRelease"), z.boolean()]),
  z.tuple([
    z.enum(["inertia", "persistInertia"]),
    index,
    text,
    z.union([index, z.boolean()]),
  ]),
  z.tuple([z.literal("combo"), z.union([index, z.literal("new")]), combo]),
  z.tuple([z.literal("macro"), target, z.array(step).min(1).max(64)]),
  z.tuple([z.literal("tapdance"), target, z.array(text).min(1).max(3)]),
]);
const change = z.strictObject({
  id: index,
  value: z.union([z.boolean(), z.int(), text]),
});
const tab = z.enum(aiTabs);
const historyTab = z.enum([...aiTabs, "home"]);
// The model needs the envelope and the current tab's signatures. Validate
// every returned tuple against the complete union, including history.
function responseFormat<T extends z.ZodType, U extends z.ZodType>(
  item: T,
  destination: U,
) {
  return z.strictObject({
    reply: z.string().max(1000),
    operations: z.union([
      z.null(),
      z.strictObject({ tab: destination, continue: z.boolean() }),
      z.strictObject({
        changes: z.array(change).max(8),
        edits: z.array(item).max(32),
      }),
      z.strictObject({ refresh: z.literal(true) }),
    ]),
  });
}
export const responseSchema = responseFormat(edit, tab);
const historyResponse = responseFormat(edit, historyTab);
export type SettingsAiResponse = z.infer<typeof responseSchema>;
export const outputSchema = JSON.stringify(
  z.toJSONSchema(responseFormat(z.array(z.unknown()).min(1), tab)),
);

const userTurn = z.strictObject({
  tab: historyTab,
  request: z.string().trim().min(1).max(1000),
  continuation: z.literal(true).optional(),
  refreshed: z.literal(true).optional(),
  summary: z.array(z.string().max(actionLimit)).max(summaryLimit).optional(),
  full: z.record(z.string(), z.unknown()).optional(),
  patch: z.array(z.array(z.unknown())).optional(),
});
export function parseConversation(body: string) {
  const messages = z
    .array(
      z.strictObject({
        role: z.enum(["user", "assistant"]),
        content: z.string(),
      }),
    )
    .min(1)
    .parse(JSON.parse(body));
  if (messages.length % 2 === 0) throw Error();
  let current;
  let previousResult: unknown;
  const referenceFor = tabReferences();
  for (const [i, message] of messages.entries()) {
    if (message.role !== (i % 2 ? "assistant" : "user")) throw Error();
    if (message.role === "user") {
      current = userTurn.parse(JSON.parse(message.content));
      if (current.full && current.patch) throw Error();
      if (current.refreshed && !current.full) throw Error();
      if (current.summary && (i !== 0 || !current.full)) throw Error();
      // Derive references from the replayed history, never from the latest
      // tab alone. Older messages must keep their bytes as the chat grows.
      const { tab, request, patch, ...state } = current;
      const reference =
        tab !== "home" && (current.full || patch)
          ? referenceFor(tab)
          : undefined;
      message.content = JSON.stringify({
        tab,
        reference,
        ...state,
        previousResult,
        patchAfterAppliedOperations: patch,
        request,
      });
    } else {
      const history = JSON.parse(message.content);
      const operations =
        history.operations === undefined
          ? { changes: [], edits: [] }
          : history.operations;
      message.content = JSON.stringify(
        historyResponse.parse({ reply: history.message ?? "", operations }),
      );
      previousResult =
        history.error || history.notApplied?.length
          ? { notApplied: history.notApplied, error: history.error }
          : undefined;
    }
  }
  if (!current || (!current.full && !current.patch)) throw Error();
  return { messages, activeTab: tab.parse(current.tab) };
}

export function parseResponse(value: unknown, activeTab: z.infer<typeof tab>) {
  // A missing sibling list means no edits of that kind. Never drop fields,
  // coerce types, or interpret an empty object as permission to write.
  if (value && typeof value === "object" && "operations" in value) {
    const ops = value.operations;
    if (
      ops &&
      typeof ops === "object" &&
      !Array.isArray(ops) &&
      !("tab" in ops) &&
      ("edits" in ops || "changes" in ops)
    ) {
      value = { ...value, operations: { changes: [], edits: [], ...ops } };
    }
  }
  const result = responseSchema.parse(value);
  const ops = result.operations;
  if (!ops) return { reply: "", operations: null };
  if ("edits" in ops) checkScope(activeTab, ops.edits, ops.changes);
  return result;
}

function limit(raw: string | undefined, fallback: number) {
  if (raw === undefined) return fallback;
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n < 1)
    throw Error("Settings AI limits must be positive integers");
  return n;
}

export function inputLimit(env: Record<string, string>) {
  return Math.min(
    limit(env.SETTINGS_AI_MAX_INPUT_TOKENS, 32768),
    limit(env.SETTINGS_AI_INPUT_TOKENS_PER_HOUR, 1_000_000),
  );
}

export type Usage = { at: number; tokens: number };
export function reserve(
  history: Usage[],
  tokens: number,
  now: number,
  env: Record<string, string> = {},
) {
  const minute = limit(env.SETTINGS_AI_REQUESTS_PER_MINUTE, 20);
  const hour = limit(env.SETTINGS_AI_REQUESTS_PER_HOUR, 120);
  const budget = limit(env.SETTINGS_AI_INPUT_TOKENS_PER_HOUR, 1_000_000);
  const times = history.filter((t) => t.at > now - 3600000);
  let retryAt = Math.max(
    (times.at(-minute)?.at ?? -Infinity) + 60000,
    (times.at(-hour)?.at ?? -Infinity) + 3600000,
  );
  // Find the oldest calls that must expire for this prompt to fit.
  let remaining = budget - tokens;
  for (let i = times.length - 1; i >= 0; i--) {
    remaining -= times[i].tokens;
    if (remaining < 0) {
      retryAt = Math.max(retryAt, times[i].at + 3600000);
      break;
    }
  }
  if (retryAt > now) return { retry: Math.ceil((retryAt - now) / 1000), times };
  times.push({ at: now, tokens });
  return { retry: 0, times };
}

// Only loopback sockets pass requestRejection. Share the quota across IPv4,
// IPv6 and Orca, regardless of session IDs or client-supplied proxy headers.
export function createQuota(env: Record<string, string>) {
  reserve([], 0, 0, env); // Validate overrides at startup.
  const byAddress = new Map<string, Usage[]>();
  return (address: string, tokens: number, now = Date.now()) => {
    const ip = address.replace(/^::ffff:/, "");
    const key = ip === "::1" ? "127.0.0.1" : ip;
    for (const [id, history] of byAddress) {
      if (history[history.length - 1].at <= now - 3600000) byAddress.delete(id);
    }
    const { times, retry } = reserve(
      byAddress.get(key) ?? [],
      tokens,
      now,
      env,
    );
    byAddress.set(key, times);
    return retry;
  };
}
