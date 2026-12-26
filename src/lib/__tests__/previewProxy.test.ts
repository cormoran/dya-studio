/** @jest-environment node */
import proxy from "../../../scripts/previewProxy";

test("bind forwarding to the deployed version and only two POST endpoints", async () => {
  const origin = "https://abcd1234-dya-studio-pr.cormoran707.workers.dev";
  const api = "/api/settings-ai";
  const DEV = {
    fetch: jest.fn(async () => new Response(null, { status: 401 })),
  };
  const ASSETS = { fetch: jest.fn(async () => new Response("page")) };
  const send = (
    path: string,
    id = "abcd1234",
    source = origin,
    method = "POST",
  ) =>
    proxy.fetch(
      new Request(origin + path, { method, headers: { Origin: source } }),
      { DEV, ASSETS, VERSION: { id: id + "-version" } },
    );
  expect((await send(api, "bad00000")).status).toBe(403);
  expect((await send(api, undefined, "https://example.org")).status).toBe(403);
  expect((await send(api, undefined, undefined, "GET")).status).toBe(403);
  expect((await send(api + "/preview")).status).toBe(403);
  expect((await send("/api/other")).status).toBe(403);
  expect(await (await send("/keymap")).text()).toBe("page");
  expect(DEV.fetch).not.toHaveBeenCalled();
  for (const path of [api, api + "/session"])
    expect((await send(path)).status).toBe(401);
  expect(DEV.fetch).toHaveBeenCalledTimes(2);
});
