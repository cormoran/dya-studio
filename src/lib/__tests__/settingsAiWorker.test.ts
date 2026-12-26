/** @jest-environment node */
import worker, { AiClient } from "../../../scripts/settingsAiWorker";

const hostname = "dya-studio-dev.cormoran707.workers.dev";
const origin = "https://" + hostname;
const valid = { success: true, hostname, action: "settings_ai" };
function setup(details = "0") {
  const provider = jest.fn<
    Promise<Response>,
    [
      {
        query: { messages: { content: string }[]; session_id: string };
        headers: Record<string, string>;
      },
    ]
  >(async () =>
    Response.json({
      choices: [
        {
          message: {
            content: '{"reply":"OK","operations":{"changes":[],"edits":[]}}',
          },
        },
      ],
    }),
  );
  const data = new Map<string, unknown>();
  const shared = new Map<string, unknown>();
  function storageFor(data: Map<string, unknown>) {
    return {
      get: async <T>(k: string) => data.get(k) as T | undefined,
      put: async (k: string, v: unknown) => {
        data.set(k, v);
      },
      setAlarm: jest.fn(),
      deleteAll: async () => {
        data.clear();
      },
    };
  }
  const gateway = jest.fn(() => ({ run: provider }));
  const env = {
    SETTINGS_AI_ORIGIN: origin,
    SETTINGS_AI_GATEWAY: "dya-studio-dev",
    TURNSTILE_SECRET: "test-secret",
    AI: { gateway },
    CLIENTS: {
      idFromName: jest.fn((ip: string) => ip),
      get: (id: unknown): AiClient =>
        id === "global-budget" || id === "pr:global-budget" ? budget : client,
    },
  };
  const client = new AiClient({ storage: storageFor(data) }, env);
  const budget = new AiClient({ storage: storageFor(shared) }, env);
  const request = (
    path: string,
    value: unknown,
    cookie = "",
    source = origin,
    target = origin,
  ) => {
    const body = JSON.stringify(value);
    return worker.fetch(
      new Request(target + "/api/settings-ai" + path, {
        method: "POST",
        body,
        headers: {
          Origin: source,
          "sec-fetch-site": "same-origin",
          "content-type": "application/json",
          "content-length": String(Buffer.byteLength(body)),
          cookie,
          "CF-Connecting-IP": "192.0.2.1",
          "x-session-affinity": "test-session-123456",
          "x-ai-error-details": details,
        },
      }),
      env,
    );
  };
  const chat = (cookie: string) =>
    request(
      "",
      [
        {
          role: "user",
          content: JSON.stringify({
            tab: "subsystems",
            full: {},
            request: "help",
          }),
        },
      ],
      cookie,
    );
  return { request, chat, provider, env, data, shared };
}
afterEach(() => jest.restoreAllMocks());
test.each([
  { ...valid, success: false },
  { ...valid, hostname: "another.example" },
  { ...valid, action: "wrong" },
])("rejects invalid proof %#", async (proof) => {
  jest.spyOn(globalThis, "fetch").mockResolvedValue(Response.json(proof));
  const { request, provider, data } = setup();
  const result = await request("/session", { token: "test" });
  expect(result.status).toBe(403);
  expect(result.headers.has("set-cookie")).toBe(false);
  expect(data.size).toBe(0);
  expect(provider).not.toHaveBeenCalled();
});
test("fails closed on absent secret or invalid origin", async () => {
  const { request, env } = setup();
  expect(
    (await request("/session", {}, "", "https://example.org")).status,
  ).toBe(403);
  env.TURNSTILE_SECRET = "";
  expect((await request("/session", {})).status).toBe(503);
  expect(env.CLIENTS.idFromName).not.toHaveBeenCalled();
});
test("requires a verified 30-minute cookie and retains the IP quota on renewal", async () => {
  const now = Date.now();
  const clock = jest.spyOn(Date, "now").mockReturnValue(now);
  const verify = jest
    .spyOn(globalThis, "fetch")
    .mockImplementation(async () => Response.json(valid));
  const { request, provider, env, chat, data } = setup();
  expect((await chat("")).status).toBe(401);
  expect((await request("/session", {})).status).toBe(401);
  expect(verify).not.toHaveBeenCalled();
  const session = await request("/session", { token: "test" });
  expect(env.CLIENTS.idFromName).toHaveBeenCalledWith("192.0.2.1");
  expect(verify).toHaveBeenCalledWith(
    "https://challenges.cloudflare.com/turnstile/v0/siteverify",
    expect.objectContaining({ method: "POST" }),
  );
  const header = session.headers.get("set-cookie")!;
  expect(header).toContain(
    "Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=1800",
  );
  const cookie = header.split(";")[0];
  clock.mockReturnValue(now + 60000);
  expect(await (await request("/session", {}, cookie)).json()).toEqual({
    ttl: 1740,
  });
  expect(verify).toHaveBeenCalledTimes(1);
  expect((await chat(cookie)).status).toBe(200);
  clock.mockReturnValue(now + 1800000);
  expect((await chat(cookie)).status).toBe(401);
  expect(provider).toHaveBeenCalledTimes(1);
  expect((await request("/session", { token: "new" }, cookie)).status).toBe(
    200,
  );
  expect(data.get("usage")).toHaveLength(1);
});

