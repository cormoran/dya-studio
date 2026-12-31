import { ConnectionErrorDetails } from "./ConnectionErrorDetails";
import { motion } from "framer-motion";
import { IconBluetooth, IconUsb, IconDeviceDesktop } from "@tabler/icons-react";
import { useState, useCallback } from "react";
import type { MouseEvent } from "react";
import { usbSupport } from "../lib/transport/usb";
import type {
  ConnectionContextValue,
  ConnectionMethod,
} from "../contexts/DeviceConnectionContext";
import { ConnectionNoticeDialog } from "./ConnectionNoticeDialog";
import { hasAcceptedNotice } from "../lib/connectionNoticeStorage";
import { LanguageToggle } from "./LanguageToggle";
import { ThemeSelect } from "./ThemeSelect";
import { useLanguage } from "../hooks/useLanguage";
import { getCurrentVersion } from "../i18n/releaseNotes";
import { EditorTooltip } from "./EditorTooltip";
import { connectionErrorMessage } from "../lib/connectionError";
import { useTheme } from "../hooks/useTheme";
import githubMarkBlack from "../assets/github/GitHub_Invertocat_Black.svg";
import githubMarkWhite from "../assets/github/GitHub_Invertocat_White.svg";
import maintainerAvatar from "../assets/maintainer/cormoran707.jpg";

interface SplashScreenProps {
  onConnect: ConnectionContextValue["onConnect"];
  isConnecting: boolean;
  error: string | null;
  /** Navigate to the standalone release notes page. */
  onShowReleaseNotes: () => void;
  /** Navigate to the connection-free keyboard developer guide. */
  onShowDeveloperGuide: () => void;
}

/** Preserve native link actions while keeping ordinary clicks in the SPA. */
function navigateLink(
  event: MouseEvent<HTMLAnchorElement>,
  navigate: () => void,
) {
  if (
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  )
    return;
  event.preventDefault();
  navigate();
}

function LoadingDots() {
  return (
    <div className="flex gap-1.5">
      {[0, 1, 2].map((i) => (
        <motion.div
          key={i}
          className="w-1.5 h-1.5 rounded-full bg-[var(--color-electric)]"
          animate={{
            opacity: [0.3, 1, 0.3],
            scale: [0.8, 1, 0.8],
          }}
          transition={{
            duration: 1,
            repeat: Infinity,
            delay: i * 0.2,
          }}
        />
      ))}
    </div>
  );
}

// Slash line component for disabled state
function DisabledSlash({ color }: { color: string }) {
  return (
    <div className="absolute inset-0 flex items-center justify-center">
      <div className={`w-[70px] h-[2px] ${color} rotate-45 rounded-full`} />
    </div>
  );
}

