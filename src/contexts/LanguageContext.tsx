import { languages } from "../i18n/languages";
import { usePathname } from "../hooks/useUrlTab";
import { sharedRelease, releaseCard } from "../lib/releaseShare";
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  type Language,
  type TranslationParams,
  translate,
} from "../i18n/translations";
import { LanguageContext } from "./language";

const STORAGE_KEY = "dya-studio-language";

function isLanguage(value: string | null): value is Language {
  return value === "en" || value === "ja" || value === "zh";
}

function detectBrowserLanguage(): Language {
  const candidates =
    navigator.languages && navigator.languages.length > 0
      ? navigator.languages
      : [navigator.language];

  for (const candidate of candidates) {
    const lower = candidate.toLowerCase();
    if (lower.startsWith("zh")) {
      return "zh";
    }
    if (lower.startsWith("ja")) {
      return "ja";
    }
  }

  return "en";
}

function getInitialLanguage(): Language {
  if (typeof window === "undefined") {
    return "en";
  }

  const stored = localStorage.getItem(STORAGE_KEY);
  if (isLanguage(stored)) {
    return stored;
  }

  return detectBrowserLanguage();
}

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [preferred, setLanguageState] = useState<Language>(getInitialLanguage);
  const shared = sharedRelease(usePathname());
  const language = shared?.language ?? preferred;

  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);

  const setLanguage = useCallback((newLanguage: Language) => {
    const current = sharedRelease(window.location.pathname);
    if (current) {
      window.history.replaceState(
        null,
        "",
        releaseCard(current.release, newLanguage).path,
      );
      window.dispatchEvent(new PopStateEvent("popstate"));
    }
    localStorage.setItem(STORAGE_KEY, newLanguage);
    setLanguageState(newLanguage);
  }, []);

  const toggleLanguage = useCallback(() => {
    const index = languages.indexOf(language);
    setLanguage(languages[(index + 1) % languages.length]);
  }, [language, setLanguage]);

  const t = useCallback(
    (key: string, params?: TranslationParams) =>
      translate(language, key, params),
    [language],
  );

  const value = useMemo(
    () => ({ language, setLanguage, toggleLanguage, t }),
    [language, setLanguage, toggleLanguage, t],
  );

  return (
    <LanguageContext.Provider value={value}>
      {children}
    </LanguageContext.Provider>
  );
}
