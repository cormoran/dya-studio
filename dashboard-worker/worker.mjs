const pages = new Set([
  "/",
  "/index.html",
  "/data.json",
  "/style.css",
  "/app.js",
  "/coverage.js",
]);
const media = /^\/media\/(\d{10})\/[1-9]\d*-[1-9]\d*-clip-\d+\.webm$/;

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    const headers = {
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Content-Security-Policy":
        "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; media-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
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
    const result = new Response(asset.body, asset);
    for (const [key, value] of Object.entries(headers))
      result.headers.set(key, value);
    return result;
  },
};
