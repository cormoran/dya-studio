import {
  createQuota,
  parseResponse,
  parseConversation,
  outputSchema,
} from "../../../scripts/settingsAiPolicy";

const operations = { edits: [["swap", 0, "A", "S"]], changes: [] };
const reply = "あ".repeat(1000);
test("the prompt schema and server enforce the same reply limit", () => {
  expect(JSON.parse(outputSchema).properties.reply.maxLength).toBe(1000);
  expect(parseResponse({ reply, operations }, "keymap")).toEqual({
    reply,
    operations,
  });
  expect(() =>
    parseResponse({ reply: reply + "a", operations }, "keymap"),
  ).toThrow();
  expect(
    parseResponse(
      { reply: "discard this text", operations: null },
      "subsystems",
    ),
  ).toEqual({ reply: "", operations: null });
});
test.each([
  { reply, operations, extra: true },
  { reply, operations: { ...operations, tab: "settings", continue: true } },
  { reply, operations: { ...operations, edits: [["save"]] } },
  { reply, operations: { ...operations, edits: [["swap", 0, "A"]] } },
  { reply, operations: { tab: "external", continue: false } },
  { reply, operations: { tab: "home", continue: false } },
  { reply, operations: { ...operations, changes: [{ id: 0, value: true }] } },
  {
    reply,
    operations: { ...operations, edits: Array(33).fill(["addLayer", "X"]) },
  },
  {
    reply,
    operations: { ...operations, edits: [["macro", "new", [["run", "test"]]]] },
  },
])("rejects invalid or out-of-scope commands %#", (value) => {
  expect(() => parseResponse(value, "keymap")).toThrow();
});
test("preserves legacy Home turns without offering Home as a destination", () => {
  expect(outputSchema).not.toContain('"home"');
  const turns = [
    {
      role: "user",
      content: JSON.stringify({ tab: "subsystems", full: {}, request: "home" }),
    },
    {
      role: "assistant",
      content: JSON.stringify({
        message: "Opening Home",
        operations: { tab: "home", continue: false },
      }),
    },
    {
      role: "user",
      content: JSON.stringify({ tab: "home", full: {}, request: "keymap" }),
    },
    {
      role: "assistant",
      content: JSON.stringify({
        message: "Opening Keymap",
        operations: { tab: "keymap", continue: false },
      }),
    },
  ];
  expect(() => parseConversation(JSON.stringify(turns.slice(0, 3)))).toThrow();
  const result = parseConversation(
    JSON.stringify([
      ...turns,
      {
        role: "user",
        content: JSON.stringify({
          tab: "subsystems",
          patch: [],
          request: "next",
        }),
      },
    ]),
  );
  expect(result.activeTab).toBe("subsystems");
  expect(result.messages).toHaveLength(5);
});

test("checks request structure and text before inference", () => {
  const body = (request: string, role = "user") =>
    JSON.stringify([
      {
        role,
        content: JSON.stringify({ tab: "subsystems", full: {}, request }),
      },
    ]);
  expect(parseConversation(body("次へ")).activeTab).toBe("subsystems");
  expect(() => parseConversation(body("hello", "system"))).toThrow();
  expect(() => parseConversation(body("x".repeat(1001)))).toThrow();
  expect(() => parseConversation(body(" "))).toThrow();
});
test("rolling quotas return seconds until both windows allow a request", () => {
  const quota = createQuota({
    SETTINGS_AI_REQUESTS_PER_MINUTE: "2",
    SETTINGS_AI_REQUESTS_PER_HOUR: "3",
  });
  const take = (now: number) => quota("127.0.0.1", 10, now);
  expect(quota("::1", 10, 0)).toBe(0);
  expect(quota("::ffff:127.0.0.1", 10, 10)).toBe(0);
  expect(quota("192.0.2.1", 10, 20)).toBe(0);
  expect(take(59999)).toBe(1);
  expect(take(60000)).toBe(0);
  expect(take(60001)).toBe(3540);
  expect(take(3600000)).toBe(0);
  expect(take(3600001)).toBe(1);
  expect(take(3600010)).toBe(0);
  expect(take(3600011)).toBe(60);
});
test("invalid limits fail at startup", () => {
  expect(() => createQuota({ SETTINGS_AI_REQUESTS_PER_MINUTE: "0" })).toThrow();
});

test("token quota waits for enough calls to expire and rejected calls cost nothing", () => {
  const take = createQuota({ SETTINGS_AI_INPUT_TOKENS_PER_HOUR: "100" });
  expect(take("a", 30, 0)).toBe(0);
  expect(take("a", 40, 10000)).toBe(0);
  expect(take("a", 30, 20000)).toBe(0);
  expect(take("a", 50, 30000)).toBe(3580);
  expect(take("b", 100, 30000)).toBe(0);
  expect(take("a", 30, 3600000)).toBe(0);
  expect(take("a", 40, 3610000)).toBe(0);
});

test("replays instructions, omits duplicate success records and identifies unsuccessful edits", () => {
  const turns = [
    {
      role: "user",
      content: JSON.stringify({ tab: "keymap", full: {}, request: "swap" }),
    },
    {
      role: "assistant",
      content: JSON.stringify({
        message: "OK",
        operations,
        applied: ["A ↔ S"],
      }),
    },
    {
      role: "user",
      content: JSON.stringify({ tab: "keymap", patch: [], request: "again" }),
    },
    {
      role: "assistant",
      content: JSON.stringify({
        message: "retry",
        operations,
        notApplied: ["edits[0]"],
        error: "write failed",
      }),
    },
    {
      role: "user",
      content: JSON.stringify({ tab: "keymap", patch: [], request: "retry" }),
    },
  ];
  const body = JSON.stringify(turns);
  const { messages } = parseConversation(body);
  expect(JSON.parse(messages[1].content)).toEqual({ reply: "OK", operations });
  expect(JSON.parse(messages[2].content)).toEqual({
    tab: "keymap",
    patchAfterAppliedOperations: [],
    request: "again",
  });
  expect(JSON.stringify(messages)).not.toContain("A ↔ S");
  expect(JSON.parse(messages[4].content).previousResult).toEqual({
    notApplied: ["edits[0]"],
    error: "write failed",
  });
  expect(JSON.parse(messages[4].content).request).toBe("retry");
});
test("normalizes only omitted sibling edit lists", () => {
  expect(
    parseResponse({ reply, operations: { edits: operations.edits } }, "keymap")
      .operations,
  ).toEqual(operations);
  expect(() =>
    parseResponse(
      { reply, operations: { edits: operations.edits, changes: null } },
      "keymap",
    ),
  ).toThrow();
  expect(() =>
    parseResponse(
      { reply, operations: { edits: operations.edits, tab: "subsystems" } },
      "keymap",
    ),
  ).toThrow();
});

test("accepts a bounded summary only on a fresh full snapshot", () => {
  const body = (summary: string[], data: object) =>
    JSON.stringify([
      {
        role: "user",
        content: JSON.stringify({
          tab: "keymap",
          request: "next",
          summary,
          ...data,
        }),
      },
    ]);
  const summary = ["A ↔ S"];
  expect(
    JSON.parse(
      parseConversation(body(summary, { full: {} })).messages[0].content,
    ).summary,
  ).toEqual(summary);
  expect(() => parseConversation(body(summary, { patch: [] }))).toThrow();
  expect(() =>
    parseConversation(body(Array(13).fill("test"), { full: {} })),
  ).toThrow();
});
