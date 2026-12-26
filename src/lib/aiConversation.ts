type SettingRow = {
  subsystem?: string;
  key: string;
  source: number;
  index?: number;
  current: string | boolean | number;
};

export const aiTabs = [
  "keymap",
  "trackball",
  "connection",
  "settings",
  "troubleshooting",
  "subsystems",
] as const;
export type AiTab = (typeof aiTabs)[number];

export function isAiTab(tab: unknown): tab is AiTab {
  return aiTabs.some((id) => id === tab);
}

export function assertTab(tab: unknown): asserts tab is AiTab {
  if (!isAiTab(tab)) throw Error();
}

type Path = (string | number)[];
type Patch = ["set", Path, unknown] | ["delete", Path];

// Arrays use positional paths, including layer/key coordinates. Remove from
// the end so a consumer can replay the operations in order without shifting.
export function diffState(before: unknown, after: unknown): Patch[] {
  const ops: Patch[] = [];
  function visit(a: unknown, b: unknown, path: Path) {
    if (a === b) return;
    if (Array.isArray(a) && Array.isArray(b)) {
      for (let i = a.length - 1; i >= b.length; i--)
        ops.push(["delete", [...path, i]]);
      b.forEach((v, i) => visit(a[i], v, [...path, i]));
    } else if (
      a &&
      b &&
      typeof a === "object" &&
      typeof b === "object" &&
      !Array.isArray(a) &&
      !Array.isArray(b)
    ) {
      const prev = a as Record<string, unknown>;
      for (const key of Object.keys(prev))
        if (!Object.hasOwn(b, key)) ops.push(["delete", [...path, key]]);
      for (const [key, v] of Object.entries(b))
        visit(prev[key], v, [...path, key]);
    } else ops.push(["set", path, b]);
  }
  visit(before, after, []);
  return ops;
}

export type ChatMessage = { role: "user" | "assistant"; content: string };
export type AiUsage = {
  input: number;
  // Subset of the latest input. Absence means the provider did not report it.
  cached?: number;
  output: number;
  context: number;
  estimated?: boolean;
  estimatedOutput?: boolean;
};

// Combine attempts on the server and requests in the browser. Context and
// input always describe the latest inference, even after compaction.
export function accumulateUsage(
  previous: AiUsage | undefined,
  latest: AiUsage,
): AiUsage {
  if (!previous) return latest;
  const usage = { ...latest, output: previous.output + latest.output };
  if (!latest.estimated && (previous.estimated || previous.estimatedOutput))
    usage.estimatedOutput = true;
  return usage;
}

export const compactAt = 24 * 1024;
export const summaryLimit = 12;
export const actionLimit = 160;

export class AiConversation {
  // Keep only confirmed actions, independently of the visible transcript.
  private actions: string[] = [];
  private compacted = false;
  readonly messages: ChatMessage[] = [];
  private readonly snapshots = new Map<AiTab, unknown>();

  checkpoint() {
    return {
      messages: this.messages,
      actions: this.actions,
      compacted: this.compacted,
      snapshots: Object.fromEntries(this.snapshots),
    };
  }

  static resume(data: ReturnType<AiConversation["checkpoint"]>) {
    const chat = new AiConversation();
    if (
      !Array.isArray(data.messages) ||
      data.messages.length % 2 ||
      !Array.isArray(data.actions) ||
      data.actions.length > summaryLimit ||
      !data.actions.every(
        (a) => typeof a === "string" && a.length <= actionLimit,
      ) ||
      typeof data.compacted !== "boolean" ||
      !data.snapshots ||
      typeof data.snapshots !== "object" ||
      Array.isArray(data.snapshots)
    )
      throw Error();
    for (const [i, message] of data.messages.entries()) {
      if (
        message.role !== (i % 2 ? "assistant" : "user") ||
        typeof message.content !== "string"
      )
        throw Error();
      const body = JSON.parse(message.content);
      if (message.role === "user" && body.tab !== "home") assertTab(body.tab);
      chat.messages.push({ role: message.role, content: message.content });
    }
    for (const [tab, state] of Object.entries(data.snapshots)) {
      // Older saved chats can contain a Home turn but never need its snapshot again.
      if (tab === "home") continue;
      assertTab(tab);
      if (!state || typeof state !== "object" || Array.isArray(state))
        throw Error();
      chat.snapshots.set(tab, state);
    }
    chat.actions = data.actions;
    chat.compacted = data.compacted;
    return chat;
  }

