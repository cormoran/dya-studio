const pages = new Set([
  "/",
  "/index.html",
  "/data.json",
  "/history.html",
  "/history.json",
  "/style.css",
  "/app.js",
  "/theme.js",
  "/dya.svg",
  "/coverage.js",
]);
const media = /^\/media\/(\d{10})\/[1-9]\d*-[1-9]\d*-clip-\d+\.webm$/;

// Workers Assets may ignore Range. Chromium then starts a clip at zero
// even when the viewer selected a later step. Clips are capped at 25 MiB
// by the publisher. Keep native partial responses and regular GETs streaming.
async function videoResponse(request, asset) {
  const response = new Response(asset.body, asset);
  if (asset.status !== 200) return response;
  response.headers.set("Accept-Ranges", "bytes");
  const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get("Range") ?? "");
  if (
    request.method !== "GET" ||
    !range ||
    (!range[1] && !range[2]) ||
    request.headers.has("If-Range")
  )
    return response;
  const clip = await response.blob();
  const size = clip.size;
  const start = range[1]
    ? Number(range[1])
    : Math.max(0, size - Number(range[2]));
  const end =
    range[1] && range[2] ? Math.min(size - 1, Number(range[2])) : size - 1;
  if (start > end) {
    return new Response(null, {
      status: 416,
      headers: { "Content-Range": "bytes */" + size },
    });
  }
  const headers = response.headers;
  headers.delete("Content-Encoding");
  headers.set("Content-Range", "bytes " + start + "-" + end + "/" + size);
  headers.set("Content-Length", String(end - start + 1));
  return new Response(clip.slice(start, end + 1, clip.type), {
    status: 206,
    headers,
  });
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    const headers = {
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Content-Security-Policy":
        "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; media-src 'self'; img-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    };
    if (!["GET", "HEAD"].includes(request.method))
      return new Response(null, {
        status: 405,
        headers: { ...headers, Allow: "GET, HEAD" },
      });
    if (!pages.has(pathname)) {
      const match = media.exec(pathname);
      if (!match) return new Response(null, { status: 404, headers });
      if (Number(match[1]) * 1000 <= Date.now())
        return new Response(null, { status: 410, headers });
    }
    // Canonical allowlisted asset paths only. Range and conditional headers survive the rewrite.
    const url = new URL(request.url);
    url.search = "";
    if (pathname === "/") url.pathname = "/index.html";
    const asset = await env.ASSETS.fetch(new Request(url, request));
    const result = media.test(pathname)
      ? await videoResponse(request, asset)
      : new Response(asset.body, asset);
    for (const [key, value] of Object.entries(headers))
      result.headers.set(key, value);
    return result;
  },
};
