import assert from "node:assert/strict";
import test from "node:test";
import worker from "./worker.mjs";
function dispatch(
  path,
  init,
  fetch = () => {
    throw Error("asset lookup was not expected");
  },
) {
  return worker.fetch(new Request("https://dashboard.example" + path, init), {
    ASSETS: { fetch },
  });
}
test("root loads the exact entry point with cache disabled", async () => {
  const result = await dispatch("/?refresh=1", {}, (req) => {
    assert.equal(new URL(req.url).pathname, "/index.html");
    assert.equal(new URL(req.url).search, "");
    return new Response("ok");
  });
  assert.equal(await result.text(), "ok");
  assert.equal(result.headers.get("Cache-Control"), "private, no-store");
});
test("removed Demo clips reject HEAD and Range requests before asset lookup", async () => {
  for (const init of [
    {},
    { method: "HEAD" },
    { headers: { Range: "bytes=0-3" } },
  ]) {
    assert.equal(
      (await dispatch("/media/1000000000/12-1-clip-0.webm", init)).status,
      404,
    );
  }
});
test("alternate asset spellings and arbitrary files are not routable", async () => {
  for (const path of [
    "/%6dedia/1000000000/1-1-clip-0.webm",
    "//media/1000000000/1-1-clip-0.webm",
    "/media/2000000000/..%2F1000000000%2F1-1-clip-0.webm",
    "/index",
    "/data.json/",
    "/raw.log",
  ]) {
    assert.equal((await dispatch(path, {})).status, 404);
  }
  assert.equal((await dispatch("/data.json", { method: "POST" })).status, 405);
});
test("history page and data are separate no-store assets", async () => {
  for (const path of ["/history.html", "/history.json"]) {
    const result = await dispatch(path + "?refresh=1", {}, (req) => {
      assert.equal(new URL(req.url).pathname, path);
      return new Response("history");
    });
    assert.equal(await result.text(), "history");
    assert.equal(result.headers.get("Cache-Control"), "private, no-store");
  }
});

test("theme script and local logo use same-origin asset routes", async () => {
  for (const path of ["/theme.js", "/dya.svg"]) {
    const response = await dispatch(path, {}, (req) => {
      assert.equal(new URL(req.url).pathname, path);
      return new Response("ok");
    });
    assert.equal(response.status, 200);
    assert.match(
      response.headers.get("Content-Security-Policy"),
      /img-src 'self';/,
    );
  }
});
