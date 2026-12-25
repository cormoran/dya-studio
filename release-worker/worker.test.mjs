import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import worker from "./worker.mjs";
import { bundle } from "../scripts/release-candidate.mjs";

const env = {
  ACCOUNT_ID: "account",
  SUBDOMAIN: "example",
  UPLOAD_TOKEN: "upload",
  PRODUCTION_TOKEN: "private",
};
const sha = "b".repeat(40);
const id = "abcd1234-1234-1234-1234-123456789012";
const version = "2026.12.25.1";
async function send(path, body, token = "upload") {
  const headers = {
    Authorization: "Bearer " + token,
    "X-Version": version,
    "X-Commit": sha,
  };
  const req = new Request("https://example.org" + path, {
    method: body ? "POST" : "GET",
    headers,
    body,
  });
  if (body)
    req.headers.set(
      "Content-Length",
      String((await req.clone().arrayBuffer()).byteLength),
    );
  return worker.fetch(req, env);
}

function assets() {
  if (process.env.TEST_DIST) return bundle("dist");
  const form = new FormData();
  form.append("/index.html", new Blob(["hello"]), "index.html");
  return form;
}

test("reject unauthorized uploads, deployment requests and invalid files before any API call", async (t) => {
  const api = t.mock.method(globalThis, "fetch", () => {
    throw Error();
  });
  assert.equal((await send("/candidate", assets(), "bad")).status, 403);
  assert.equal((await send("/deployments", assets())).status, 404);
  for (const path of [
    "/../index.html",
    "/index.html",
    "/_worker.js/../x.js",
    "/wrangler.toml",
  ]) {
    const form = assets();
    form.append(path, new Blob(["test"]), "file");
    assert.equal((await send("/candidate", form)).status, 400);
  }
  assert.equal(api.mock.callCount(), 0);
});

for (const cached of [false, true])
  test("stage only static assets, cached=" + cached, async (t) => {
    const requests = [];
    const ok = (result) => Response.json({ success: true, result });
    t.mock.method(
      globalThis,
      "fetch",
      async (url, { method, body, headers }) => {
        const path = url.split("/workers/")[1];
        requests.push(path);
        assert.equal(method, "POST");
        if (path === "assets/upload?base64=true") {
          assert.equal(headers.Authorization, "Bearer session");
          assert.ok([...body.keys()].length);
          return ok({ jwt: "complete" });
        }
        assert.equal(headers.Authorization, "Bearer private");
        if (path === "scripts/dya-studio/assets-upload-session") {
          const { manifest } = JSON.parse(body);
          const hash = manifest["/index.html"].hash;
          assert.match(hash, /^[0-9a-f]{32}$/);
          return ok(
            cached
              ? { jwt: "complete", buckets: [] }
              : {
                  jwt: "session",
                  buckets: [Object.values(manifest).map((f) => f.hash)],
                },
          );
        }
        assert.equal(path, "scripts/dya-studio/versions");
        assert.deepEqual([...body.keys()], ["metadata"]);
        const metadata = JSON.parse(body.get("metadata"));
        assert.equal(metadata.assets.jwt, "complete");
        assert.equal(
          metadata.assets.config.not_found_handling,
          "single-page-application",
        );
        assert.equal(metadata.annotations["workers/tag"], version);
        assert.ok(metadata.annotations["workers/message"].startsWith(sha));
        return ok({ id });
      },
    );
    const result = await (await send("/candidate", assets())).json();
    assert.equal(result.id, id);
    assert.equal(
      result.preview,
      "https://abcd1234-dya-studio.example.workers.dev",
    );
    assert.match(result.checksum, /^[a-f0-9]{64}$/);
    assert.equal(requests.length, cached ? 2 : 3);
  });

test("only the latest full deployment counts, including after rollback", async (t) => {
  const deployments = [];
  t.mock.method(globalThis, "fetch", async (url, { method }) => {
    assert.equal(method, "GET");
    assert.ok(url.endsWith("/scripts/dya-studio/deployments"));
    return Response.json({ success: true, result: { deployments } });
  });
  for (const [version_id, percentage, expected] of [
    [id, 100, id],
    [id, 50, null],
    ["old", 100, "old"],
  ]) {
    deployments.push({
      created_on: new Date(deployments.length * 1000).toISOString(),
      versions: [{ version_id, percentage }],
    });
    assert.deepEqual(await (await send("/live")).json(), { id: expected });
  }
});

test("API errors never expose the token or complete publication", async (t) => {
  t.mock.method(
    globalThis,
    "fetch",
    async () => new Response(env.PRODUCTION_TOKEN, { status: 500 }),
  );
  const res = await send("/live");
  assert.equal(res.status, 502);
  assert.ok(!(await res.text()).includes(env.PRODUCTION_TOKEN));
});

test("workflow stages without production credentials and waits before tagging", () => {
  const yaml = readFileSync(".github/workflows/release.yml", "utf8");
  assert.doesNotMatch(yaml, /CLOUDFLARE_API_TOKEN|wrangler/);
  assert.match(
    yaml,
    /needs: verify-publication[\s\S]*release-candidate.mjs stage[\s\S]*needs: stage-release[\s\S]*needs.stage-release.outputs.id[\s\S]*release-candidate.mjs wait[\s\S]*git tag "v\$VERSION"[\s\S]*gh release create[\s\S]*gh workflow run electron.yml/,
  );
});
