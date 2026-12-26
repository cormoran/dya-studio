import {
  newChat,
  restoreChat,
  clearSavedChat,
  saveChat,
  type Turn,
} from "../lib/aiChatSession";
import * as Popover from "@radix-ui/react-popover";
import { useAiVerification } from "../hooks/useAiVerification";
import type { SettingsAiResponse } from "../../scripts/settingsAiPolicy";
import {
  AiConversation,
  accumulateUsage,
  compactAt,
  type AiUsage,
  isAiTab,
  checkScope,
  type AiTab,
} from "../lib/aiConversation";
import { PMW3610_CUSTOM_SETTINGS_IDENTIFIER } from "./AdvancedSettingsSection";
import {
  type AiPages,
  processorWrite,
  processorState,
  connectionWrite,
  connectionState,
} from "../lib/aiDevice";
import {
  keyboardCatalog,
  label,
  localSwap,
  KeyTargetError,
  keyboardWrites,
  type AiKeyboard,
  type Write,
} from "../lib/aiKeyboard";
import { aiErrorMessage, settingsAiErrors } from "../lib/settingsAiErrors";
import { reportKey, reportingHeaders, shareErrors } from "../lib/aiReporting";
import { AI_SITE_KEY, BUILD_LABEL, SETTINGS_AI_CODEX } from "../lib/viteEnv";
import {
  useContext,
  useEffect,
  useLayoutEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import { useVoiceInput } from "../hooks/useVoiceInput";
import {
  IconTrash,
  IconMicrophone,
  IconPlayerStop,
  IconSparkles,
  IconSend,
  IconX,
} from "@tabler/icons-react";
import { ZMKAppContext } from "@cormoran/zmk-studio-react-hook";
import { useLanguage } from "../hooks/useLanguage";
import { useFloatingWindow } from "../hooks/useFloatingWindow";
import { useCustomSettings } from "../hooks/useCustomSettings";
import { candidates, describe, validatePlan } from "../lib/settingsAi";

function tabState(
  tab: AiTab,
  catalog: ReturnType<typeof keyboardCatalog>,
  settings: ReturnType<typeof describe>,
  pages: AiPages,
  dirtySections: { index: number; name: string }[],
) {
  switch (tab) {
    case "keymap":
      return { keyboard: catalog ? { ...catalog, inertia: undefined } : null };
    case "trackball":
      return {
        ...processorState(pages.trackball.current!),
        inertia: catalog?.inertia ?? [],
        settings,
        dirtySections,
      };
    case "connection":
      return { connection: connectionState(pages.connection.current!) };
    case "settings":
      return { settings, dirtySections };
    default:
      return {};
  }
}

// Messages explicitly intended for users, never raw backend or RPC errors.
class ChatError extends Error {}

async function requestPlan(
  conversation: AiConversation,
  session: string,
  reporting: Record<string, string>,
  signal: AbortSignal,
  t: ReturnType<typeof useLanguage>["t"],
  retry: () => void,
  onUsage: (usage: AiUsage) => void,
  onCompact: () => void,
): Promise<{
  message: string;
  changes: unknown[];
  edits?: unknown[][];
  rejected?: boolean;
  tab?: AiTab;
  continue?: boolean;
  refresh?: true;
}> {
  const response = await fetch("/api/settings-ai", {
    method: "POST",
    mode: "same-origin",
    headers: {
      "Content-Type": "application/json",
      "x-session-affinity": session,
      ...reporting,
    },
    signal,
    body: JSON.stringify(conversation.messages),
  });
  if (!response.ok) {
    if (response.status === 401) retry();
    const failure = await response.json().catch(() => null);
    if (failure?.usage && !signal.aborted) onUsage(failure.usage);
    const reason = failure?.reason;
    if (
      response.status === 413 &&
      (reason === "tokens" || reason === "size") &&
      conversation.compactPending()
    ) {
      signal.throwIfAborted();
      onCompact();
      return requestPlan(
        conversation,
        session,
        reporting,
        signal,
        t,
        retry,
        onUsage,
        onCompact,
      );
    }
    throw new ChatError(
      aiErrorMessage(
        reason,
        response.status,
        response.headers.get("Retry-After"),
        t,
        BUILD_LABEL ? settingsAiErrors : undefined,
      ),
    );
  }
  const { reply, operations, usage }: SettingsAiResponse & { usage?: AiUsage } =
    await response.json();
  if (usage && !signal.aborted) onUsage(usage);
  if (operations === null)
    return {
      message: t("I can only help with keyboard settings."),
      rejected: true,
      changes: [],
    };
  return { changes: [], message: reply, ...operations };
}

const windowOpenKey = "dya-studio:ai-window-open";

function initialWindowOpen() {
  try {
    const saved = localStorage.getItem(windowOpenKey);
    if (saved === "ON" || saved === "OFF") return saved === "ON";
  } catch {
    // Fall back to the initial layout when storage is unavailable.
  }
  return window.matchMedia("(min-width: 640px)").matches;
}

function ClearChat({
  disabled,
  onClear,
}: {
  disabled: boolean;
  onClear: () => void;
}) {
  const { t } = useLanguage();
  return (
    <Popover.Root>
      <Popover.Trigger
        aria-label={t("Clear chat")}
        title={t("Clear chat")}
        disabled={disabled}
        className="rounded-md p-1 text-[var(--color-text-muted)] hover:text-[var(--color-electric)] disabled:opacity-40"
      >
        <IconTrash size={16} aria-hidden="true" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="end"
          sideOffset={8}
          collisionPadding={8}
          aria-label={t("Clear chat?")}
          className="z-[45] w-64 max-w-[calc(100vw-1rem)] rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-3 text-sm text-[var(--color-text)] shadow-xl"
        >
          <strong>{t("Clear chat?")}</strong>
          <p className="mt-1 text-xs text-[var(--color-text-muted)]">
            {t("Keyboard changes will be kept.")}
          </p>
          <div className="mt-3 flex justify-end gap-2">
            <Popover.Close className="rounded-lg px-3 py-1.5 hover:bg-[var(--color-surface-elevated)]">
              {t("Cancel")}
            </Popover.Close>
            <Popover.Close
              disabled={disabled}
              onClick={onClear}
              className="rounded-lg bg-red-600 px-3 py-1.5 font-medium text-white disabled:opacity-40"
            >
              {t("Clear")}
            </Popover.Close>
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

export function SettingsAi({
  storageKey,
  pages,
  keyboard,
  onOpen,
  activeTab,
  navigate,
}: {
  storageKey?: string;
  pages: AiPages;
  keyboard: React.RefObject<AiKeyboard | null>;
  onOpen: () => void;
  activeTab: string;
  navigate: (tab: string) => void;
}) {
  const { t } = useLanguage();
  const app = useContext(ZMKAppContext);
  const connection = app?.state.connection;
  const [windowOpen, setOpen] = useState(initialWindowOpen);
  const available = isAiTab(activeTab);
  const open = available && windowOpen;
  const prepareKeyboard = useEffectEvent(onOpen);
  useEffect(() => {
    if (open) prepareKeyboard();
  }, [open]);

  function changeWindowOpen(next: boolean) {
    setOpen(next);
    try {
      localStorage.setItem(windowOpenKey, next ? "ON" : "OFF");
    } catch {
      // Keep the window usable when storage is unavailable.
    }
  }

  const [details, setDetails] = useState(shareErrors);
  const [storageError, setStorageError] = useState(false);
  const [pending, setPending] = useState<string[]>([]);
  const verification = useAiVerification(open && pending.length > 0);
  const [chat, setChat] = useState(() => restoreChat(storageKey) ?? newChat());
  const { conversation, session, history, usage } = chat;
  const inputRef = useRef<HTMLInputElement>(null);
  const currentTab = useRef(activeTab);
  useLayoutEffect(() => {
    currentTab.current = activeTab;
  }, [activeTab]);
  const [input, setInput] = useState("");
  const log = useRef<HTMLDivElement>(null);
  const task = useRef<AbortController | null>(null);
  const [position, setPosition] = useState<{ left: number; top: number }>();
  const floating = useFloatingWindow(
    true,
    open,
    undefined,
    position,
    setPosition,
  );
  const [size, setSize] = useState<{ width: number; height: number }>();
  const resize = useRef<{ x: number; y: number; rect: DOMRect } | null>(null);
  function resizeFromCorner(rect: DOMRect, dx: number, dy: number) {
    const right = Math.min(window.innerWidth - 6, Math.max(rect.right, 291));
    const bottom = Math.min(window.innerHeight - 6, Math.max(rect.bottom, 241));
    const width = Math.min(right - 6, Math.max(285, rect.width - dx));
    const height = Math.min(bottom - 6, Math.max(235, rect.height - dy));
    setPosition({ left: right - width, top: bottom - height });
    setSize({ width, height });
  }
  const {
    loadSettings,
    writeSettingToMemory,
    saveSection,
    discardSection,
    isAvailable,
    error,
  } = useCustomSettings({ autoLoad: false, broadcastMemoryWrites: true });
  useEffect(() => () => task.current?.abort(), [connection]);
  const voice = useVoiceInput(
    open && !!connection && !verification.checking,
    connection,
  );
  useEffect(() => {
    if (log.current)
      log.current.scrollTop =
        history.length || pending.length || voice.listening || voice.transcript
          ? log.current.scrollHeight
          : 0;
  }, [history, pending, open, voice.transcript, voice.listening]);

  function clearChat() {
    if (task.current || pending.length) return;
    voice.cancel();
    clearSavedChat(storageKey);
    setChat(newChat());
    setInput("");
    inputRef.current?.focus();
  }

  function enqueue(text: string) {
    const trimmed = text.trim();
    if (trimmed) setPending((queue) => [...queue, trimmed]);
  }

  // Serialize both speech and typed requests. The next turn reads the
  // committed editor state and tab after the previous turn has finished.
  const send = useEffectEvent(async (request: string) => {
    const originTab = currentTab.current;
    if (!isAiTab(originTab)) return;
    const controller = new AbortController();
    task.current = controller;
    const { signal } = controller;
    const turn: Turn = { request, reply: "", applied: [] };
    let updated = chat;
    let compactAfterTurn = false;
    let destination: AiTab | undefined;
    let operations: unknown;
    let historyReply: string | undefined;
    let refresh: "available" | "pending" | "used" = "available";
    const notApplied = new Set<string>();
    try {
      while (true) {
        const current = currentTab.current;
        if (!isAiTab(current))
          throw new ChatError(t("Settings changed. Try again."));
        const tab = current;
        const deadline = Date.now() + 30000;
        while (
          ((tab === "keymap" || tab === "trackball") &&
            (!keyboard.current ||
              keyboard.current.busy ||
              (!keyboard.current.keymap.isFullyLoaded &&
                !keyboard.current.keymap.error))) ||
          (tab === "trackball" &&
            (!pages.trackball.current || pages.trackball.current.busy)) ||
          (tab === "connection" &&
            (!pages.connection.current || pages.connection.current.busy))
        ) {
          signal.throwIfAborted();
          if (Date.now() > deadline)
            throw new ChatError(t("Settings are still loading. Try again."));
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
        const local =
          refresh !== "pending" && tab === "keymap" && keyboard.current
            ? localSwap(request, keyboard.current.selectedLayerIndex)
            : undefined;
        const custom = tab === "trackball" || tab === "settings";
        const listed = custom && isAvailable ? await loadSettings() : [];
        signal.throwIfAborted();
        const snapshot = keyboard.current
          ? { ...keyboard.current, input: pages.trackball.current?.input }
          : undefined;
        const layout =
          snapshot && (tab === "keymap" || tab === "trackball")
            ? keyboardCatalog(snapshot)
            : undefined;
        const names =
          app?.state.customSubsystems?.subsystems.map((s) => s.identifier) ??
          [];
        const items = candidates(listed, snapshot).filter(
          (item) =>
            tab === "settings" ||
            names[item.setting.customSubsystemIndex] ===
              PMW3610_CUSTOM_SETTINGS_IDENTIFIER,
        );
        const settings = describe(items, names);
        if (currentTab.current !== tab)
          throw new ChatError(t("Settings changed. Try again."));
        const dirtySections = [
          ...new Set(
            items
              .filter((item) => item.setting.hasUnsavedValue)
              .map((item) => item.setting.customSubsystemIndex),
          ),
        ].map((index) => ({ index, name: names[index] }));
        const state = tabState(tab, layout, settings, pages, dirtySections);
        const expected = conversation.user(tab, state, request, {
          continuation: destination !== undefined,
          refreshed: refresh === "pending",
        });
        const plan: Awaited<ReturnType<typeof requestPlan>> =
          local ??
          (await requestPlan(
            conversation,
            session,
            AI_SITE_KEY
              ? reportingHeaders(app?.state.deviceInfo?.name, details)
              : {},
            signal,
            t,
            verification.retry,
            (latest) => {
              updated = {
                ...updated,
                usage: accumulateUsage(updated.usage, latest),
              };
              setChat(updated);
              compactAfterTurn ||= latest.context >= compactAt;
            },
            () => {
              compactAfterTurn = false;
              updated = {
                ...updated,
                history: [...updated.history, "compaction"],
              };
              setChat(updated);
            },
          ));
        signal.throwIfAborted();
        if (refresh === "pending") {
          updated = { ...updated, history: [...updated.history, "refresh"] };
          setChat(updated);
          refresh = "used";
        }
        if (plan.refresh) {
          if (currentTab.current !== tab)
            throw new ChatError(t("Settings changed. Try again."));
          operations = { refresh: true };
          historyReply = "";
          if (refresh === "used")
            throw new ChatError(
              t(
                "The AI still could not verify the latest page data. Clarify your request and try again.",
              ),
            );
          refresh = "pending";
          conversation.assistant({ operations });
          operations = undefined;
          continue;
        }
        historyReply = plan.rejected ? "" : plan.message;
        operations = plan.rejected
          ? null
          : plan.tab
            ? { tab: plan.tab, continue: !!plan.continue }
            : { changes: plan.changes, edits: plan.edits ?? [] };
        if (plan.tab) notApplied.add("tab");
        plan.changes.forEach((_, i) => notApplied.add("changes[" + i + "]"));
        plan.edits?.forEach((_, i) => notApplied.add("edits[" + i + "]"));
        const { message, changes } = validatePlan(plan, items, snapshot);
        // Unchanged settings already have the requested value, even if
        // another write in this batch fails.
        plan.changes.forEach((_, i) => {
          if (!changes.some((c) => c.operationIndex === i))
            notApplied.delete("changes[" + i + "]");
        });
        signal.throwIfAborted();
        if (currentTab.current !== tab)
          throw new ChatError(t("Settings changed. Try again."));
        checkScope(tab, plan.edits, plan.changes, plan.tab);
        if (plan.tab !== undefined) {
          if (
            destination ||
            plan.tab === tab ||
            (typeof plan.continue !== "boolean" && plan.continue !== undefined)
          )
            throw Error();
          navigate(plan.tab);
          notApplied.delete("tab");
          destination = plan.tab;
          turn.reply = message;
          if (!plan.continue) break;
          conversation.assistant({ message, operations });
          operations = undefined;
          historyReply = "";
          const navigationDeadline = Date.now() + 3000;
          while (currentTab.current !== plan.tab) {
            signal.throwIfAborted();
            if (Date.now() > navigationDeadline)
              throw new ChatError(t("Settings changed. Try again."));
            await new Promise((resolve) => setTimeout(resolve, 50));
          }
          continue;
        }
        const edits = plan.edits ?? [];
        const writes: Write[] =
          tab === "keymap"
            ? keyboardWrites(snapshot, edits, signal)
            : edits.map((edit) => {
                const [op, index] = edit;
                if (op === "saveSection" || op === "discardSection") {
                  const section = dirtySections.find((s) => s.index === index);
                  if (!section || edit.length !== 2) throw Error();
                  const save = op === "saveSection";
                  return {
                    description:
                      (save ? "Save" : "Discard") +
                      " all changes / " +
                      section.name +
                      " #" +
                      section.index,
                    confirm: true,
                    run: () =>
                      (save ? saveSection : discardSection)(section.index),
                    project: () => {},
                  };
                }
                if (tab === "connection")
                  return connectionWrite(
                    pages.connection.current!,
                    edit,
                    request,
                  );
                if (op === "processor")
                  return processorWrite(pages.trackball.current!, edit);
                if (op === "inertia" || op === "persistInertia")
                  return keyboardWrites(snapshot, [edit], signal)[0];
                throw Error();
              });
        function ensureCurrent() {
          signal.throwIfAborted();
          if (currentTab.current !== tab)
            throw new ChatError(t("Settings changed. Try again."));
          if (tab === "connection") {
            if (
              !pages.connection.current ||
              pages.connection.current.busy ||
              JSON.stringify({
                connection: connectionState(pages.connection.current),
              }) !== JSON.stringify(state)
            )
              throw new ChatError(t("Settings changed. Try again."));
            return;
          }
          if (
            tab === "trackball" &&
            (!pages.trackball.current || pages.trackball.current.busy)
          )
            throw new ChatError(t("Settings changed. Try again."));
          const live = keyboard.current;
          if (
            writes.length &&
            tab !== "settings" &&
            (!snapshot ||
              !live ||
              live.busy ||
              live.editing ||
              live.selectedLayerIndex !== snapshot.selectedLayerIndex ||
              live.keymap.keymap !== snapshot.keymap.keymap ||
              JSON.stringify(
                tabState(
                  tab,
                  keyboardCatalog({
                    ...live,
                    input: pages.trackball.current?.input,
                  }),
                  settings,
                  pages,
                  dirtySections,
                ),
              ) !== JSON.stringify(state))
          )
            throw new ChatError(t("Settings changed. Try again."));
        }
        ensureCurrent();
        if (
          edits.some(([op]) => op === "saveSection" || op === "discardSection")
        ) {
          const fresh = await loadSettings();
          for (const [, index] of edits) {
            const scope = (rows: typeof fresh) =>
              JSON.stringify(
                rows.filter((row) => row.customSubsystemIndex === index),
              );
            if (scope(listed) !== scope(fresh))
              throw new ChatError(t("Settings changed. Try again."));
          }
          ensureCurrent();
        }
        if (writes.some((w) => w.confirm)) {
          const details = [
            ...changes.map((c) => c.setting.key + " → " + c.value),
            ...writes.map((w) => w.confirmationDetails ?? w.description),
          ];
          const warning = () => {
            switch (edits[0]?.[0]) {
              case "deleteTapdance":
                return t(
                  "Delete this tapdance permanently? Keys using it will stop producing tapdance actions. Discard cannot restore it.",
                );
              case "deleteLayer":
                return t("Are you sure you want to delete this layer?");
              case "discardKeymap":
                return t("Are you sure you want to discard all changes?");
              case "unpair":
                return t("Are you sure you want to unpair this device?");
              case "priority":
                return (
                  t("Change Output Priority?") +
                  " " +
                  t(
                    "Changing the output priority may disconnect DYA Studio from your keyboard.",
                  )
                );
              default:
                return t(
                  "Proceed? These actions may save immediately, discard changes or disconnect the keyboard.",
                );
            }
          };
          if (!window.confirm([warning(), ...details].join("\n")))
            throw new ChatError(t("Operation cancelled."));
          ensureCurrent();
        }
        turn.reply = message;
        if (changes.length) {
          const fresh = candidates(
            await loadSettings(),
            keyboard.current ?? undefined,
          );
          signal.throwIfAborted();
          for (const {
            id,
            operationIndex,
            setting,
            current,
            value,
            next,
            ...constraints
          } of changes) {
            const match = fresh.find(
              (item) =>
                item.setting.key === setting.key &&
                item.setting.source === setting.source &&
                item.setting.value?.arrayValue?.index ===
                  setting.value?.arrayValue?.index &&
                item.setting.customSubsystemIndex ===
                  setting.customSubsystemIndex,
            );
            if (
              !match ||
              match.current !== current ||
              match.kind !== constraints.kind ||
              match.setting.value?.arrayValue?.size !==
                setting.value?.arrayValue?.size ||
              match.min !== constraints.min ||
              match.max !== constraints.max ||
              JSON.stringify(match.options) !==
                JSON.stringify(constraints.options)
            )
              throw new ChatError(t("Settings changed. Try again."));
            signal.throwIfAborted();
            if (currentTab.current !== tab)
              throw new ChatError(t("Settings changed. Try again."));
            if (!(await writeSettingToMemory(match.setting, next)))
              throw new ChatError(t("RAM write failed"));
            notApplied.delete("changes[" + operationIndex + "]");
            conversation.settingApplied(
              settings[id],
              next.behaviorValue && snapshot
                ? label(snapshot, next.behaviorValue)
                : value,
            );
            turn.applied.push(
              `${names[setting.customSubsystemIndex] ?? setting.customSubsystemIndex} / ${setting.key}${setting.value?.arrayValue ? `[${setting.value.arrayValue.index}]` : ""} [${setting.source}]  ${current} → ${value}`,
            );
          }
        }
        ensureCurrent();
        for (const [i, write] of writes.entries()) {
          signal.throwIfAborted();
          if (currentTab.current !== tab)
            throw new ChatError(t("Settings changed. Try again."));
          if (!(await write.run()))
            throw new ChatError(
              t("Keyboard edit failed. Reload to check for partial changes."),
            );
          notApplied.delete("edits[" + i + "]");
          write.project(expected);
          if (
            "keyboard" in expected &&
            expected.keyboard &&
            ![
              "selectLayer",
              "physicalLayout",
              "deleteTapdance",
              "encoder",
              "discardKeymap",
              "saveKeymap",
            ].includes(String(edits[i][0]))
          )
            expected.keyboard.hasUnsavedChanges = true;
          turn.applied.push(write.description);
        }
        break;
      }
    } catch (e) {
      turn.error =
        e instanceof KeyTargetError
          ? t("Key not found or ambiguous. Specify the layer and key position.")
          : e instanceof ChatError
            ? e.message
            : t("Could not process the AI response");
    } finally {
      if (!signal.aborted) {
        if (conversation.messages.at(-1)?.role !== "user") {
          conversation.messages.push({
            role: "user",
            content: JSON.stringify({ tab: originTab, request }),
          });
        }
        conversation.assistant({
          message: historyReply ?? turn.reply,
          operations,
          notApplied: notApplied.size ? [...notApplied] : undefined,
          destination,
          applied: turn.applied,
          error: turn.error,
        });
        if (compactAfterTurn) conversation.compact();
        if (destination)
          turn.reply = ("→ " + destination + "\n" + turn.reply).trim();
        const completed: (Turn | "compaction")[] = [turn];
        if (compactAfterTurn) completed.push("compaction");
        updated = { ...updated, history: [...updated.history, ...completed] };
        setChat(updated);
        // Persist only a finished turn. Reloading never queues a write.
        saveChat(storageKey, updated);
        task.current = null;
        setPending((queue) => queue.slice(1));
      }
    }
  });
  useEffect(() => {
    if (
      available &&
      pending.length &&
      !task.current &&
      connection &&
      verification.ready
    )
      void send(pending[0]);
  }, [available, pending, connection, verification.ready]);
  if (!available) return null;
  return (
    <>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => changeWindowOpen(!open)}
        className="flex h-8 items-center gap-1.5 rounded-full border border-[var(--color-electric)] bg-[var(--color-surface-elevated)] px-4 text-xs font-semibold text-[var(--color-electric)] hover:shadow-glow-electric-sm"
      >
        <IconSparkles size={15} />
        AI
      </button>
      {open && (
        <div
          ref={floating.ref}
          style={
            {
              // Match the centered page card, leaving a 1rem gap beside it.
              "--card-width":
                activeTab === "keymap" || activeTab === "trackball"
                  ? "var(--container-6xl)"
                  : "var(--container-4xl)",
              ...floating.style,
              ...(position && size),
              maxWidth: position ? "calc(100vw - 12px)" : undefined,
              maxHeight: position ? "calc(100dvh - 12px)" : undefined,
            } as React.CSSProperties
          }
          role="dialog"
          aria-label={t("AI settings")}
          className="fixed bottom-0 right-0 sm:bottom-16 sm:right-[max(1.25rem,calc((100%_-_var(--card-width))_/_2_-_25rem))] z-[41] flex flex-col w-full h-[50dvh] max-h-dvh sm:w-96 sm:h-[min(29rem,calc(100dvh-7rem))] sm:max-h-[calc(100dvh-7rem)] rounded-t-2xl sm:rounded-b-2xl border border-[var(--color-border)] bg-[var(--color-surface)] shadow-2xl text-[var(--color-text)] text-sm overflow-hidden"
        >
          <header
            {...floating.handleProps}
            className="@container flex items-center gap-1 pl-4 pr-3 py-2 border-b border-[var(--color-border)] touch-none cursor-move select-none"
          >
            <IconSparkles
              size={18}
              className="hidden @min-[315px]:block text-[var(--color-electric)]"
            />
            <strong className="whitespace-nowrap text-xs">
              {t("AI settings")}
            </strong>
            {BUILD_LABEL && SETTINGS_AI_CODEX && (
              <span className="text-[10px] leading-4 text-[var(--color-text-muted)]">
                Codex
              </span>
            )}
            {BUILD_LABEL && (
              <div className="flex gap-1 text-[10px] leading-4 tabular-nums text-[var(--color-text-muted)]">
                {(["input", "output"] as const).map((key) => {
                  const label =
                    key === "input"
                      ? t("Input tokens")
                      : t("Session output tokens");
                  return (
                    <span
                      key={key}
                      title={
                        key === "input" && usage?.cached !== undefined
                          ? label +
                            " · " +
                            t("Cached input tokens") +
                            " " +
                            usage.cached.toLocaleString()
                          : label
                      }
                      className="whitespace-nowrap"
                    >
                      <span
                        aria-hidden="true"
                        className="text-[var(--color-electric)]"
                      >
                        {key === "input" ? "↑" : "↓"}
                      </span>
                      <span className="sr-only">{label}</span>{" "}
                      {usage
                        ? (usage.estimated ||
                          (key === "output" && usage.estimatedOutput)
                            ? "≈"
                            : "") + usage[key].toLocaleString()
                        : "—"}
                    </span>
                  );
                })}
              </div>
            )}
            <div className="ml-auto flex shrink-0 items-center gap-0.5">
              <ClearChat disabled={pending.length > 0} onClear={clearChat} />
              <button
                type="button"
                className="p-1 -mr-1"
                aria-label={t("Close")}
                onClick={() => changeWindowOpen(false)}
              >
                <IconX size={18} />
              </button>
            </div>
          </header>
          <div
            ref={log}
            role="log"
            className="flex-1 overflow-y-auto p-4 space-y-3 break-words whitespace-pre-wrap"
          >
            {!history.length && !pending.length && (
              <div className="flex min-h-full flex-col gap-4">
                <p>
                  {t(
                    "What would you like to change?\n“Swap A and S”\n“Type a backtick with Esc + 1”\n“Double the trackball speed”",
                  )}
                </p>
                <div className="mt-auto space-y-1 text-xs leading-relaxed">
                  <h3 className="font-semibold">{t("Information sent")}</h3>
                  <ul className="list-disc space-y-1 pl-4 text-[var(--color-text-muted)]">
                    <li>
                      {SETTINGS_AI_CODEX
                        ? t(
                            "Your input and keyboard settings are sent to a server for processing. Training use depends on your Codex account settings.",
                          )
                        : t(
                            "Your input and keyboard settings are sent to a server. AI providers do not use inputs or outputs for training.",
                          )}
                    </li>
                    {AI_SITE_KEY && (
                      <li>
                        {t(
                          "Anonymous statistics such as usage and error counts help improve DYA Studio.",
                        )}
                      </li>
                    )}
                  </ul>
                  {AI_SITE_KEY && (
                    <div className="space-y-1 pt-2">
                      <label className="flex cursor-pointer items-start gap-2">
                        <input
                          type="checkbox"
                          role="switch"
                          aria-describedby="ai-error-sharing-description"
                          className="peer sr-only"
                          checked={details}
                          onChange={(e) => {
                            const next = e.currentTarget.checked;
                            try {
                              localStorage.setItem(
                                reportKey,
                                next ? "ON" : "OFF",
                              );
                              setDetails(next);
                              setStorageError(false);
                            } catch {
                              setDetails(false);
                              setStorageError(true);
                            }
                          }}
                        />
                        <span
                          aria-hidden="true"
                          className="mt-0.5 h-4 w-8 shrink-0 rounded-full bg-[var(--color-text-muted)] p-0.5 after:block after:size-3 after:rounded-full after:bg-white peer-checked:bg-[var(--color-electric)] peer-checked:after:translate-x-4 peer-focus-visible:outline-2"
                        />
                        {t("Share error details")}
                      </label>
                      <p
                        id="ai-error-sharing-description"
                        className="text-[var(--color-text-muted)]"
                      >
                        {t(
                          "When enabled, if the AI fails to respond correctly, your last request and the AI response are used to improve DYA Studio.",
                        )}
                      </p>
                      {storageError && (
                        <p role="alert">
                          {t(
                            "Sharing is off for now. Could not save this preference.",
                          )}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}
            {history.map((entry, i) => {
              if (typeof entry === "string")
                return (
                  <div
                    key={i}
                    className="flex items-center gap-2 text-xs text-[var(--color-text-secondary)]"
                  >
                    <span
                      aria-hidden="true"
                      className="h-px flex-1 bg-[var(--color-border)]"
                    />
                    {entry === "compaction"
                      ? t("Conversation context compacted")
                      : t("Latest page data sent at AI request")}
                    <span
                      aria-hidden="true"
                      className="h-px flex-1 bg-[var(--color-border)]"
                    />
                  </div>
                );
              const { request, reply, applied, error } = entry;
              return (
                <div key={i} className="space-y-2">
                  <p className="ai-chat-request rounded-xl bg-[var(--color-surface-elevated)] p-2 ml-6">
                    {request}
                  </p>
                  <p>{reply}</p>
                  <p className="font-mono text-xs text-[var(--color-electric)]">
                    {applied.length
                      ? t("Applied") + "\n" + applied.join("\n")
                      : t("No changes applied")}
                  </p>
                  {error && <p className="text-red-500">{error}</p>}
                </div>
              );
            })}
            {pending.map((text, i) => (
              <div
                key={i}
                className="ai-chat-request rounded-xl bg-[var(--color-surface-elevated)] p-2 ml-6"
              >
                {text}
              </div>
            ))}
            {pending.length > 0 && (
              <div
                role="status"
                className="flex items-center gap-1 py-1 text-[var(--color-electric)]"
              >
                <span className="sr-only">{t("Waiting for AI response…")}</span>
                <IconSparkles size={16} className="mr-1" aria-hidden="true" />
                {[0, 1, 2].map((i) => (
                  <span
                    key={i}
                    className="size-1.5 rounded-full bg-current motion-safe:animate-pulse"
                    style={{ animationDelay: `${i * 180 - 1000}ms` }}
                  />
                ))}
              </div>
            )}
            {voice.listening && (
              <div
                role="status"
                className="ai-chat-request rounded-xl ml-6 border border-[var(--color-electric)] p-2"
              >
                <span className="flex items-center gap-1 text-xs text-[var(--color-electric)]">
                  <IconMicrophone size={14} className="animate-pulse" />
                  {t("Listening…")}
                </span>
                {voice.transcript}
              </div>
            )}
            {error && (
              <p className="text-red-500">
                {BUILD_LABEL
                  ? error
                  : t("Could not load keyboard settings. Please try again.")}
              </p>
            )}
          </div>
          <div
            ref={verification.container}
            className="shrink-0 self-center w-full max-w-[300px]"
          />
          {verification.checking && (
            <div className="text-center text-xs p-2" role="status">
              {verification.failed ? (
                <button
                  type="button"
                  className="underline"
                  onClick={verification.retry}
                >
                  {t("Verification failed. Retry")}
                </button>
              ) : (
                t("Verifying…")
              )}
            </div>
          )}
          <form
            className="ai-chat-composer p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] border-t border-[var(--color-border)]"
            onSubmit={(e) => {
              e.preventDefault();
              enqueue(input);
              setInput("");
            }}
          >
            {voice.error && (
              <p role="alert" className="mb-2 text-xs text-red-500">
                {voice.error}
              </p>
            )}
            <div className="flex items-center gap-2">
              <input
                ref={inputRef}
                className="min-w-0 flex-1 border rounded-lg border-[var(--color-border)] p-2"
                aria-label={t("AI settings")}
                disabled={!connection || verification.checking}
                placeholder={t("What would you like to change?")}
                maxLength={1000}
                value={input}
                onChange={(e) => {
                  if (voice.error) voice.cancel();
                  setInput(e.target.value);
                }}
              />
              {voice.supported && (
                <button
                  type="button"
                  className="p-2 rounded-full text-[var(--color-electric)] disabled:opacity-40 aria-pressed:bg-red-500/10 aria-pressed:text-red-500"
                  aria-pressed={voice.listening}
                  aria-label={
                    voice.listening ? t("Stop voice input") : t("Voice input")
                  }
                  title={
                    voice.listening ? t("Stop voice input") : t("Voice input")
                  }
                  disabled={!connection || verification.checking}
                  onClick={() =>
                    voice.listening ? voice.cancel() : voice.start(enqueue)
                  }
                >
                  {voice.listening ? (
                    <IconPlayerStop size={20} />
                  ) : (
                    <IconMicrophone size={20} />
                  )}
                </button>
              )}
              <button
                className="p-2 text-[var(--color-electric)] disabled:opacity-40"
                disabled={!input.trim() || !connection || verification.checking}
                aria-label={t("Send")}
              >
                <IconSend size={20} />
              </button>
            </div>
          </form>
          <button
            type="button"
            aria-label={t("Resize chat")}
            className="absolute top-0 left-0 rotate-180 w-5 h-5 touch-none cursor-nwse-resize text-[var(--color-text-muted)]"
            onPointerDown={(e) => {
              const rect = floating.ref.current?.getBoundingClientRect();
              if (!rect || e.button !== 0) return;
              resize.current = { x: e.clientX, y: e.clientY, rect };
              e.currentTarget.setPointerCapture(e.pointerId);
              e.preventDefault();
            }}
            onPointerMove={(e) => {
              const drag = resize.current;
              if (!drag) return;
              const { rect, x, y } = drag;
              resizeFromCorner(rect, e.clientX - x, e.clientY - y);
            }}
            onLostPointerCapture={() => {
              resize.current = null;
            }}
            onKeyDown={(e) => {
              const rect = floating.ref.current?.getBoundingClientRect();
              if (
                !rect ||
                !["ArrowLeft", "ArrowRight", "ArrowDown", "ArrowUp"].includes(
                  e.key,
                )
              )
                return;
              e.preventDefault();
              resizeFromCorner(
                rect,
                e.key === "ArrowLeft" ? -24 : e.key === "ArrowRight" ? 24 : 0,
                e.key === "ArrowUp" ? -24 : e.key === "ArrowDown" ? 24 : 0,
              );
            }}
          >
            <svg viewBox="0 0 20 20" stroke="currentColor">
              <path d="M5 15L15 5M10 15L15 10" />
            </svg>
          </button>
        </div>
      )}
    </>
  );
}
