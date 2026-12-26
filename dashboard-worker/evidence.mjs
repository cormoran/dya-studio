// A short-lived write permit is issued by the owner workflow for one exact
// release, scenario and file. Only finished movies have public object paths.
export const moviePath =
  /^\/evidence\/(?:bench|[1-9]\d{0,14})\/[a-f0-9]{40}\/[1-9]\d{0,14}-[1-9]\d{0,5}\/(usb|ble|split)\.mp4$/;
export const limit = 90 * 1024 * 1024;
export const week = 7 * 86400_000;
export const permitKey = (hash) => "hardware/v1/permits/" + hash;
export const movieKey = (path) => "hardware/v1" + path;

async function permission(request, bucket, path) {
  const secret = /^Bearer ([0-9a-f]{64})$/.exec(
    request.headers.get("Authorization"),
  )?.[1];
  if (!secret) return;
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(secret),
  );
  const hash = Array.from(new Uint8Array(bytes), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
  const ticket = await bucket.get(permitKey(hash));
  if (!ticket) return;
  const data = await ticket.json();
  if (
    data.path === path &&
    Number.isSafeInteger(data.size) &&
    data.size > 0 &&
    data.size <= limit &&
    /^[a-f0-9]{64}$/.test(data.digest) &&
    data.until > Date.now() &&
    data.expires > Date.now() &&
    data.expires <= Date.now() + week
  )
    return data;
}

function byteRange(header, size) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!match || !(match[1] || match[2])) return;
  const offset = match[1]
    ? Number(match[1])
    : Math.max(0, size - Number(match[2]));
  const end =
    match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  return { offset, length: end - offset + 1 };
}

export async function evidence(request, bucket, path, headers) {
  const reply = (status, body = null) =>
    new Response(body, { status, headers });
  if (!bucket) return reply(503);
  const key = movieKey(path);
  if (
    request.method === "PUT" ||
    (request.method === "HEAD" && request.headers.has("Authorization"))
  ) {
    const grant = await permission(request, bucket, path);
    if (!grant) return reply(403);
    if (request.method === "HEAD") return reply(204);
    if (
      !request.body ||
      Number(request.headers.get("Content-Length")) !== grant.size ||
      request.headers.get("Content-Type") !== "video/mp4" ||
      request.headers.has("Content-Encoding")
    )
      return reply(400);
    // R2 checks the digest before committing. A second writer cannot replace a recording.
    const stored = await bucket.put(key, request.body, {
      onlyIf: { etagDoesNotMatch: "*" },
      sha256: grant.digest,
      httpMetadata: { contentType: "video/mp4" },
      customMetadata: { expires: String(grant.expires), digest: grant.digest },
    });
    return reply(stored ? 201 : 409);
  }
  if (!["GET", "HEAD"].includes(request.method)) return reply(405);
  const item = await bucket.head(key);
  if (!item) return reply(404);
  const expiry = Number(item.customMetadata?.expires);
  if (!(expiry > Date.now() && expiry <= item.uploaded.getTime() + week))
    return reply(410);
  const range =
    request.method === "GET" && !request.headers.has("If-Range")
      ? byteRange(request.headers.get("Range"), item.size)
      : undefined;
  if (range && range.length <= 0) {
    headers["Content-Range"] = "bytes */" + item.size;
    return reply(416);
  }
  headers["Content-Type"] = "video/mp4";
  headers["Accept-Ranges"] = "bytes";
  headers["Content-Length"] = String(range?.length ?? item.size);
  headers["X-Evidence-Expires"] = new Date(expiry).toISOString();
  headers["X-Evidence-SHA256"] = item.customMetadata.digest;
  if (request.method === "HEAD") return reply(200);
  const object = await bucket.get(key, {
    onlyIf: { etagMatches: item.etag },
    range,
  });
  if (!object?.body) return new Response(null, { status: 404 });
  if (range)
    headers["Content-Range"] =
      `bytes ${range.offset}-${range.offset + range.length - 1}/${item.size}`;
  return reply(range ? 206 : 200, object.body);
}