test("does not serve the AI API on preview origins", async () => {
  const { request, env } = setup();
  for (const prefix of ["settings-ai", "12345678"]) {
    const preview = "https://" + prefix + "-" + hostname;
    expect((await request("/session", {}, "", preview, preview)).status).toBe(
      403,
    );
  }
  expect(env.CLIENTS.idFromName).not.toHaveBeenCalled();
});
test("release accepts only its own host, proof and gateway", async () => {
  const { request, env, provider } = setup();
  const host = "studio.dya.cormoran.works";
  const release = "https://" + host;
  expect((await request("/session", {}, "", release, release)).status).toBe(
    403,
  );
  env.SETTINGS_AI_ORIGIN = release;
  env.SETTINGS_AI_GATEWAY = "dya-studio-release";
  expect((await request("/session", {})).status).toBe(403);
  expect((await request("/session", {}, "", origin, release)).status).toBe(403);
  const verify = () =>
    request("/session", { token: "test" }, "", release, release);
  jest
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(Response.json(valid))
    .mockResolvedValueOnce(Response.json({ ...valid, hostname: host }));
  expect((await verify()).status).toBe(403);
  const cookie = (await verify()).headers.get("set-cookie")!.split(";")[0];
  const messages = [
    {
      role: "user",
      content: JSON.stringify({ tab: "subsystems", full: {}, request: "help" }),
    },
  ];
  expect((await request("", messages, cookie, release, release)).status).toBe(
    200,
  );
  expect(env.AI.gateway).toHaveBeenCalledWith("dya-studio-release");
  env.SETTINGS_AI_GATEWAY = "";
  expect((await request("", messages, cookie, release, release)).status).toBe(
    503,
  );
  expect(provider).toHaveBeenCalledTimes(1);
});
test("limits requests before calling Siteverify", async () => {
  const verify = jest.spyOn(globalThis, "fetch");
  const { request } = setup();
  for (let i = 0; i < 60; i++)
    expect((await request("/session", {})).status).toBe(401);
  expect((await request("/session", { token: "test" })).status).toBe(429);
  expect(verify).not.toHaveBeenCalled();
});
test("does not infer when the shared hourly budget is exhausted", async () => {
  const { send, data, shared, provider, env } = await verifiedClient();
  shared.set("budget", [{ at: Date.now(), tokens: 5000000 }]);
  expect((await send()).status).toBe(429);
  expect(env.CLIENTS.idFromName).toHaveBeenCalledWith("global-budget");
  expect(data.get("usage")).toHaveLength(1);
  expect(shared.get("budget")).toHaveLength(1);
  expect(provider).not.toHaveBeenCalled();
});
async function verifiedClient(details?: string) {
  jest.spyOn(globalThis, "fetch").mockResolvedValue(Response.json(valid));
  const client = setup(details);
  const session = await client.request("/session", { token: "test" });
  const cookie = session.headers.get("set-cookie")!.split(";")[0];
  return { ...client, send: () => client.chat(cookie) };
}

function completion(content: string) {
  return Response.json({ choices: [{ message: { content } }] });
}

test.each([
  ["broken reply", "not valid JSON"],
  ['{"reply":"broken reply","operations":[]}', "failed validation"],
])(
  "repairs invalid output once inside one Worker request: %s",
  async (content, diagnostic) => {
    const { send, provider, data } = await verifiedClient();
    provider.mockResolvedValueOnce(completion(content));
    const response = await send();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      usage: {
        input: expect.any(Number),
        output: expect.any(Number),
        context: expect.any(Number),
        estimated: true,
      },
      reply: "OK",
      operations: { changes: [], edits: [] },
    });
    expect(provider).toHaveBeenCalledTimes(2);
    expect(data.get("usage")).toHaveLength(2);
    const calls = provider.mock.calls.map(([call]) => call);
    for (const call of calls)
      expect(call.query).toMatchObject({
        provider: { data_collection: "deny" },
      });
    const [first, second] = calls.map((c) => c.query.messages);
    expect(calls[1].headers["x-session-affinity"]).toBe("test-session-123456");
    expect(calls.map((c) => c.query.session_id)).toEqual([
      "test-session-123456",
      "test-session-123456",
    ]);
    expect(JSON.stringify(first)).not.toContain("test-session-123456");
    expect(second.slice(0, -1)).toEqual(first.slice(0, -1));
    expect(JSON.parse(second.at(-1)!.content)).toEqual({
      ...JSON.parse(first.at(-1)!.content),
      formatReminder: expect.stringContaining(diagnostic),
    });
    expect(JSON.stringify(second)).not.toContain("broken reply");
  },
);

test("stops at two invalid completions and never forwards unvalidated edits", async () => {
  const { send, provider } = await verifiedClient();
  provider
    .mockResolvedValueOnce(completion("bad JSON"))
    .mockResolvedValueOnce(
      completion(
        '{"reply":"oops","operations":{"edits":[["swap",0,"A","S"]]}}',
      ),
    );
  const response = await send();
  expect(response.status).toBe(502);
  expect(await response.json()).toEqual({
    reason: "schema",
    usage: expect.objectContaining({ output: expect.any(Number) }),
  });
  expect(provider).toHaveBeenCalledTimes(2);
});

