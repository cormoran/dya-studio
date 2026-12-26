import type { ProcessorTarget } from "./contexts/ModulePreviewContext";
import { sharedRelease } from "./lib/releaseShare";
import { aiChatKey, expireSavedChats } from "./lib/aiChatSession";
import { ZMKAppContext } from "@cormoran/zmk-studio-react-hook";
import type { AiConnection, AiTrackball } from "./lib/aiDevice";
import type { AiKeyboard } from "./lib/aiKeyboard";
import { SettingsAi } from "./components/SettingsAi";
import { IS_LOCAL_DEVELOPMENT, AI_SITE_KEY } from "./lib/viteEnv";
import { useAbyssSessionRenewal } from "./hooks/useAbyssSessionRenewal";
import { useRef, useContext, useCallback, useEffect, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  IconHome,
  IconKeyboard,
  IconPlugConnected,
  IconPointer,
  IconPuzzle,
  IconSettings,
  IconStethoscope,
} from "@tabler/icons-react";

import { SplashScreen } from "./components/SplashScreen";
import { ReleaseNotesPage, RELEASE_NOTES_PATH } from "./pages/ReleaseNotesPage";
import { ReconnectingOverlay } from "./components/ReconnectingOverlay";
import { DeviceConnectionProvider } from "./components/DeviceConnection";
import { ConnectionContext } from "./contexts/DeviceConnectionContext";
import { ThemeProvider } from "./contexts/ThemeContext";
import { LanguageProvider } from "./contexts/LanguageContext";
import { KeyboardLayoutProvider } from "./contexts/KeyboardLayoutProvider";
import { StudioUnlockProvider } from "./contexts/StudioUnlockContext";
import { TabNavigation } from "./components/TabNavigation";
import type { TabItem } from "./components/TabNavigation";
import { AppLayout } from "./layouts/AppLayout";
import { HomePage } from "./pages/HomePage";
import { ConnectionPage } from "./pages/ConnectionPage";
import { KeymapPage } from "./pages/KeymapPage";
import { TrackballPage } from "./pages/TrackballPage";
import { SettingsPage } from "./pages/SettingsPage";
import { CustomSubsystemsPage } from "./pages/CustomSubsystemsPage";
import { TroubleshootingPage } from "./pages/TroubleshootingPage";
import { AbyssCallbackPage } from "./pages/AbyssCallbackPage";
import { OAUTH_CALLBACK_PATH } from "./lib/abyss/abyssOAuth";
import { useLanguage } from "./hooks/useLanguage";
import { usePageMetadata } from "./hooks/usePageMetadata";
import { useUrlTab, usePathname, pathnameFromTabId } from "./hooks/useUrlTab";
import { useDevtool } from "./hooks/useDevtool";
import { DevtoolWindow } from "./components/DevtoolWindow";
import { trackPageView } from "./lib/analytics";
import { DeveloperGuidePage } from "./components/developerGuide";
import {
  DEVELOPER_GUIDE_PATH,
  getDeveloperGuidePageDefinition,
  isDeveloperGuidePath,
} from "./content/developerGuide";

function getTabs(
  t: (key: string) => string,
  keymapPage: React.ReactNode,
  trackballPage: React.ReactNode,
  connectionPage: React.ReactNode,
): TabItem[] {
  return [
    {
      id: "home",
      label: t("Home"),
      icon: <IconHome size={18} />,
      content: <HomePage />,
    },
    {
      id: "keymap",
      label: t("Keymap"),
      icon: <IconKeyboard size={18} />,
      content: keymapPage,
    },
    {
      id: "trackball",
      label: t("Trackball"),
      icon: <IconPointer size={18} />,
      content: trackballPage,
    },
    {
      id: "connection",
      label: t("Connection"),
      icon: <IconPlugConnected size={18} />,
      content: connectionPage,
    },
    {
      id: "settings",
      label: t("Settings"),
      icon: <IconSettings size={18} />,
      content: <SettingsPage />,
    },
    {
      id: "troubleshooting",
      label: t("Troubleshooting"),
      icon: <IconStethoscope size={18} />,
      content: <TroubleshootingPage />,
    },
    {
      id: "subsystems",
      label: t("Subsystems"),
      icon: <IconPuzzle size={18} />,
      content: <CustomSubsystemsPage />,
    },
  ];
}

