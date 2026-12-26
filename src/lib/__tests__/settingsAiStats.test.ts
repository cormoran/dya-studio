/** @jest-environment node */
import { DatabaseSync } from "node:sqlite";
import worker from "../../../scripts/settingsAiWorker";
import { AiStats, eventFor } from "../../../scripts/settingsAiStats";

const visitor = crypto.randomUUID();
const headers = new Headers({
  "x-ai-keyboard": encodeURIComponent("テスト<kbd>"),
  "x-ai-visitor": visitor,
  "x-ai-error-details": "1",
});
const failed = {
  input: 10,
  output: 3,
  error: "schema" as const,
  answer: "<script>bad()</script>",
};
test("only explicit sharing and failure together allow text", () => {
  for (const value of ["0", "yes", ""]) {
    const off = new Headers(headers);
    off.set("x-ai-error-details", value);
    expect(eventFor(off, undefined, "private", failed)).toMatchObject({
      prompt: null,
      answer: null,
      error: "schema",
      visitor,
    });
  }
  expect(
    eventFor(headers, undefined, "private", { ...failed, error: undefined }),
  ).toMatchObject({ prompt: null, answer: null, error: null });
});

test("SQLite aggregates each attempt, escapes text, filters and expires individual rows", async () => {
  const db = new DatabaseSync(":memory:");
  const setAlarm = jest.fn();
  const stats = new AiStats({
    storage: {
      sql: {
        exec: (q, ...args) =>
          db.prepare(q).all(...args) as Record<
            string,
            string | number | null
          >[],
      },
      setAlarm,
    },
  });
  const clock = jest.spyOn(Date, "now").mockReturnValue(1000);
  try {
    const write = () =>
      stats.fetch(
        new Request("https://internal/record", {
          method: "POST",
          body: JSON.stringify(eventFor(headers, undefined, "<input>", failed)),
        }),
      );
    const read = async () =>
      (await stats.fetch(new Request("https://internal/report"))).text();
    await write();
    const expires = 1000 + 30 * 86400000;
    expect(setAlarm).toHaveBeenCalledWith(expires);
    clock.mockReturnValue(2000);
    await write();
    const html = await read();
    expect(html).toContain("テスト&lt;kbd&gt;<td>2<td>2<td>20<td>6");
    expect(html).toContain(visitor);
    expect(html).toContain("&lt;input&gt;");
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("<script>");
    clock.mockReturnValue(expires);
    expect(await read()).toContain("<td>1<td>1<td>10<td>3");
    await stats.alarm();
    expect(setAlarm).toHaveBeenLastCalledWith(expires + 1000);
    clock.mockReturnValue(expires + 1000);
    await stats.alarm();
    expect(db.prepare("SELECT * FROM calls").all()).toEqual([]);
  } finally {
    clock.mockRestore();
    db.close();
  }
});

test("admin requires trusted Access context for this application and owner", async () => {
  const origin = "https://example.com";
  const req = new Request(origin + "/api/settings-ai/admin", {
    headers: { "Cf-Access-Authenticated-User-Email": "owner@example.com" },
  });
  const fetch = jest.fn(async () => new Response("report"));
  const env = {
    SETTINGS_AI_ORIGIN: origin,
    AI_ADMIN: JSON.stringify({ aud: "app", email: "owner@example.com" }),
    STATS: { idFromName: () => 1, get: () => ({ fetch }) },
  } as unknown as Parameters<typeof worker.fetch>[1];
  const auth = (aud: string, email: string) => ({
    access: { aud, getIdentity: async () => ({ email }) },
  });
  const valid = auth("app", "owner@example.com");
  for (const ctx of [
    undefined,
    auth("wrong", "owner@example.com"),
    auth("app", "other@example.com"),
  ]) {
    expect((await worker.fetch(req, env, ctx)).status).toBe(403);
  }
  expect(
    (await worker.fetch(req, { ...env, AI_ADMIN: undefined }, valid)).status,
  ).toBe(403);
  expect(fetch).not.toHaveBeenCalled();
  expect(await (await worker.fetch(req, env, valid)).text()).toBe("report");
});
