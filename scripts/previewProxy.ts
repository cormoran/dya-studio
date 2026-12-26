// Only the trusted workflow revision supplies this Worker. PRs supply assets.
import { previewId } from "../src/lib/settingsAiSiteKey";

type Binding = { fetch(request: Request): Promise<Response> };
export default {
  async fetch(
    request: Request,
    env: {
      VERSION: { id: string };
      DEV: Binding;
      ASSETS: Binding;
    },
  ) {
    const { origin, pathname } = new URL(request.url);
    if (!pathname.startsWith("/api/")) return env.ASSETS.fetch(request);
    const id = previewId(origin);
    if (
      !id ||
      id !== env.VERSION.id.slice(0, 8) ||
      request.method !== "POST" ||
      request.headers.get("Origin") !== origin ||
      !["/api/settings-ai", "/api/settings-ai/session"].includes(pathname)
    )
      return new Response(null, { status: 403 });
    // Preserve the preview URL, IP, Origin and host-only session cookie.
    return env.DEV.fetch(request);
  },
};
