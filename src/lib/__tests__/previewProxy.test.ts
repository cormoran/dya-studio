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

test("only the matching preview version expands relative card metadata", async () => {
  const origin = "https://abcd1234-dya-studio-pr.cormoran707.workers.dev";
  const path = "/release-notes/2026.12.25.0/ja/";
  const html = `<link rel="canonical" href="${path}" /><meta property="og:url" content="${path}" /><meta property="og:image" content="${path}card.jpg" /><a href="${path}">`;
  const DEV = { fetch: jest.fn() };
  const ASSETS = {
    fetch: async () =>
      new Response(html, {
        headers: { "content-type": "text/html; charset=utf-8", etag: "old" },
      }),
  };
  const get = (id: string, suffix = "") =>
    proxy.fetch(new Request(origin + path + suffix), {
      DEV,
      ASSETS,
      VERSION: { id },
    });
  const response = await get("abcd1234-version", "?ignored");
  expect(await response.text()).toBe(
    `<link rel="canonical" href="${origin}${path}" /><meta property="og:url" content="${origin}${path}" /><meta property="og:image" content="${origin}${path}card.jpg" /><a href="${path}">`,
  );
  expect(response.headers.get("etag")).toBeNull();
  expect(await (await get("bbbbbbbb-version")).text()).toBe(html);
  expect(await (await get("abcd1234-version", "card.jpg")).text()).toBe(html);
  expect(DEV.fetch).not.toHaveBeenCalled();
});
