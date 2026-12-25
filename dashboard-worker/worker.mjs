import { moviePath, evidence } from "./evidence.mjs";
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
    if (moviePath.test(pathname)) {
      try {
        return await evidence(request, env.EVIDENCE, pathname, headers);
      } catch {
        return new Response(null, {
          status: 503,
          headers: { "Cache-Control": "no-store" },
        });
      }
    }
    if (!["GET", "HEAD"].includes(request.method))
      return new Response(null, {
        status: 405,
        headers: { ...headers, Allow: "GET, HEAD" },
      });
    if (!pages.has(pathname))
      return new Response(null, { status: 404, headers });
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
