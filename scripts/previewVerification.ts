import { previewId } from "../src/lib/settingsAiSiteKey";

// Only a validated preview origin is interpolated. The token has a separate
// action and version, and is delivered only to that exact parent window.
export function previewVerification(parent: string, sitekey: string) {
  const id = previewId(parent);
  if (!id || !/^[\w-]+$/.test(sitekey))
    return new Response(null, { status: 403 });
  return new Response(
    `<!doctype html><html><body style="margin:0">
<div id="challenge"></div>
<script>
const send = token => window.parent.postMessage({previewProof:token}, "${parent}");
function renderChallenge(){
  turnstile.render("#challenge", {
    sitekey:"${sitekey}", action:"settings_ai_pr", cData:"${id}",
    size:"flexible", callback:send,
    "error-callback":()=>send(null), "timeout-callback":()=>send(null)
  });
}
</script>
<script src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=renderChallenge" async></script></body></html>`,
    {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Content-Security-Policy": "frame-ancestors " + parent,
        "Referrer-Policy": "no-referrer",
      },
    },
  );
}
