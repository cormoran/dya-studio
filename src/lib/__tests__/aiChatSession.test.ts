import {
  aiChatKey,
  clearSavedChat,
  expireSavedChats,
  newChat,
  restoreChat,
  saveChat,
} from "../aiChatSession";

const first = aiChatKey(new Uint8Array([1, 2, 3]))!;
const second = aiChatKey(new Uint8Array([1, 2, 4]))!;
const fiveMinutes = 300_000;

function example() {
  const chat = newChat();
  chat.history.push({ request: "swap", reply: "ok", applied: ["A ↔ S"] });
  chat.usage = { input: 3000, output: 35, context: 2800, cached: 1200 };
  const expected = chat.conversation.user(
    "keymap",
    { keys: ["A", "S"] },
    "swap",
  );
  expected.keys.reverse();
  chat.conversation.assistant({
    message: "ok",
    operations: { changes: [], edits: [["swap", 0, "A", "S"]] },
    applied: ["A ↔ S"],
  });
  return chat;
}
beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  jest.restoreAllMocks();
  sessionStorage.clear();
  expireSavedChats();
  jest.useRealTimers();
});
test("separate keyboard and Demo sessions resume confirmed history, affinity, usage and projected diffs only", () => {
  const chat = example();
  saveChat(first, chat);
  expect(restoreChat(second)).toBeUndefined();
  expect(restoreChat(aiChatKey(undefined, true))).toBeUndefined();
  const other = example();
  saveChat(second, other);
  const resumed = restoreChat(first)!;
  expect(resumed.session).toBe(chat.session);
  expect(resumed.history).toEqual(chat.history);
  expect(resumed.usage).toEqual(chat.usage);
  expect(resumed.conversation.messages).toEqual(chat.conversation.messages);
  resumed.conversation.user("keymap", { keys: ["S", "A"] }, "check");
  expect(
    JSON.parse(resumed.conversation.messages.at(-1)!.content).patch,
  ).toEqual([]);
  saveChat(first, resumed);
  expect(restoreChat(first)!.conversation.messages).toHaveLength(2);
  clearSavedChat(first);
  expect(restoreChat(first)).toBeUndefined();
  expect(restoreChat(second)?.session).toBe(other.session);
});
test("restores visual dividers and the compaction summary but no stale snapshots", () => {
  const chat = example();
  chat.conversation.compact();
  chat.history.push("refresh", "compaction");
  saveChat(first, chat);
  const restored = restoreChat(first)!;
  expect(restored.history.slice(-2)).toEqual(["refresh", "compaction"]);
  restored.conversation.user("keymap", { keys: ["A", "S"] }, "check");
  expect(JSON.parse(restored.conversation.messages[0].content)).toMatchObject({
    summary: ["A ↔ S"],
    full: { keys: ["A", "S"] },
  });
});
test("only a finished turn extends the five minute deadline; other storage is untouched", () => {
  sessionStorage.setItem("unrelated", "keep");
  saveChat(first, example());
  saveChat(second, example());
  jest.advanceTimersByTime(fiveMinutes - 1);
  expect(restoreChat(first)).toBeDefined();
  saveChat(second, example());
  jest.advanceTimersByTime(1);
  expect(sessionStorage.getItem(first)).toBeNull();
  expect(restoreChat(second)).toBeDefined();
  jest.advanceTimersByTime(fiveMinutes);
  expect(sessionStorage.length).toBe(1);
  expect(sessionStorage.getItem("unrelated")).toBe("keep");
});
test("rejects expired data even after a suspended timer, corrupt records and unusable serials", () => {
  for (const serial of [
    undefined,
    new Uint8Array(),
    new Uint8Array([0, 0]),
    new Uint8Array([255]),
  ])
    expect(aiChatKey(serial)).toBeUndefined();
  saveChat(first, example());
  jest.setSystemTime(Date.now() + fiveMinutes);
  expect(restoreChat(first)).toBeUndefined();
  sessionStorage.setItem(second, "bad JSON");
  expect(restoreChat(second)).toBeUndefined();
  expireSavedChats();
  expect(sessionStorage.length).toBe(0);
});
test("quota or access failure never interrupts a chat or keeps an older checkpoint", () => {
  saveChat(first, example());
  jest.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw Error("quota");
  });
  saveChat(first, example());
  expect(restoreChat(first)).toBeUndefined();
  jest.spyOn(window, "sessionStorage", "get").mockImplementation(() => {
    throw Error("blocked");
  });
  saveChat(first, example());
  expect(restoreChat(first)).toBeUndefined();
});
