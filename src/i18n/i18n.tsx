import { type Context, createContext, type ReactNode, useContext, useEffect, useState } from "react";
import { nativeErrorsZhCN } from "./native-errors";
import { zhCN } from "./zh-CN";

export type Language = "en" | "zh-CN";
export const LANGUAGE_KEY = "agent-move.language";
type Argument = string | number | undefined;
type Translate = (message: string, ...args: Argument[]) => string;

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

const hotData = import.meta.hot?.data as { LanguageContext?: Context<LanguageContextValue> } | undefined;
const LanguageContext = hotData?.LanguageContext ?? createContext<LanguageContextValue>({
  language: "en",
  setLanguage: () => {},
  errorText: message => message,
  t: (message, ...args) => translate("en", message, ...args),
});
if (import.meta.hot) {
  import.meta.hot.dispose(data => {
    data.LanguageContext = LanguageContext;
  });
}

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
