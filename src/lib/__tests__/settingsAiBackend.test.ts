import {
  chatBackend,
  prepareInput,
  runChat,
  readCodex,
} from "../../../scripts/settingsAiBackend";
import { inputLimit } from "../../../scripts/settingsAiPolicy";

test.each([true, false])(
  "counts the actual submitted prompt including history (Codex %s)",
  async (codex) => {
    const history = [
      { role: "user" as const, content: "キーの配置 <|endoftext|>" },
      { role: "assistant" as const, content: "前の返事" },
      { role: "user" as const, content: "やっぱり元に戻して" },
    ];
    const input = await prepareInput("system", history, codex, inputLimit({}));
    if (!input) throw Error();
    expect(await prepareInput("system", history, codex, input.tokens)).toEqual(
      input,
    );
    expect(
      await prepareInput("system", history, codex, input.tokens - 1),
    ).toBeNull();
    expect(
      await prepareInput("system", history.slice(-1), codex, input.tokens - 1),
    ).not.toBeNull();
    expect(
      await prepareInput("system".repeat(200), history, codex, input.tokens),
    ).toBeNull();
  },
);

const env = {
  CLOUDFLARE_ACCOUNT_ID: "account",
  CLOUDFLARE_AI_GATEWAY_ID: "studio",
  CLOUDFLARE_AI_GATEWAY_TOKEN: "gateway-secret",
  OPENROUTER_API_KEY: "router-secret",
  CLOUDFLARE_API_TOKEN: "workers-secret",
};
test("OpenRouter requests go through AI Gateway with distinct credentials", async () => {
  const backend = chatBackend("openrouter", env);
  if (!backend) throw Error();
  const original = globalThis.fetch;
  const spy = jest.fn().mockResolvedValue({
    ok: true,
    json: async () => ({
      usage: {
        prompt_tokens: 420,
        completion_tokens: 26,
        prompt_tokens_details: { cached_tokens: 256 },
      },
      choices: [{ message: { content: '{"reply":"","operations":null}' } }],
    }),
  });
  globalThis.fetch = spy;
  try {
    expect(
      await runChat(
        backend,
        [{ role: "system", content: "system" }],
        "session",
        401,
      ),
    ).toEqual({
      content: '{"reply":"","operations":null}',
      usage: { context: 401, input: 420, output: 26, cached: 256 },
    });
    const [url, options] = spy.mock.calls[0];
    expect(url).toBe(
      "https://gateway.ai.cloudflare.com/v1/account/studio/openrouter/chat/completions",
    );
    expect(options?.headers).toMatchObject({
      Authorization: "Bearer router-secret",
      "cf-aig-authorization": "Bearer gateway-secret",
      "x-session-affinity": "session",
      "cf-aig-collect-log-payload": "false",
    });
    expect(JSON.parse(String(options?.body)).model).toBe(
      "deepseek/deepseek-v4.1-flash-1214",
    );
    expect(JSON.parse(String(options?.body)).session_id).toBe("session");
    expect(JSON.parse(String(options?.body)).provider).toEqual({
      data_collection: "deny",
    });
    expect(String(options?.body)).not.toContain("secret");
    await runChat(chatBackend("cloudflare", env)!, [], "second", 401);
    const workers = spy.mock.calls[1][1];
    expect(workers.headers["x-session-affinity"]).toBe("second");
    expect(JSON.parse(workers.body)).not.toHaveProperty("session_id");
  } finally {
    globalThis.fetch = original;
  }
});
test("no gateway bypass or accidental forwarding of the Workers AI token", () => {
  expect(
    chatBackend("openrouter", { ...env, CLOUDFLARE_AI_GATEWAY_ID: "" }),
  ).toBeUndefined();
  const route = chatBackend("openrouter", {
    ...env,
    CLOUDFLARE_AI_GATEWAY_TOKEN: "",
    OPENROUTER_MODEL: "custom/model",
  });
  expect(route?.headers).not.toHaveProperty("cf-aig-authorization");
  expect(route?.params.model).toBe("custom/model");
  expect(chatBackend("cloudflare", env)?.headers).toEqual({
    Authorization: "Bearer workers-secret",
  });
  expect(() => chatBackend("other", env)).toThrow();
  expect(inputLimit({ SETTINGS_AI_INPUT_TOKENS_PER_HOUR: "8000" })).toBe(8000);
});

test("Gateway BYOK never sends provider Authorization, including with a stale local key", () => {
  const defaults = chatBackend("openrouter", {
    ...env,
    OPENROUTER_API_KEY: "",
  });
  expect(defaults?.headers).toMatchObject({
    "cf-aig-byok-alias": "default",
    "cf-aig-authorization": "Bearer gateway-secret",
  });
  expect(defaults?.headers).not.toHaveProperty("Authorization");
  const named = chatBackend("openrouter", {
    ...env,
    OPENROUTER_BYOK_ALIAS: "studio",
  });
  expect(named?.headers).toHaveProperty("cf-aig-byok-alias", "studio");
  expect(named?.headers).not.toHaveProperty("Authorization");
  expect(
    chatBackend("openrouter", {
      ...env,
      OPENROUTER_BYOK_ALIAS: "studio",
      CLOUDFLARE_AI_GATEWAY_TOKEN: "",
    }),
  ).toBeUndefined();
});

test("uses the final Codex agent message and token counts, including cached input", async () => {
  const events = [
    { type: "item.completed", item: { type: "reasoning", text: "discard" } },
    { type: "item.completed", item: { type: "agent_message", text: "final" } },
    {
      type: "turn.completed",
      usage: {
        input_tokens: 13053,
        cached_input_tokens: 3000,
        output_tokens: 41,
      },
    },
  ]
    .map((e) => JSON.stringify(e))
    .join("\n");
  expect(await readCodex(events, 3100)).toEqual({
    content: "final",
    usage: { input: 13053, output: 41, context: 3100, cached: 3000 },
  });
});

test.each([0, -1, 21, 1.5, undefined])(
  "cached input %s must be a reported subset of the current input",
  async (cached) => {
    const events = [
      { type: "item.completed", item: { type: "agent_message", text: "ok" } },
      {
        type: "turn.completed",
        usage: {
          input_tokens: 20,
          output_tokens: 1,
          cached_input_tokens: cached,
        },
      },
    ];
    const { usage } = await readCodex(
      events.map((event) => JSON.stringify(event)).join("\n"),
      25,
    );
    expect(usage.cached).toBe(cached === 0 ? 0 : undefined);
  },
);
