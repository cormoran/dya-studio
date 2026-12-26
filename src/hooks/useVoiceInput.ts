import { useEffect, useRef, useState } from "react";
import { useLanguage } from "./useLanguage";

interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onstart: () => void;
  onresult: (event: { results: SpeechRecognitionResultList }) => void;
  onerror: (event: { error: string }) => void;
  onend: () => void;
  start(): void;
  stop(): void;
  abort(): void;
}

type RecognitionConstructor = new () => Recognition;
const idleMs = 2000;
const silenceMs = 30000;
const endGraceMs = 3000;

export function useVoiceInput(enabled: boolean, connection: unknown) {
  const { language, t } = useLanguage();
  const browser = window as Window & {
    SpeechRecognition?: RecognitionConstructor;
    webkitSpeechRecognition?: RecognitionConstructor;
  };
  const RecognitionApi =
    browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
  const active = useRef<(() => void) | null>(null);
  const [listening, setListening] = useState(false);
  const [transcript, setTranscript] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    function stopIfHidden() {
      if (document.hidden) active.current?.();
    }
    document.addEventListener("visibilitychange", stopIfHidden);
    return () => {
      document.removeEventListener("visibilitychange", stopIfHidden);
      active.current?.();
    };
  }, [enabled, connection, language]);

  function cancel() {
    active.current?.();
    setError("");
  }

  function start(submit: (text: string) => void) {
    if (!RecognitionApi || !enabled || document.hidden || active.current)
      return;
    const Api = RecognitionApi;
    setError("");
    const failed = t("Voice input failed. Try again or type your request.");
    let current: Recognition | undefined;
    let timer: number | undefined;
    let watchdog: number | undefined;
    let restart: number | undefined;
    let pending = "";
    let completed = "";
    let waitingForFinal = false;

    function finish() {
      active.current = null;
      window.clearTimeout(timer);
      window.clearTimeout(restart);
      window.clearTimeout(watchdog);
      setListening(false);
      setTranscript("");
      current?.abort();
    }
    function flush() {
      if (active.current !== finish || !pending) return;
      const text = pending;
      pending = completed = "";
      waitingForFinal = false;
      setTranscript("");
      submit(text);
    }
    function listen() {
      if (active.current !== finish) return;
      try {
        const recognition = new Api();
        current = recognition;
        // Results accumulate within a browser session. Skip committed segments
        // without stopping the microphone while an AI response is in flight.
        let consumed = 0;
        let final = true;
        recognition.lang = { ja: "ja-JP", en: "en-US", zh: "zh-CN" }[language];
        recognition.continuous = true;
        recognition.interimResults = true;
        const live = () => active.current === finish && current === recognition;
        // Some engines stop delivering events without ending the session.
        // Invalidate it before aborting so late results cannot edit the keyboard.
        let stopping = false;
        function watch() {
          if (!live()) return;
          window.clearTimeout(watchdog);
          watchdog = window.setTimeout(
            () => {
              if (!live()) return;
              endSession();
              recognition.abort();
            },
            stopping ? endGraceMs : silenceMs,
          );
        }
        recognition.onstart = watch;
        recognition.onresult = ({ results }) => {
          if (!live()) return;
          window.clearTimeout(timer);
          if (!stopping) watch();
          const segments = Array.from(results).slice(consumed);
          final = segments.every((r) => r.isFinal);
          pending = [
            completed,
            segments
              .map((r) => r[0].transcript)
              .join("")
              .trim(),
          ]
            .filter(Boolean)
            .join(" ");
          if (pending.length > 1000) {
            finish();
            setError(t("Voice input is too long. Try a shorter request."));
            return;
          }
          setTranscript(pending);
          if (!pending) return;
          const send = () => {
            consumed = results.length;
            flush();
          };
          if (waitingForFinal && final) send();
          else
            timer = window.setTimeout(() => {
              if (final) send();
              else if (live() && !stopping) {
                stopping = true;
                watch();
                waitingForFinal = true;
                recognition.stop();
              }
            }, idleMs);
        };
        recognition.onerror = ({ error }) => {
          if (!live()) return;
          if (error === "no-speech") {
            if (!stopping) {
              stopping = true;
              watch();
            }
            return;
          }
          finish();
          setError(
            error === "not-allowed" || error === "service-not-allowed"
              ? t("Microphone access denied. Check browser permissions.")
              : failed,
          );
        };
        function endSession() {
          if (!live()) return;
          window.clearTimeout(watchdog);
          current = undefined;
          if (!final || waitingForFinal) {
            // Never send an unconfirmed hypothesis.
            window.clearTimeout(timer);
            pending = completed = "";
            setTranscript("");
            waitingForFinal = false;
          } else completed = pending;
          restart = window.setTimeout(listen, 300);
        }
        recognition.onend = endSession;
        // The first start may still be waiting for microphone permission.
        // Automatic restarts can stall even before the start event.
        if (restart !== undefined) watch();
        recognition.start();
      } catch {
        finish();
        setError(failed);
      }
    }
    active.current = finish;
    setListening(true);
    listen();
  }

  return {
    supported: !!RecognitionApi,
    listening,
    error,
    transcript,
    start,
    cancel,
  };
}