test("does not repair upstream HTTP failures", async () => {
  const { send, provider } = await verifiedClient();
  provider.mockResolvedValueOnce(new Response(null, { status: 502 }));
  const response = await send();
  expect(response.status).toBe(502);
  expect(await response.json()).toEqual({ reason: "service" });
  expect(provider).toHaveBeenCalledTimes(1);
});

test("checks quota again before repair", async () => {
  const { send, provider, data } = await verifiedClient();
  data.set(
    "usage",
    Array.from({ length: 19 }, () => ({ at: Date.now(), tokens: 1 })),
  );
  provider.mockResolvedValueOnce(completion("bad JSON"));
  const response = await send();
  expect(response.status).toBe(429);
  expect(provider).toHaveBeenCalledTimes(1);
  expect(data.get("usage")).toHaveLength(20);
});

test("reports both completions but only the latest input when a repair succeeds", async () => {
  const { send, provider } = await verifiedClient();
  for (const [input, output, content] of [
    [5000, 20, "bad"],
    [5150, 30, '{"reply":"ok","operations":{"changes":[],"edits":[]}}'],
  ] as const) {
    provider.mockResolvedValueOnce(
      Response.json({
        choices: [{ message: { content } }],
        usage: { prompt_tokens: input, completion_tokens: output },
      }),
    );
  }
  const response = await send();
  expect(await response.json()).toMatchObject({
    usage: { input: 5150, output: 50 },
  });
});

const pr = "https://abcd1234-dya-studio-pr.cormoran707.workers.dev";
test("preview proof and cookie are version-specific and spend only the PR budget", async () => {
  const { request, env, provider } = setup();
  const verify = () => request("/session", { token: "proof" }, "", pr, pr);
  expect((await verify()).status).toBe(503);
  Object.assign(env, {
    SETTINGS_AI_PR_GATEWAY: "dya-studio-pr",
    SETTINGS_AI_SITE_KEY: "public",
  });
  const frame = (parent: string) =>
    worker.fetch(
      new Request(
        origin +
          "/api/settings-ai/preview?parent=" +
          encodeURIComponent(parent),
      ),
      env,
    );
  expect((await frame(pr + ".invalid")).status).toBe(403);
  expect((await frame(pr)).headers.get("Content-Security-Policy")).toBe(
    "frame-ancestors " + pr,
  );
  const proof = { ...valid, action: "settings_ai_pr", cdata: "abcd1234" };
  jest
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(Response.json(valid))
    .mockResolvedValueOnce(Response.json({ ...proof, cdata: "deadbeef" }))
    .mockResolvedValueOnce(Response.json(proof));
  expect((await verify()).status).toBe(403);
  expect((await verify()).status).toBe(403);
  const cookie = (await verify()).headers.get("set-cookie")!.split(";")[0];
  const other = pr.replace("abcd1234", "deadbeef");
  expect((await request("/session", {}, cookie, other, other)).status).toBe(
    401,
  );
  expect((await request("/session", {}, cookie)).status).toBe(401);
  const messages = [
    {
      role: "user",
      content: JSON.stringify({ tab: "subsystems", full: {}, request: "help" }),
    },
  ];
  expect((await request("", messages, cookie, pr, pr)).status).toBe(200);
  expect(env.CLIENTS.idFromName).toHaveBeenCalledWith("pr:192.0.2.1");
  expect(env.CLIENTS.idFromName).toHaveBeenCalledWith("pr:global-budget");
  expect(env.AI.gateway).toHaveBeenCalledWith("dya-studio-pr");
  expect(provider).toHaveBeenCalledTimes(1);
});

test.each(["0", "1"])(
  "records repair and service failures with sharing %s",
  async (details) => {
    const { provider, env, send } = await verifiedClient(details);
    const writes: Promise<unknown>[] = [];
    Object.assign(env, {
      STATS: {
        idFromName: () => 1,
        get: () => ({
          fetch: async (req: Request) => {
            writes.push(req.json());
            return new Response(null, { status: 204 });
          },
        }),
      },
    });
    provider.mockResolvedValueOnce(completion("bad output"));
    expect((await send()).ok).toBe(true);
    provider.mockRejectedValueOnce(Error("private provider message"));
    expect((await send()).status).toBe(502);
    const prompt = details === "1" ? "help" : null;
    const events = await Promise.all(writes);
    expect(events).toMatchObject([
      {
        error: "schema",
        prompt,
        answer: details === "1" ? "bad output" : null,
      },
      { error: null, prompt: null, answer: null },
      { error: "service", prompt, answer: null },
    ]);
    expect(JSON.stringify(events)).not.toMatch(
      /private provider message|subsystems|192\.0\.2\.1/,
    );
    expect(JSON.stringify(provider.mock.calls)).not.toContain(
      "x-ai-error-details",
    );
  },
);
