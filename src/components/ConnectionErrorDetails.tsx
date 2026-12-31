import { useState } from "react";
import { useLanguage } from "../hooks/useLanguage";

export function ConnectionErrorDetails({ error }: { error: string }) {
  const { t } = useLanguage();
  const [status, setStatus] = useState<"copied" | "failed">();
  async function copy() {
    try {
      await navigator.clipboard.writeText(error);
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
      <p className="select-text whitespace-pre-wrap [overflow-wrap:anywhere]">
        {error}
      </p>
    </details>
  );
}
