import { useContext, useId, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import clsx from "clsx";
import {
  IconAlertTriangle,
  IconBulb,
  IconCopy,
  IconX,
} from "@tabler/icons-react";
import { ConnectionContext } from "../../contexts/DeviceConnectionContext";
import { useLanguage } from "../../hooks/useLanguage";
import {
  buildFirmwarePrompt,
  firmwareFeatures,
  firmwareRepositoryUrl,
  suggestFirmwareRepository,
} from "../../lib/firmwarePrompt";

export function FirmwarePromptLink({ inline = false }: { inline?: boolean }) {
  const { t } = useLanguage();
  const { deviceName, connectionMethod } = useContext(ConnectionContext);
  const name = connectionMethod === "demo" ? undefined : deviceName;

  return (
    <Dialog.Root>
      <span className={inline ? "inline-flex" : "ml-auto flex justify-end"}>
        <Dialog.Trigger asChild>
          <button
            type="button"
            className={clsx(
              "inline-flex items-center gap-1 rounded-sm focus-visible:outline-2 focus-visible:outline-[var(--color-electric)]",
              inline
                ? "text-sm text-[var(--color-electric)] underline transition-colors hover:text-[var(--color-neon)]"
                : "text-xs text-[var(--color-text-muted)] hover:text-[var(--color-electric)] hover:underline",
            )}
          >
            <IconBulb size={inline ? 16 : 14} aria-hidden="true" />
            {t("Build compatible firmware")}
          </button>
        </Dialog.Trigger>
      </span>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm" />
        <Dialog.Content className="fixed top-1/2 left-1/2 z-50 max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] max-w-3xl -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-4 shadow-2xl sm:p-6">
          <FirmwarePromptForm key={name} deviceName={name} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function FirmwarePromptForm({ deviceName }: { deviceName?: string }) {
  const { t, language } = useLanguage();
  const repoId = useId();
  const promptId = useId();
  const [repository, setRepository] = useState(() =>
    suggestFirmwareRepository(deviceName),
  );
  const [selected, setSelected] = useState(() =>
    firmwareFeatures.filter(({ id }) => id !== "devtool").map(({ id }) => id),
  );
  const [copyResult, setCopyResult] = useState<{
    prompt: string;
    copied: boolean;
  } | null>(null);
  const url = firmwareRepositoryUrl(repository);
  const invalidRepo = Boolean(repository.trim()) && !url;
  const prompt = buildFirmwarePrompt(url, deviceName, selected, language);
  const currentResult = copyResult?.prompt === prompt ? copyResult : null;

  async function copyPrompt() {
    try {
      await navigator.clipboard.writeText(prompt);
      setCopyResult({ prompt, copied: true });
    } catch {
      setCopyResult({ prompt, copied: false });
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-1">
          <Dialog.Title className="text-lg font-semibold">
            {t("AI prompt to build DYA Studio-compatible ZMK firmware")}
          </Dialog.Title>
          <Dialog.Description className="text-xs leading-relaxed text-[var(--color-text-muted)]">
            {t("Paste into Codex Work, Claude Cowork, or Muse to build a UF2.")}
          </Dialog.Description>
        </div>
        <Dialog.Close asChild>
          <button
            type="button"
            className="btn-ghost shrink-0 p-1.5"
            aria-label={t("Close")}
          >
            <IconX size={20} aria-hidden="true" />
          </button>
        </Dialog.Close>
      </div>

      <div className="space-y-1.5">
        <label htmlFor={repoId} className="block text-sm font-medium">
          {t("Current zmk-config repository")}
        </label>
        <input
          id={repoId}
          type="url"
          spellCheck={false}
          autoCapitalize="off"
          placeholder="https://github.com/owner/zmk-config"
          value={repository}
          aria-invalid={invalidRepo}
          aria-describedby={`${repoId}-hint`}
          onChange={(event) => {
            setRepository(event.target.value);
            setCopyResult(null);
          }}
          className="w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2 text-sm"
        />
        <p
          id={`${repoId}-hint`}
          className="text-xs text-[var(--color-text-muted)]"
        >
          {invalidRepo ? (
            t(
              "Enter an HTTPS GitHub repository URL, such as https://github.com/owner/zmk-config.",
            )
          ) : (
            <>
              <span className="block">
                {t("Enter the URL of your own config if you have one.")}
              </span>
              <span className="block">
                {t(
                  "The prefilled URL is the keyboard maker’s official repository.",
                )}
              </span>
            </>
          )}
        </p>
      </div>

      <details className="rounded-lg border border-[var(--color-border)] px-3 py-2.5">
        <summary className="cursor-pointer text-sm font-medium">
          {t("Features ({{selected}} of {{total}} selected)", {
            selected: selected.length,
            total: firmwareFeatures.length,
          })}
        </summary>
        <div className="mt-3 grid gap-x-4 gap-y-2 sm:grid-cols-2">
          {firmwareFeatures.map(({ id, label }) => (
            <label key={id} className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="mt-0.5 accent-[var(--color-electric)]"
                checked={selected.includes(id)}
                onChange={(event) => {
                  const checked = event.target.checked;
                  setSelected((previous) =>
                    checked
                      ? [...previous, id]
                      : previous.filter((item) => item !== id),
                  );
                  setCopyResult(null);
                }}
              />
              {t(label)}
            </label>
          ))}
        </div>
      </details>

      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label htmlFor={promptId} className="text-sm font-medium">
            {t("Firmware prompt")}
          </label>
          <button
            type="button"
            className="ml-auto inline-flex min-h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-xs font-medium text-[var(--color-electric)] transition-colors hover:bg-[var(--color-electric)]/10 focus-visible:outline-2 focus-visible:outline-[var(--color-electric)] disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent"
            disabled={!url || selected.length === 0}
            onClick={copyPrompt}
          >
            <IconCopy size={14} aria-hidden="true" />
            {t("Copy prompt")}
          </button>
        </div>
        <textarea
          id={promptId}
          readOnly
          value={prompt}
          className="block h-44 w-full resize-none rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] p-3 font-mono text-xs leading-relaxed"
        />
        {selected.length === 0 && (
          <p className="text-xs text-[var(--color-text-muted)]">
            {t("Select at least one feature to copy the prompt.")}
          </p>
        )}
        <p role="status" className="text-xs text-[var(--color-text-muted)]">
          {currentResult
            ? currentResult.copied
              ? t("Prompt copied.")
              : t(
                  "Clipboard access failed. Select and copy the prompt manually.",
                )
            : ""}
        </p>
      </div>

      <div className="flex items-start gap-1.5 text-[11px] leading-relaxed text-[var(--color-text-muted)]">
        <IconAlertTriangle
          size={13}
          className="mt-0.5 shrink-0 text-[var(--color-warning)]"
          aria-hidden="true"
        />
        <div className="space-y-0.5">
          <p className="font-medium text-[var(--color-text)]">
            {t("Flash AI-generated firmware at your own risk.")}
          </p>
          <p>
            {t(
              "Flashing could damage your keyboard and is likely to erase saved settings, including keymaps, macros, and Bluetooth pairings.",
            )}
          </p>
          <p>
            {t(
              "Back up your settings and keep the original firmware before flashing.",
            )}
          </p>
        </div>
      </div>
    </div>
  );
}
