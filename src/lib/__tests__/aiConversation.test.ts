import {
  accumulateUsage,
  AiConversation,
  checkScope,
  diffState,
} from "../aiConversation";

test("preserves all turns and applies deltas per tab even after navigation", () => {
  const chat = new AiConversation();
  const layout = { keys: ["A", "S", "C"] };
  chat.user("keymap", layout, "swap");
  chat.assistant({ message: "ok", applied: ["A ↔ S"] });
  const prefix = JSON.stringify(chat.messages);
  for (let i = 0; i < 6; i++) {
    chat.user("settings", { enabled: true }, "question");
    chat.assistant({ error: "network" });
  }
  layout.keys.reverse();
  chat.user("keymap", layout, "next");
  expect(chat.messages).toHaveLength(15);
  expect(JSON.stringify(chat.messages.slice(0, 2))).toBe(prefix);
  const payloads = chat.messages.map((m) => JSON.parse(m.content));
  expect(payloads[0].full.keys).toEqual(["A", "S", "C"]);
  expect(payloads[2].full.enabled).toBe(true);
  expect(payloads[4].patch).toEqual([]);
  expect(payloads.at(-1)).toEqual({
    tab: "keymap",
    patch: [
      ["set", ["keys", 0], "C"],
      ["set", ["keys", 2], "A"],
    ],
    request: "next",
  });
});
test("deletes from the end and includes added fields", () => {
  expect(diffState({ a: [1, 2, 3], b: 1 }, { a: [1], c: 2 })).toEqual([
    ["delete", ["b"]],
    ["delete", ["a", 2]],
    ["delete", ["a", 1]],
    ["set", ["c"], 2],
  ]);
});
test("navigation is separate from writes and scoped to app tabs", () => {
  checkScope("subsystems", [], [], "settings");
  checkScope("trackball", [["inertia"]], []);
  expect(() => checkScope("subsystems", [], [], "/external")).toThrow();
  expect(() => checkScope("settings", [], [1], "keymap")).toThrow();
  expect(() => checkScope("subsystems", [["swap"]], [])).toThrow();
  expect(() => checkScope("keymap", [["inertia"]], [])).toThrow();
});

test("restores a legacy checkpoint with a Home turn and keeps other tab baselines", () => {
  const chat = new AiConversation();
  chat.user("subsystems", {}, "question");
  chat.assistant({ message: "answer" });
  const checkpoint = chat.checkpoint();
  checkpoint.messages.splice(
    0,
    0,
    {
      role: "user",
      content: JSON.stringify({ tab: "home", full: {}, request: "open" }),
    },
    { role: "assistant", content: JSON.stringify({ message: "ok" }) },
  );
  const restored = AiConversation.resume({
    ...checkpoint,
    snapshots: { ...checkpoint.snapshots, home: {} },
  });
  expect(restored.messages).toEqual(checkpoint.messages);
  restored.user("subsystems", {}, "again");
  expect(JSON.parse(restored.messages.at(-1)!.content).patch).toEqual([]);
});

test("compaction preserves only recent completed actions and resets every tab", () => {
  const chat = new AiConversation();
  chat.user("settings", { secret: "old" }, "old question");
  chat.assistant({
    message: "proposed",
    error: "failed",
  });
  chat.user("subsystems", {}, "move");
  chat.assistant({ destination: "keymap" });
  chat.user("keymap", { keys: ["A", "S"] }, "swap");
  chat.assistant({ applied: ["A ↔ S"] });
  chat.compact();
  expect(chat.messages).toEqual([]);
  chat.user("keymap", { keys: ["S", "A"] }, "next");
  expect(JSON.parse(chat.messages[0].content)).toEqual({
    tab: "keymap",
    summary: ["→ keymap", "A ↔ S"],
    full: { keys: ["S", "A"] },
    request: "next",
  });
  chat.assistant({});
  chat.user("settings", { enabled: true }, "check");
  expect(JSON.parse(chat.messages[2].content)).toEqual({
    tab: "settings",
    full: { enabled: true },
    request: "check",
  });
  chat.assistant({});
  chat.user("keymap", { keys: ["S", "A"] }, "again");
  expect(JSON.parse(chat.messages[4].content).patch).toEqual([]);
});
test("over-limit retry replaces a pending patch once with current full data and a bounded summary", () => {
  const chat = new AiConversation();
  chat.user("settings", { level: 0 }, "first");
  chat.assistant({
    applied: Array.from({ length: 15 }, (_, i) => String(i) + "x".repeat(200)),
  });
  chat.user("settings", { level: 2 }, "pending");
  expect(chat.compactPending()).toBe(true);
  expect(chat.compactPending()).toBe(false);
  const { summary, full, request } = JSON.parse(chat.messages[0].content);
  expect(full).toEqual({ level: 2 });
  expect(request).toEqual("pending");
  expect(summary).toHaveLength(12);
  expect(summary[0]).toHaveLength(160);
  expect(summary[0]).toMatch(/^3/);
});

test("session usage keeps an estimated output total while input and context can shrink", () => {
  const first = accumulateUsage(undefined, {
    input: 16400,
    context: 16400,
    output: 25,
    estimated: true,
  });
  const second = accumulateUsage(first, {
    input: 5000,
    context: 4900,
    output: 35,
  });
  expect(second).toEqual({
    input: 5000,
    context: 4900,
    output: 60,
    estimatedOutput: true,
  });
  expect(
    accumulateUsage(second, { input: 5100, context: 5000, output: 40 }).output,
  ).toBe(100);
});

test("the destination request retains continuation without replaying a navigation operation", () => {
  const chat = new AiConversation();
  chat.user("subsystems", {}, "swap");
  chat.assistant({ message: "switching" });
  chat.user("keymap", { keys: ["A", "S"] }, "swap", { continuation: true });
  expect(JSON.parse(chat.messages[2].content).continuation).toBe(true);
  expect(chat.compactPending()).toBe(true);
  expect(JSON.parse(chat.messages[0].content).continuation).toBe(true);
});

test("shared setting projections match by source and array index across tabs, not display ID", () => {
  const chat = new AiConversation();
  const row = {
    id: 4,
    subsystem: "sensor",
    key: "dpi",
    index: 1,
    source: 1,
    current: 800,
  };
  const other = { ...row, index: 0, id: 0 };
  chat.user("trackball", { settings: [other, { ...row, id: 1 }] }, "read");
  chat.assistant({});
  chat.user("settings", { settings: [row] }, "adjust");
  chat.settingApplied(row, 1000);
  chat.assistant({
    operations: { changes: [{ id: 4, value: 1000 }], edits: [] },
  });
  chat.user(
    "trackball",
    {
      settings: [
        { ...other, current: 900 },
        { ...row, id: 1, current: 1000 },
      ],
    },
    "again",
  );
  expect(JSON.parse(chat.messages.at(-1)!.content).patch).toEqual([
    ["set", ["settings", 0, "current"], 900],
  ]);
});
