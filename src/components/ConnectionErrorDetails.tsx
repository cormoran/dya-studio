import { useState } from "react";
import { useLanguage } from "../hooks/useLanguage";
import { usbSupport } from "../lib/transport/usb";

export function ConnectionErrorDetails({
  error,
  usb,
}: {
  error: string;
  usb?: "WebUSB" | "Web Serial" | null;
}) {
  const { t } = useLanguage();
  const [status, setStatus] = useState<"copied" | "failed">();
  const { webUsb, serial } = usbSupport();
  const chrome = navigator.userAgent.match(/Chrome\/\d+/)?.[0];
  const environment =
    usb !== undefined
      ? [
          `USB: ${usb ?? "unavailable"} (WebUSB=${webUsb}, Web Serial=${serial})`,
          `Android=${/\bAndroid\b/i.test(navigator.userAgent)}, ${chrome ?? "Chrome unknown"}, secureContext=${window.isSecureContext}`,
        ].join("\n")
      : "";
  const report = [error, environment].filter(Boolean).join("\n");
  async function copy() {
    try {
      await navigator.clipboard.writeText(report);
      setStatus("copied");
    } catch {
      setStatus("failed");
    }
  }
  return (
    <details className="mt-2 text-sm text-[var(--color-text-secondary)]">
      <summary className="cursor-pointer">{t("Error details")}</summary>
      <button
        type="button"
        className="my-2 rounded border px-3 py-2"
        onClick={copy}
      >
        {t("Copy error details")}
      </button>
      <span role="status" className="ml-2">
        {status === "copied" && t("Copied!")}
        {status === "failed" &&
          t("Select the details below and copy them manually.")}
      </span>
      <div className="select-text whitespace-pre-wrap [overflow-wrap:anywhere]">
        <p>{error}</p>
        {environment && <p>{environment}</p>}
      </div>
    </details>
  );
}