export function SplashScreen({
  onConnect,
  isConnecting,
  error,
  onShowReleaseNotes,
  onShowDeveloperGuide,
}: SplashScreenProps) {
  const { t } = useLanguage();
  const { theme } = useTheme();
  const version = getCurrentVersion();
  const [usbAttempt, setUsbAttempt] = useState<
    "WebUSB" | "Web Serial" | null | undefined
  >(undefined);
  const { transport, serial } = usbSupport();
  const startConnection = useCallback(
    (method: ConnectionMethod, override?: "Web Serial") => {
      setUsbAttempt(method === "serial" ? (override ?? transport) : undefined);
      if (override) onConnect(method, override);
      else onConnect(method);
    },
    [onConnect, transport],
  );
  // Dialog state
  const [showNotice, setShowNotice] = useState(false);
  const [pendingMethod, setPendingMethod] = useState<ConnectionMethod | null>(
    null,
  );

  const handleConnectClick = useCallback(
    (method: ConnectionMethod) => {
      // Demo mode doesn't need the notice
      if (method === "demo") {
        startConnection(method);
        return;
      }

      // Check if user has already accepted the notice
      if (hasAcceptedNotice(method)) {
        startConnection(method);
        return;
      }

      // Show notice dialog
      setPendingMethod(method);
      setShowNotice(true);
    },
    [startConnection],
  );

  const handleAgree = useCallback(() => {
    setShowNotice(false);
    if (pendingMethod) {
      startConnection(pendingMethod);
      setPendingMethod(null);
    }
  }, [pendingMethod, startConnection]);

  const handleCancel = useCallback(() => {
    setShowNotice(false);
    setPendingMethod(null);
  }, []);

  return (
    <motion.div
      className={`fixed inset-0 z-50 flex flex-col items-center ${error ? "justify-center-safe overflow-x-hidden overflow-y-auto pt-20 pb-5" : "justify-center"} bg-[var(--color-bg)]`}
      initial={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.5, ease: "easeInOut" }}
    >
      {/* Background gradient */}
      <div className="absolute inset-0 bg-gradient-cyber opacity-30" />
      <div className="absolute right-6 top-6 z-20 flex items-center gap-1.5">
        <LanguageToggle />
        <ThemeSelect />
      </div>

      {/* Animated rings */}
      <motion.div
        className="splash-ring-inner absolute w-[400px] h-[400px] rounded-full border border-[var(--color-electric)]/20"
        initial={{ scale: 0.8, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ duration: 0.8, ease: "easeOut" }}
      />
      <motion.div
        className="splash-ring-middle absolute w-[500px] h-[500px] rounded-full border border-[var(--color-electric)]/10"
        initial={{ scale: 0.8, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ duration: 1, ease: "easeOut", delay: 0.1 }}
      />
      <motion.div
        className="splash-ring-outer absolute w-[600px] h-[600px] rounded-full border border-[var(--color-electric)]/5"
        initial={{ scale: 0.8, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ duration: 1.2, ease: "easeOut", delay: 0.2 }}
      />

      {/* Content container */}
      <motion.div
        className="relative z-10 flex flex-col items-center gap-8"
        initial={{ opacity: 0, y: 80 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.8, ease: "easeOut", delay: 0.2 }}
      >
        {/* Brand name */}
        <motion.div
          className="flex flex-col items-center gap-2 mt-8"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 1, delay: 0.5 }}
        >
          <h1 className="text-4xl font-light tracking-[0.3em] text-[var(--color-text)]">
            DYA
          </h1>
          <p className="text-sm font-light tracking-[0.2em] text-[var(--color-text-muted)] uppercase">
            Studio
          </p>
        </motion.div>

        {/* Connection section */}
        <motion.div
          className="flex flex-col items-center gap-4"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: 0.8, duration: 2 }}
        >
          {/* Connect label */}
          <p className="text-sm font-light tracking-wider text-[var(--color-text-secondary)] text-center uppercase">
            {t("Connect")}
          </p>

          {/* Connection buttons */}
          <div className="flex flex-col items-center gap-4">
            {/* Device connection buttons */}
            <div className="flex gap-6">
              <div className="flex flex-col items-center gap-2">
                <button
                  onClick={() => handleConnectClick("serial")}
                  disabled={isConnecting}
                  className="relative w-16 h-16 rounded-full flex items-center justify-center border-2 transition-all disabled:opacity-30 disabled:cursor-not-allowed border-[var(--color-electric)] bg-[var(--color-electric)]/10 hover:bg-[var(--color-electric)]/20 hover:border-[var(--color-electric)] hover:shadow-[0_0_20px_rgba(0,212,255,0.3)]"
                  aria-label={t("Connect via USB")}
                  title={t("Connect via USB")}
                >
                  <IconUsb
                    size={28}
                    className="text-[var(--color-electric)] relative z-10"
                    strokeWidth={1.5}
                  />
                  {isConnecting && (
                    <DisabledSlash color="bg-[var(--color-electric)]" />
                  )}
                </button>
                <span className="text-xs text-[var(--color-text-secondary)]">
                  USB
                </span>
              </div>
              <div className="flex flex-col items-center gap-2">
                <button
                  onClick={() => handleConnectClick("ble")}
                  disabled={isConnecting}
                  className="relative w-16 h-16 rounded-full flex items-center justify-center border-2 transition-all disabled:opacity-30 disabled:cursor-not-allowed border-[var(--color-neon)] bg-[var(--color-neon)]/10 hover:bg-[var(--color-neon)]/20 hover:border-[var(--color-neon)] hover:shadow-[0_0_20px_rgba(0,255,204,0.3)]"
                  aria-label={t("Connect via Bluetooth")}
                  title={t("Connect via Bluetooth")}
                >
                  <IconBluetooth
                    size={28}
                    className="text-[var(--color-neon)] relative z-10"
                    strokeWidth={1.5}
                  />
                  {isConnecting && (
                    <DisabledSlash color="bg-[var(--color-neon)]" />
                  )}
                </button>
                <span className="text-xs text-[var(--color-text-secondary)]">
                  BLE
                </span>
              </div>
              <div className="flex flex-col items-center gap-2">
                <button
                  onClick={() => handleConnectClick("demo")}
                  disabled={isConnecting}
                  className="splash-demo-button relative w-16 h-16 rounded-full flex items-center justify-center border-2 transition-all disabled:opacity-30 disabled:cursor-not-allowed border-[var(--color-cyber)] bg-[var(--color-cyber)]/10 hover:bg-[var(--color-cyber)]/20 hover:border-[var(--color-cyber)] hover:shadow-[0_0_20px_rgba(139,92,246,0.3)]"
                  aria-label={t("Try Demo Mode")}
                  title={t("Try Demo Mode (no device required)")}
                >
                  <IconDeviceDesktop
                    size={28}
                    className="text-[var(--color-cyber)] relative z-10"
                    strokeWidth={1.5}
                  />
                  {isConnecting && (
                    <DisabledSlash color="bg-[var(--color-cyber)]" />
                  )}
                </button>
                <span className="text-xs text-[var(--color-text-secondary)]">
                  Demo
                </span>
              </div>
            </div>
          </div>

          {/* Release and preview links */}
          <motion.div
            className="flex flex-col items-center gap-2 mt-2 text-xs text-[var(--color-text-muted)]"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: 1.2 }}
          >
            <a
              href="/release-notes"
              onClick={(event) => navigateLink(event, onShowReleaseNotes)}
              className="hover:text-[var(--color-electric)] transition-colors underline"
            >
              {version
                ? t("Release notes ({{version}})", { version })
                : t("Release notes")}
            </a>
            <a
              href="https://dya-studio-dev.cormoran707.workers.dev"
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-[var(--color-electric)] transition-colors underline"
            >
              {t("Try the Beta version")}
            </a>
          </motion.div>
        </motion.div>
      </motion.div>
      {/* Loading indicator */}
      {isConnecting && (
        <motion.div
          className="flex gap-1 mt-4"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
        >
          <LoadingDots />
        </motion.div>
      )}

      {/* Error message */}
      {error && (
        <motion.div
          role="alert"
          className="relative z-10 mt-4 mx-4 w-[calc(100%-2rem)] max-w-lg shrink-0 px-4 py-2 rounded-lg bg-red-500/10 border border-red-500/30"
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
        >
          <p className="text-sm whitespace-pre-line text-red-500">
            {t(connectionErrorMessage(error))}
          </p>
          {usbAttempt === "WebUSB" &&
            error.startsWith("WebUSB claimInterface(") &&
            serial && (
              <button
                type="button"
                className="mt-2 rounded border px-3 py-2 text-sm text-[var(--color-text)]"
                disabled={isConnecting}
                onClick={() => startConnection("serial", "Web Serial")}
              >
                {t("Retry with Web Serial")}
              </button>
            )}
          <ConnectionErrorDetails key={error} error={error} usb={usbAttempt} />
        </motion.div>
      )}

      {/* Standalone documentation links */}
      <motion.div
        className={`${error ? "relative mt-6" : "absolute bottom-20"} flex items-center gap-4 text-xs font-light tracking-wider text-[var(--color-text-muted)]`}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ delay: 1.1 }}
      >
        <a
          href="/developer-guide"
          onClick={(event) => navigateLink(event, onShowDeveloperGuide)}
          className="hover:text-[var(--color-electric)] transition-colors underline"
        >
          {t("Keyboard developer guide")}
        </a>
      </motion.div>

      {/* Tagline */}
      <motion.div
        className={`${error ? "relative mt-4" : "absolute bottom-5"} flex items-center gap-3 px-4 text-xs font-light tracking-wider text-[var(--color-text-muted)]`}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ delay: 1 }}
      >
        <EditorTooltip content="https://github.com/cormoran/dya-studio">
          <a
            href="https://github.com/cormoran/dya-studio"
            target="_blank"
            rel="noopener noreferrer"
            aria-label={t("DYA Studio on GitHub")}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full hover:opacity-80 transition-opacity"
          >
            <img
              src={theme === "dark" ? githubMarkWhite : githubMarkBlack}
              width={24}
              height={24}
              className="object-contain"
              alt=""
              aria-hidden="true"
            />
          </a>
        </EditorTooltip>
        <p>
          {t("DYA Studio is maintained by")}
          <a
            href="https://x.com/cormoran707"
            target="_blank"
            rel="noopener noreferrer"
            className="underline mx-1"
          >
            @cormoran707
          </a>
          <br />
          {t("Special thanks to")}
          <a
            href="https://zmk.dev"
            target="_blank"
            rel="noopener noreferrer"
            className="underline mx-1"
          >
            {t("ZMK community")}
          </a>
          .
        </p>
        <EditorTooltip content="https://x.com/cormoran707">
          <a
            href="https://x.com/cormoran707"
            target="_blank"
            rel="noopener noreferrer"
            aria-label="@cormoran707 on X"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full hover:opacity-80 transition-opacity focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-electric)]"
          >
            <img
              src={maintainerAvatar}
              width={24}
              height={24}
              className="rounded-full object-cover"
              alt=""
              aria-hidden="true"
            />
          </a>
        </EditorTooltip>
      </motion.div>

      {/* Connection Notice Dialog */}
      <ConnectionNoticeDialog
        open={showNotice}
        method={pendingMethod}
        onAgree={handleAgree}
        onCancel={handleCancel}
      />
    </motion.div>
  );
}
