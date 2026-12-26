import { AiConversation, type AiUsage } from "./aiConversation";

export type Turn = {
  request: string;
  reply: string;
  applied: string[];
  error?: string;
};

export type AiChat = {
  session: string;
  conversation: AiConversation;
  history: (Turn | "compaction" | "refresh")[];
  usage?: AiUsage;
};

const prefix = "dya-studio:ai-chat:v1:";
const lifetime = 5 * 60 * 1000;

// A name alone could restore another keyboard's history. The serial stays
// local and is never part of the provider session ID or the chat transcript.
export function aiChatKey(serial?: Uint8Array, demo = false) {
  if (demo) return prefix + "demo";
  if (
    !serial?.some((byte) => byte !== 0) ||
    serial.every((byte) => byte === 255)
  )
    return;
  return (
    prefix +
    Array.from(serial, (byte) => byte.toString(16).padStart(2, "0")).join("")
  );
}

export function newChat(): AiChat {
  return {
    conversation: new AiConversation(),
    session: crypto.randomUUID(),
    history: [],
  };
}

export function clearSavedChat(key?: string) {
  if (!key) return;
  try {
    window.sessionStorage.removeItem(key);
  } catch {
    /* Storage may be disabled. */
  }
}

function read(key: string) {
  const raw = window.sessionStorage.getItem(key);
  if (!raw) return;
  const entry = JSON.parse(raw);
  const remaining = entry.expiresAt - Date.now();
  if (
    !Number.isSafeInteger(entry.expiresAt) ||
    remaining <= 0 ||
    remaining > lifetime
  )
    return;
  return { entry, remaining };
}

// Also expire other keyboards while disconnected. Browsers can suspend timers,
// so every restore checks the deadline independently, without extending it.
let timer: number | undefined;
export function expireSavedChats() {
  window.clearTimeout(timer);
  timer = undefined;
  try {
    const storage = window.sessionStorage;
    let next = Infinity;
    for (let i = storage.length - 1; i >= 0; i--) {
      const key = storage.key(i);
      if (!key?.startsWith(prefix)) continue;
      try {
        const record = read(key);
        if (record) {
          next = Math.min(next, record.remaining);
          continue;
        }
      } catch {
        /* Ignore malformed records. */
      }
      clearSavedChat(key);
    }
    if (Number.isFinite(next))
      timer = window.setTimeout(expireSavedChats, next);
  } catch {
    /* Storage may be disabled. */
  }
}

export function saveChat(key: string | undefined, chat: AiChat) {
  if (!key || chat.conversation.messages.length % 2) return;
  try {
    const data = {
      expiresAt: Date.now() + lifetime,
      session: chat.session,
      history: chat.history,
      usage: chat.usage,
      conversation: chat.conversation.checkpoint(),
    };
    window.sessionStorage.setItem(key, JSON.stringify(data));
    if (timer === undefined)
      timer = window.setTimeout(expireSavedChats, lifetime);
  } catch {
    // Never leave an older checkpoint after a quota failure.
    clearSavedChat(key);
  }
}

export function restoreChat(key?: string): AiChat | undefined {
  if (!key) return;
  try {
    const record = read(key);
    if (!record) return;
    const { session, usage, history, conversation } = record.entry;
    if (
      typeof session !== "string" ||
      !/^[a-z0-9-]{16,64}$/i.test(session) ||
      !Array.isArray(history) ||
      !history.every(
        (row) =>
          row === "compaction" ||
          row === "refresh" ||
          (typeof row?.request === "string" &&
            typeof row.reply === "string" &&
            (row.error === undefined || typeof row.error === "string") &&
            Array.isArray(row.applied) &&
            row.applied.every((value: unknown) => typeof value === "string")),
      ) ||
      (usage !== undefined &&
        ![usage.input, usage.output, usage.context, usage.cached ?? 0].every(
          (n) => Number.isSafeInteger(n) && n >= 0,
        ))
    )
      return;
    return {
      session,
      history,
      usage,
      conversation: AiConversation.resume(conversation),
    };
  } catch {
    return;
  }
}
