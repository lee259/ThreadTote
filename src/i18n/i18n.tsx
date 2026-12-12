import { type Context, createContext, type ReactNode, useContext, useEffect, useState } from "react";
import { nativeErrorsZhCN } from "./native-errors";
import { zhCN } from "./zh-CN";

export type Language = "en" | "zh-CN";
export const LANGUAGE_KEY = "agent-move.language";
type Argument = string | number | undefined;
export type Translate = (message: string, ...args: Argument[]) => string;

export function currentLanguage(): Language {
  return window.localStorage.getItem(LANGUAGE_KEY) === "zh-CN" ? "zh-CN" : "en";
}

export function translate(language: Language, message: string, ...args: Argument[]) {
  const text = language === "zh-CN" ? zhCN[message] ?? message : message;
  return args.length ? text.replace(/\{(\d+)\}/g, (_, index) => String(args[Number(index)] ?? "")) : text;
}

const nativeErrorPatterns = Object.entries(nativeErrorsZhCN)
  .filter(([key]) => key.includes("{0}"))
  .map(([key, template]) => ({ prefix: key.slice(0, key.indexOf("{0}")), template }));

function translateError(language: Language, message: string) {
  const longPath = /unable to create (?:file|directory) ([^\r\n]+?): (?:file ?name|path) too long/i.exec(message);
  if (longPath) {
    const path = longPath[1]!;
    const shortPath = path.length > 120 ? path.slice(0, 40) + "…" + path.slice(-75) : path;
    return translate(language, "Git could not write this file because its path is too long. {0}", shortPath);
  }
  const connection = /Failed to connect to (\S+) port (\d+)\b/i.exec(message);
  if (connection) {
    return translate(language, "Cannot connect to {0}:{1}. Check your network and proxy settings, then retry.", connection[1], connection[2]);
  }
  if (language !== "zh-CN") return message;
  if (Object.hasOwn(nativeErrorsZhCN, message)) return nativeErrorsZhCN[message] ?? message;
  const match = nativeErrorPatterns.find(pattern => message.startsWith(pattern.prefix));
  return match ? match.template.replace("{0}", () => message.slice(match.prefix.length)) : message;
}

type LanguageContextValue = {
  language: Language;
  setLanguage: (value: Language) => void;
  t: Translate;
  errorText: (message: string) => string;
};

const globalStore = globalThis as typeof globalThis & {
  __threadtoteLanguageContext?: Context<LanguageContextValue>;
};
const LanguageContext = globalStore.__threadtoteLanguageContext
  ?? (globalStore.__threadtoteLanguageContext = createContext<LanguageContextValue>({
    language: "en",
    setLanguage: () => {},
    errorText: message => message,
    t: (message, ...args) => translate("en", message, ...args),
  }));

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [language, updateLanguage] = useState(currentLanguage);
  const t: Translate = (message, ...args) => translate(language, message, ...args);

  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);

  function setLanguage(value: Language) {
    window.localStorage.setItem(LANGUAGE_KEY, value);
    updateLanguage(value);
  }

  return <LanguageContext.Provider value={{ language, setLanguage, t, errorText: message => translateError(language, message) }}>{children}</LanguageContext.Provider>;
}

export function useLanguage() {
  return useContext(LanguageContext);
}
