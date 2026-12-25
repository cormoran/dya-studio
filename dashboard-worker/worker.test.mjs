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
test("expired videos reject HEAD and Range requests before asset lookup", async () => {
  for (const init of [
    {},
    { method: "HEAD" },
    { headers: { Range: "bytes=0-3" } },
  ]) {
    assert.equal(
      (await dispatch("/media/1000000000/12-1-clip-0.webm", init)).status,
      410,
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
test("live video passes Range and preserves partial response", async () => {
  const seconds = Math.floor(Date.now() / 1000) + 60;
  const result = await dispatch(
    "/media/" + seconds + "/12-1-clip-0.webm",
    { headers: { Range: "bytes=0-2" } },
    (req) => {
      assert.equal(req.headers.get("Range"), "bytes=0-2");
      return new Response("abc", {
        status: 206,
        headers: { "Content-Range": "bytes 0-2/99" },
      });
    },
  );
  assert.equal(result.status, 206);
  assert.equal(result.headers.get("content-range"), "bytes 0-2/99");
  assert.equal(result.headers.get("cache-control"), "private, no-store");
});

test("full asset responses support browser seeks, suffixes and EOF", async () => {
  const path =
    "/media/" + (Math.floor(Date.now() / 1000) + 60) + "/1-1-clip-0.webm";
  const full = () =>
    new Response("abcdef", {
      headers: { "Content-Type": "video/webm", "Content-Length": "6" },
    });
  for (const [range, contentRange, body] of [
    ["0-", "0-5", "abcdef"],
    ["2-3", "2-3", "cd"],
    ["4-99", "4-5", "ef"],
    ["-2", "4-5", "ef"],
    ["6-", "*", ""],
    ["-0", "*", ""],
  ]) {
    const res = await dispatch(
      path,
      { headers: { Range: "bytes=" + range } },
      full,
    );
    assert.equal(res.status, body ? 206 : 416);
    assert.equal(
      res.headers.get("Content-Range"),
      "bytes " + contentRange + "/6",
    );
    if (body) {
      assert.equal(res.headers.get("Content-Length"), String(body.length));
      assert.equal(res.headers.get("Content-Type"), "video/webm");
      assert.equal(res.headers.get("Accept-Ranges"), "bytes");
    }
    assert.equal(await res.text(), body);
  }
  for (const init of [
    { method: "HEAD" },
    { headers: { Range: "bytes=0-1,3-4" } },
    { headers: { Range: "bytes=1-", "If-Range": '"old"' } },
  ]) {
    assert.equal((await dispatch(path, init, full)).status, 200);
  }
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
