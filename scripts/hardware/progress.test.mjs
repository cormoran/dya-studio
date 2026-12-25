import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { actionsBot, app, context } from "./protocol.mjs";
import { milestones, progress } from "./progress.mjs";

const now = Date.parse("2026-05-04T11:30:00Z");
const sha = "a".repeat(40);
const user = { login: actionsBot };
function setup() {
  const pr = {
    number: 42,
    title: "chore(release): 2026.05.04.0",
    state: "open",
    user: { login: app },
    head: { sha, ref: "release/run-25", repo: { id: 1 } },
    base: { ref: "main", repo: { id: 1 } },
  };
  const status = {
    creator: user,
    context,
    description: "PR#42 50-1 full",
    state: "pending",
    created_at: new Date(now - 60000).toISOString(),
  };
  return { pr, status, comments: [], now };
}
const dispatch = (stage, number = 10) => ({
  input: { pr: "42", expected_sha: sha, request: "50-1", milestone: stage },
  number,
});
function publish(args, extra = {}) {
  const [path, { body }, method] = progress({ ...args, ...extra });
  const previous = args.comments.find((c) => c.id === 99);
  if (previous) {
    assert.equal(method, "PATCH");
    assert.equal(path, "issues/comments/99");
    previous.body = body;
  } else {
    assert.equal(method, "POST");
    assert.equal(path, "issues/42/comments");
    args.comments.push({ id: 99, user, body });
  }
  return body;
}

test("one release comment from request through retries and verified final status", () => {
  const args = setup();
  assert.match(publish(args), /依頼済み/);
  assert.equal(progress(args), undefined);
  let count = 10;
  for (const stage of [
    "accepted",
    "usb",
    "usb_done",
    "ble",
    "ble_done",
    "split",
    "blocked",
    "restoring",
    "retrying",
    "split",
    "split_done",
    "restored",
    "reporting",
  ]) {
    args.now += 1000;
    const body = publish(args, dispatch(stage, count++));
    assert(body.includes("**" + milestones.get(stage) + "**"));
    assert.doesNotMatch(body, /実機テスト合格/);
    assert.equal(progress(args), undefined);
  }
  Object.assign(args.status, {
    state: "success",
    description: "PR#42 50-1 full local:@octocat",
    created_at: new Date(args.now).toISOString(),
  });
  const body = publish(args);
  assert.match(body, /実機テスト合格/);
  assert.match(body, /再試行/);
  assert.doesNotMatch(body, /octocat/);
  assert.equal(args.comments.length, 1);
  assert.equal(progress(args), undefined);
  assert.throws(() => progress({ ...args, ...dispatch("blocked", 55) }));
});

test("late initial sync, duplicate and older milestones cannot rewind progress", () => {
  const args = setup();
  const body = publish(args, dispatch("ble"));
  assert.match(body, /依頼済み/);
  assert.equal(progress({ ...args, ...dispatch("usb", 9) }), undefined);
  assert.equal(progress({ ...args, ...dispatch("ble", 11) }), undefined);
  assert.equal(progress(args), undefined);
  args.status.description = "PR#42 51-1 full";
  const next = publish(args);
  assert.doesNotMatch(next, /BLE|50-1/);
  assert.match(next, /51-1/);
});

test("ignore copied markers and unrelated bot comments, never reuse arbitrary Markdown", () => {
  const args = setup();
  const body = publish(args, dispatch("usb"));
  args.comments = [
    { user: { login: "other" }, id: 2, body },
    { user, id: 3, body: "unrelated" },
  ];
  publish(args);
  args.comments.at(-1).body += "\n@private";
  assert.doesNotMatch(publish(args, dispatch("split")), /@private/);
  args.comments.push({ id: 4, user, body });
  assert.throws(() => progress(args), /Multiple/);
});

test("only the exact live release request accepts fixed public milestones", () => {
  for (const mutate of [
    (a) => (a.pr.user = { login: "other" }),
    (a) => (a.pr.state = "closed"),
    (a) => (a.pr.head.repo.id = 2),
    (a) => (a.input.pr = "1"),
    (a) => (a.input.expected_sha = "b".repeat(40)),
    (a) => (a.input.request = "50-2"),
    (a) => (a.status.creator = { login: "other" }),
    (a) => (a.status.context = "other"),
    (a) => (a.now += 8 * 3600_000),
    (a) => (a.input.milestone = "success"),
    (a) => (a.input.milestone = "@private"),
  ]) {
    const a = { ...setup(), ...dispatch("usb") };
    mutate(a);
    assert.throws(() => progress(a), assert.AssertionError);
  }
});

test("failure, expiry and delivery failure never report success", () => {
  for (const [state, suffix, label] of [
    ["failure", "", /不合格/],
    ["error", "", /未完了/],
    ["error", " delivery failed", /送信に失敗/],
  ]) {
    const a = setup();
    publish(a);
    a.status.state = state;
    a.status.description += suffix;
    assert.match(publish(a), label);
  }
});

test("progress workflow offers only supported milestones and cannot write statuses", () => {
  const yaml = readFileSync(
    new URL("../../.github/workflows/hardware-progress.yml", import.meta.url),
    "utf8",
  );
  assert.deepEqual(
    [...yaml.matchAll(/^          - (\w+)$/gm)].map((m) => m[1]),
    [...milestones.keys()],
  );
  assert.match(yaml, /statuses: read/);
  assert.doesNotMatch(
    yaml,
    /statuses: write|pull-requests: write|secrets\.|pull_request_target/,
  );
  for (const name of ["test", "result"]) {
    const file = readFileSync(
      new URL(
        "../../.github/workflows/hardware-" + name + ".yml",
        import.meta.url,
      ),
      "utf8",
    );
    assert(yaml.includes(file.split("\n")[0].slice(6)));
  }
});

test("dispatcher passes only public request fields for a release", async () => {
  const { dispatchArgs } = await import("./send-progress.mjs");
  const request = {
    kind: "dya-hardware-test",
    repository: "cormoran/dya-studio",
    release: true,
    external: false,
    pr: 42,
    sha,
    request_id: "50-1",
    private: "local-only",
  };
  assert.deepEqual(dispatchArgs(request, "split"), [
    "workflow",
    "run",
    "hardware-progress.yml",
    "--repo",
    request.repository,
    "--ref",
    "main",
    "-f",
    "pr=42",
    "-f",
    "expected_sha=" + sha,
    "-f",
    "request=50-1",
    "-f",
    "milestone=split",
  ]);
  for (const field of [
    { external: true },
    { release: false },
    { request_id: "@private" },
    { sha: "main" },
    { repository: "other" },
  ])
    assert.throws(() => dispatchArgs({ ...request, ...field }, "split"));
  assert.throws(() => dispatchArgs(request, "success"));
});