  user<T>(
    tab: AiTab,
    state: T,
    request: string,
    { continuation = false, refreshed = false } = {},
  ): T {
    // Detach the diff baseline from the live editor and normalize as sent.
    const current = JSON.parse(JSON.stringify(state));
    const data =
      !refreshed && this.snapshots.has(tab)
        ? { patch: diffState(this.snapshots.get(tab), current) }
        : { full: current };
    this.snapshots.set(tab, current);
    this.messages.push({
      role: "user",
      content: JSON.stringify({
        tab,
        summary:
          this.compacted && !this.messages.length && this.actions.length
            ? this.actions
            : undefined,
        ...data,
        continuation: continuation || undefined,
        refreshed: refreshed || undefined,
        request,
      }),
    });
    // The serialized request above is immutable. Advance this private copy
    // only after individual writes succeed.
    return current;
  }

  settingApplied(row: SettingRow, value: string | boolean | number) {
    // Settings and Trackball may expose the same setting under different IDs.
    for (const tab of ["settings", "trackball"] as const) {
      const state = this.snapshots.get(tab) as
        | { settings?: SettingRow[] }
        | undefined;
      const match = state?.settings?.find(
        (s) =>
          s.subsystem === row.subsystem &&
          s.key === row.key &&
          s.source === row.source &&
          s.index === row.index,
      );
      if (match) match.current = value;
    }
  }

  compact() {
    this.messages.length = 0;
    this.snapshots.clear();
    this.compacted = true;
  }

  // A large patch or newly visited tab can cross the hard limit in one turn.
  compactPending() {
    const last = this.messages.at(-1);
    if (this.messages.length < 3 || last?.role !== "user") return false;
    const { tab, request, continuation, refreshed } = JSON.parse(last.content);
    if (!this.snapshots.has(tab)) return false;
    const state = this.snapshots.get(tab);
    this.compact();
    this.user(tab, state, request, { continuation, refreshed });
    // Keep the original reference held by the in-flight write plan.
    this.snapshots.set(tab, state);
    return true;
  }

  assistant(result: {
    message?: string;
    operations?: unknown;
    notApplied?: string[];
    applied?: string[];
    destination?: AiTab;
    error?: string;
  }) {
    if (result.destination) this.actions.push("→ " + result.destination);
    for (const action of result.applied ?? []) {
      this.actions.push(
        action.length > actionLimit
          ? action.slice(0, actionLimit - 1) + "…"
          : action,
      );
    }
    this.actions = this.actions.slice(-summaryLimit);
    // Successful write descriptions are only for the UI and compaction.
    const { message, operations, error, notApplied } = result;
    this.messages.push({
      role: "assistant",
      content: JSON.stringify({ message, operations, error, notApplied }),
    });
  }
}

export const connectionOps = [
  "priority",
  "switchProfile",
  "unpair",
  "profileName",
  "bleOs",
  "endpointLayer",
  "osLayer",
];
export function checkScope(
  tab: AiTab,
  edits: unknown,
  changes: unknown[],
  next?: unknown,
) {
  if (next !== undefined) assertTab(next);
  if (edits === undefined) edits = [];
  if (
    !Array.isArray(edits) ||
    (next !== undefined && (edits.length || changes.length))
  )
    throw Error();
  if (changes.length && tab !== "settings" && tab !== "trackball")
    throw Error();
  const targets = new Set<string>();
  for (const op of edits) {
    if (!Array.isArray(op)) throw Error();
    const [raw, id, key] = op;
    const name = raw === "persistInertia" ? "inertia" : raw;
    if (name === "saveSection" || name === "discardSection") {
      if (
        changes.length ||
        edits.some((e) => !["saveSection", "discardSection"].includes(e[0])) ||
        (tab !== "settings" && tab !== "trackball")
      )
        throw Error();
    } else if (
      tab !==
      (connectionOps.includes(name)
        ? "connection"
        : name === "inertia" || name === "processor"
          ? "trackball"
          : "keymap")
    )
      throw Error();
    if (
      [
        "switchProfile",
        "unpair",
        "priority",
        "saveKeymap",
        "discardKeymap",
      ].includes(name) &&
      (edits.length !== 1 || changes.length)
    )
      throw Error();
    if (tab !== "keymap") {
      const target = JSON.stringify([
        name.endsWith("Section") ? "section" : name,
        id,
        name === "processor" || name === "inertia" ? key : null,
      ]);
      if (targets.has(target)) throw Error();
      targets.add(target);
    }
  }
}
