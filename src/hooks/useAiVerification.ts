import { useEffect, useRef, useState } from "react";
import { devOrigin, previewId } from "../lib/settingsAiSiteKey";
import { AI_SITE_KEY } from "../lib/viteEnv";

interface Turnstile {
  render(el: HTMLElement, options: Record<string, unknown>): string;
  remove(id: string): void;
}
let loading: Promise<Turnstile> | undefined;
function api() {
  if (!loading)
    loading = new Promise<Turnstile>((resolve, reject) => {
      const script = document.createElement("script");
      script.src =
        "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
      script.async = true;
      script.onload = () => {
        const widget = (window as Window & { turnstile?: Turnstile }).turnstile;
        if (widget) resolve(widget);
        else reject(Error());
      };
      script.onerror = () => reject(Error());
      document.head.append(script);
    }).catch((e) => {
      loading = undefined;
      throw e;
    });
  return loading;
}

export function useAiVerification(open: boolean) {
  const container = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"pending" | "ready" | "failed">("pending");
  const [attempt, setAttempt] = useState(0);
  // A session may expire while the chat is hidden. Check the cookie again
  // before enabling input, even when the previous check succeeded.
  if (!open && state !== "pending") setState("pending");
  function retry() {
    setState("pending");
    setAttempt((n) => n + 1);
  }
  useEffect(() => {
    if (!open || !AI_SITE_KEY) return;
    const controller = new AbortController();
    const { signal } = controller;
    let widget: Turnstile | undefined,
      id: string | undefined,
      renew: number | undefined;
    function failed() {
      if (!signal.aborted) setState("failed");
    }
    async function verify(token?: string) {
      try {
        const response = await fetch("/api/settings-ai/session", {
          method: "POST",
          mode: "same-origin",
          signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]),
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token }),
        });
        if (response.status === 401 && !token) {
          if (previewId(window.location.origin)) {
            if (signal.aborted || !container.current) return;
            const frame = document.createElement("iframe");
            const url = new URL("/api/settings-ai/preview", devOrigin);
            url.searchParams.set("parent", window.location.origin);
            frame.src = url.href;
            frame.width = "100%";
            frame.height = "70";
            frame.title = "Turnstile";
            const timeout = window.setTimeout(() => {
              stop();
              failed();
            }, 120000);
            function stop() {
              window.clearTimeout(timeout);
              window.removeEventListener("message", receive);
              frame.remove();
            }
            function receive(event: MessageEvent) {
              if (
                event.origin !== devOrigin ||
                event.source !== frame.contentWindow ||
                !Object.hasOwn(event.data ?? {}, "previewProof")
              )
                return;
              stop();
              const proof = event.data.previewProof;
              if (typeof proof === "string" && proof) void verify(proof);
              else failed();
            }
            signal.addEventListener("abort", stop, { once: true });
            window.addEventListener("message", receive);
            container.current.appendChild(frame);
            return;
          }
          widget = await api();
          if (signal.aborted || !container.current) return;
          id = widget.render(container.current, {
            sitekey: AI_SITE_KEY,
            action: "settings_ai",
            size: "flexible",
            appearance: "interaction-only",
            callback: verify,
            "error-callback": failed,
            "timeout-callback": failed,
            "expired-callback": failed,
          });
          return;
        }
        if (!response.ok) throw Error();
        const { ttl } = await response.json();
        if (signal.aborted) return;
        if (!Number.isInteger(ttl) || ttl <= 30 || ttl > 1800) throw Error();
        if (id) widget?.remove(id);
        id = undefined;
        setState("ready");
        renew = window.setTimeout(retry, (ttl - 25) * 1000);
      } catch {
        failed();
      }
    }
    void verify();
    return () => {
      controller.abort();
      window.clearTimeout(renew);
      if (id) widget?.remove(id);
    };
  }, [open, attempt]);
  return {
    container,
    retry,
    failed: state === "failed",
    ready: !AI_SITE_KEY || state === "ready",
  };
}
