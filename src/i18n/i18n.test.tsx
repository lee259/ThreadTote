// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { currentLanguage, LANGUAGE_KEY, LanguageProvider, translate, useLanguage } from "./i18n";
import { zhCN } from "./zh-CN";

function Probe() {
  const { language, setLanguage, t, errorText } = useLanguage();
  return (
    <div>
      <span data-testid="lang">{language}</span>
      <span data-testid="nav">{t("Export")}</span>
      <span data-testid="scope">{t("Bundle scope")}</span>
      <span data-testid="count">{t("{0} selected", 5)}</span>
      <span data-testid="err">{errorText("Failed to read /tmp/a")}</span>
      <button type="button" onClick={() => setLanguage("en")}>to-en</button>
      <button type="button" onClick={() => setLanguage("zh-CN")}>to-zh</button>
    </div>
  );
}

beforeEach(() => {
  window.localStorage.clear();
  document.documentElement.lang = "";
});

afterEach(() => {
  cleanup();
});

describe("i18n", () => {
  it("defaults to English when localStorage has no zh-CN entry", () => {
    expect(currentLanguage()).toBe("en");
    window.localStorage.setItem(LANGUAGE_KEY, "zh-CN");
    expect(currentLanguage()).toBe("zh-CN");
  });

  it("interpolates positional arguments and falls back to source text", () => {
    expect(translate("en", "{0} of {1}", 2, 10)).toBe("2 of 10");
    expect(translate("zh-CN", "{0} selected", 3)).toBe("已选 3 项");
    expect(translate("zh-CN", "Untranslated key {0}", "X")).toBe("Untranslated key X");
  });

  it("keeps multi-agent labels agent-neutral in zh-CN", () => {
    expect(zhCN["Instructions"]).toBe("指导文件");
    expect(zhCN["Sessions"]).toBe("会话");
    for (const [key, value] of Object.entries(zhCN)) {
      expect(value.trim(), `empty translation for "${key}"`).not.toBe("");
    }
  });

  it("synchronizes language switches across consumers, localStorage, and html[lang]", async () => {
    const user = userEvent.setup();
    window.localStorage.setItem(LANGUAGE_KEY, "zh-CN");
    render(
      <LanguageProvider>
        <Probe />
      </LanguageProvider>,
    );

    expect(screen.getByTestId("lang").textContent).toBe("zh-CN");
    expect(screen.getByTestId("nav").textContent).toBe("导出");
    expect(screen.getByTestId("scope").textContent).toBe("打包范围");
    expect(screen.getByTestId("count").textContent).toBe("已选 5 项");
    expect(document.documentElement.lang).toBe("zh-CN");

    await user.click(screen.getByRole("button", { name: "to-en" }));
    expect(screen.getByTestId("lang").textContent).toBe("en");
    expect(screen.getByTestId("nav").textContent).toBe("Export");
    expect(screen.getByTestId("scope").textContent).toBe("Bundle scope");
    expect(screen.getByTestId("count").textContent).toBe("5 selected");
    expect(window.localStorage.getItem(LANGUAGE_KEY)).toBe("en");
    expect(document.documentElement.lang).toBe("en");

    await user.click(screen.getByRole("button", { name: "to-zh" }));
    expect(screen.getByTestId("nav").textContent).toBe("导出");
    expect(screen.getByTestId("scope").textContent).toBe("打包范围");
    expect(window.localStorage.getItem(LANGUAGE_KEY)).toBe("zh-CN");
    expect(document.documentElement.lang).toBe("zh-CN");
  });
});
