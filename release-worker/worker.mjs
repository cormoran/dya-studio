// Install only from an independently reviewed copy, outside GitHub Actions.
import { Buffer } from "node:buffer";
import { createHash, timingSafeEqual } from "node:crypto";

const script = "/scripts/dya-studio";
const types = new Map(
  Object.entries({
    html: "text/html; charset=utf-8",
    css: "text/css; charset=utf-8",
    js: "text/javascript; charset=utf-8",
    svg: "image/svg+xml",
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    txt: "text/plain; charset=utf-8",
    xml: "application/xml",
    webp: "image/webp",
    woff2: "font/woff2",
    json: "application/json",
  }),
);

function digest(data) {
  return createHash("sha256").update(data).digest();
}

async function api(env, path, body, token = env.PRODUCTION_TOKEN) {
  const response = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${env.ACCOUNT_ID}/workers${path}`,
    {
      method: body ? "POST" : "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        ...(typeof body === "string" && { "Content-Type": "application/json" }),
      },
      body,
      redirect: "manual",
    },
  );
  if (!response.ok) throw new Error("Cloudflare request failed");
  const { success, result } = await response.json();
  if (!success) throw new Error("Cloudflare API error");
  return result;
}

async function stage(request, env) {
  const version = request.headers.get("X-Version");
  const sha = request.headers.get("X-Commit");
  const size = Number(request.headers.get("Content-Length"));
  if (
    !/^\d{4}\.\d{2}\.\d{2}\.\d+$/.test(version) ||
    version.length > 24 ||
    !/^[a-f0-9]{40}$/.test(sha) ||
    !(size > 0 && size <= 12 * 1024 ** 2)
  ) {
    return new Response("Invalid release metadata or size", { status: 400 });
  }

  const manifest = Object.create(null);
  const files = new Map();
  const checksums = [];
  for (const [path, file] of await request.formData()) {
    const type = types.get(path.split(".").at(-1));
    if (
      !type ||
      !/^\/(?:[\w-]+\/)*[\w-]+(?:\.[\w-]+)+$/.test(path) ||
      manifest[path] ||
      typeof file === "string" ||
      checksums.length >= 500
    ) {
      return new Response("Invalid asset", { status: 400 });
    }
    const bytes = Buffer.from(await file.arrayBuffer());
    const checksum = digest(bytes).toString("hex");
    const hash = digest(type + ":" + checksum)
      .toString("hex")
      .slice(0, 32);
    checksums.push(checksum + "  " + path);
    manifest[path] = { hash, size: bytes.length };
    files.set(hash, { type, bytes });
  }
  if (!manifest["/index.html"]?.size)
    return new Response("Missing index", { status: 400 });
  const checksum = digest(checksums.sort().join("\n")).toString("hex");

  const session = await api(
    env,
    script + "/assets-upload-session",
    JSON.stringify({ manifest }),
  );
  let jwt = session.buckets.length ? undefined : session.jwt;
  for (const bucket of session.buckets) {
    const data = new FormData();
    for (const hash of bucket) {
      const { bytes, type } = files.get(hash);
      data.append(hash, new Blob([bytes.toString("base64")], { type }), hash);
    }
    const result = await api(
      env,
      "/assets/upload?base64=true",
      data,
      session.jwt,
    );
    if (result?.jwt) jwt = result.jwt;
  }
  if (!jwt) throw new Error("Incomplete asset upload");

  // Never accept module parts, metadata, bindings, routing or API paths from CI.
  const form = new FormData();
  form.set(
    "metadata",
    JSON.stringify({
      compatibility_date: "2024-06-11",
      assets: {
        jwt,
        config: { not_found_handling: "single-page-application" },
      },
      annotations: {
        "workers/tag": version,
        "workers/message": sha + " sha256:" + checksum,
      },
    }),
  );
  const { id } = await api(env, script + "/versions", form);
  return Response.json({
    id,
    checksum,
    preview: `https://${id.slice(0, 8)}-dya-studio.${env.SUBDOMAIN}.workers.dev`,
  });
}

export default {
  async fetch(request, env) {
    if (
      !env.UPLOAD_TOKEN ||
      !env.PRODUCTION_TOKEN ||
      !env.ACCOUNT_ID ||
      !env.SUBDOMAIN ||
      !timingSafeEqual(
        digest(request.headers.get("Authorization") ?? ""),
        digest("Bearer " + env.UPLOAD_TOKEN),
      )
    ) {
      return new Response("Forbidden", { status: 403 });
    }
    const path = new URL(request.url).pathname;
    try {
      if (request.method === "POST" && path === "/candidate")
        return await stage(request, env);
      if (request.method === "GET" && path === "/live") {
        const { deployments } = await api(env, script + "/deployments");
        const [latest] = deployments.sort(
          (a, b) => Date.parse(b.created_on) - Date.parse(a.created_on),
        );
        const versions = latest?.versions ?? [];
        return Response.json(
          {
            id:
              versions.length === 1 && versions[0].percentage === 100
                ? versions[0].version_id
                : null,
          },
          { headers: { "Cache-Control": "no-store" } },
        );
      }
      return new Response("Not found", { status: 404 });
    } catch {
      return new Response("Release API failed", { status: 502 });
    }
  },
};