function App() {
  useEffect(expireSavedChats, []);
  return (
    <ThemeProvider>
      <LanguageProvider>
        <AppRouter />
      </LanguageProvider>
    </ThemeProvider>
  );
}

/**
 * Select connection-free documentation before mounting any keyboard provider.
 * This keeps guide URLs usable on a browser without Web Serial, Web Bluetooth,
 * or a connected keyboard.
 */
function AppRouter() {
  useAbyssSessionRenewal();
  const { language } = useLanguage();
  const pathname = usePathname();

  usePageMetadata(pathname, language);

  if (isDeveloperGuidePath(pathname)) {
    return (
      <DeveloperGuidePage
        page={
          getDeveloperGuidePageDefinition(pathname, language) ??
          getDeveloperGuidePageDefinition(DEVELOPER_GUIDE_PATH, language)!
        }
      />
    );
  }

  return (
    <KeyboardLayoutProvider>
      <DeviceConnectionProvider>
        <StudioUnlockProvider>
          <AppContent />
        </StudioUnlockProvider>
      </DeviceConnectionProvider>
    </KeyboardLayoutProvider>
  );
}

function AppContent() {
  const connection = useContext(ConnectionContext);
  const { t } = useLanguage();
  const [urlTab, navigateToTab] = useUrlTab();
  const aiRef = useRef<AiKeyboard | null>(null);
  const serial = useContext(ZMKAppContext)?.state.deviceInfo?.serialNumber;
  const chatKey = aiChatKey(serial, connection.connectionMethod === "demo");

  const [prepareAi, setPrepareAi] = useState(false);
  if (!connection.isConnected && prepareAi) setPrepareAi(false);
  const trackball = useRef<AiTrackball | null>(null);
  const aiConnection = useRef<AiConnection | null>(null);
  const [processorTarget, setProcessorTarget] = useState<ProcessorTarget>();
  if (processorTarget && (!connection.isConnected || urlTab !== "trackball"))
    setProcessorTarget(undefined);
  const tabs = getTabs(
    t,
    <KeymapPage
      openProcessor={(target) => {
        setProcessorTarget(target);
        trackPageView(t("Trackball"), pathnameFromTabId("trackball"));
        navigateToTab("trackball");
      }}
      aiRef={aiRef}
      prepareAi={prepareAi}
    />,
    <TrackballPage processorTarget={processorTarget} aiRef={trackball} />,
    <ConnectionPage aiRef={aiConnection} />,
  );
  const { isAvailable: isDevtoolAvailable } = useDevtool();
  const [devtoolOpen, setDevtoolOpen] = useState(false);
  const resolvedTab = urlTab === "macro-combo" ? "keymap" : urlTab;
  const activeTab = tabs.some((tab) => tab.id === resolvedTab)
    ? resolvedTab
    : "home";

  // The release notes page is a standalone, connection-independent route so it
  // stays reachable from the splash screen and via GitHub Release deep links.
  const pathname = usePathname();
  const navigatePath = useCallback((path: string) => {
    if (window.location.pathname !== path) {
      window.history.pushState(null, "", path);
    }
    // Notify both this route state and useUrlTab's own popstate listener.
    window.dispatchEvent(new PopStateEvent("popstate"));
  }, []);
  // Same as navigatePath but without a history entry, so Back never returns to
  // a URL carrying a spent OAuth authorization code.
  const replacePath = useCallback((path: string) => {
    window.history.replaceState(null, "", path);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }, []);
  const shared = sharedRelease(pathname);
  const onReleaseNotes = pathname === RELEASE_NOTES_PATH || !!shared;
  const onOauthCallback = pathname === OAUTH_CALLBACK_PATH;

  useEffect(() => {
    if (onReleaseNotes || onOauthCallback) return;

    // useUrlTab already maps this legacy entry to Keymap, so comparing tab
    // IDs cannot detect it. Replace the URL even before a keyboard connects,
    // retaining its query/hash and the current history position.
    if (/^\/+import-export(?:\/|$)/.test(pathname)) {
      replacePath(`/keymap${window.location.search}${window.location.hash}`);
      return;
    }

    // Canonicalize unknown paths (e.g. a stale/typo'd link) to the home tab,
    // but leave the standalone routes alone. The OAuth callback especially:
    // rewriting it to "/" would discard the ?code=&state= query string before
    // AbyssCallbackPage ever gets to read it.
    if (urlTab !== activeTab && window.location.pathname !== "/") {
      window.history.replaceState(
        null,
        "",
        urlTab === "macro-combo" ? "/keymap" : "/",
      );
      window.dispatchEvent(new PopStateEvent("popstate"));
    }
  }, [
    pathname,
    urlTab,
    activeTab,
    onReleaseNotes,
    onOauthCallback,
    replacePath,
  ]);

  const setActiveTabWithTracking = useCallback(
    (tabId: string) => {
      // Google Analytics pageview tracking. The keyboard_connected /
      // keyboard_connect_failed events live in DeviceConnection, where the
      // connection method is known.
      trackPageView(
        tabs.find((tab) => tab.id === tabId)?.label || "Unknown",
        pathnameFromTabId(tabId),
      );
      navigateToTab(tabId);
    },
    [navigateToTab, tabs],
  );

  // Both standalone routes return before the connection gate: the user lands on
  // the OAuth callback with no keyboard connected whenever the popup was
  // blocked and the whole page navigated to Abyss.
  if (onOauthCallback) {
    return <AbyssCallbackPage onDone={replacePath} />;
  }

  if (onReleaseNotes) {
    return (
      <ReleaseNotesPage
        key={shared?.release.version ?? RELEASE_NOTES_PATH}
        selected={shared?.release}
        onBack={() => navigatePath(shared ? RELEASE_NOTES_PATH : "/")}
      />
    );
  }

  return (
    <>
      <AnimatePresence>
        {connection.isReconnecting ? (
          <ReconnectingOverlay
            key="reconnecting"
            onCancel={connection.onCancelReconnect}
          />
        ) : (
          !connection.isConnected && (
            <motion.div
              key="splash"
              initial={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.3 }}
            >
              <SplashScreen
                onConnect={connection.onConnect}
                isConnecting={connection.isLoading}
                error={connection.error}
                onShowReleaseNotes={() => navigatePath(RELEASE_NOTES_PATH)}
                onShowDeveloperGuide={() => navigatePath(DEVELOPER_GUIDE_PATH)}
              />
            </motion.div>
          )
        )}
      </AnimatePresence>

      {connection.isConnected && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.3 }}
          className="app-connected-shell"
        >
          <AppLayout
            isHome={activeTab === "home"}
            isConnected={connection.isConnected}
            deviceName={connection.deviceName}
            connectionMethod={connection.connectionMethod}
            onConnect={connection.onConnect}
            onDisconnect={connection.onDisconnect}
            isConnecting={connection.isLoading}
          >
            <TabNavigation
              tabs={tabs}
              preloadTab={prepareAi ? "keymap" : undefined}
              activeTab={activeTab}
              onTabChange={setActiveTabWithTracking}
            />
          </AppLayout>
        </motion.div>
      )}

      <div className="fixed bottom-5 right-5 z-40 flex items-center gap-2">
        {(IS_LOCAL_DEVELOPMENT || AI_SITE_KEY) && connection.isConnected && (
          <SettingsAi
            key={chatKey}
            storageKey={chatKey}
            activeTab={activeTab}
            navigate={setActiveTabWithTracking}
            keyboard={aiRef}
            pages={{ trackball, connection: aiConnection }}
            onOpen={() => setPrepareAi(true)}
          />
        )}

        {connection.isConnected && isDevtoolAvailable && (
          <button
            className="h-8 px-3 rounded-full border border-[var(--color-border)] bg-[var(--color-surface-elevated)] text-[var(--color-text-muted)] hover:text-[var(--color-electric)] hover:border-[var(--color-electric)] hover:shadow-glow-electric-sm transition-all duration-200 flex items-center justify-center text-[10px] font-sans font-medium tracking-wide"
            onClick={() => setDevtoolOpen((v) => !v)}
            title={t("Debug Tool")}
            aria-label={t("Debug Tool")}
          >
            {t("Debug Tool")}
          </button>
        )}
      </div>
      {connection.isConnected && isDevtoolAvailable && devtoolOpen && (
        <DevtoolWindow onClose={() => setDevtoolOpen(false)} />
      )}
    </>
  );
}

export default App;
