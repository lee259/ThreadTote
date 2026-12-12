import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const checkScript = fileURLToPath(new URL("./check-frontend.mjs", import.meta.url));

function lintFixture(files) {
  const project = mkdtempSync(join("node_modules", ".frontend-check-"));
  try {
    mkdirSync(join(project, "src/i18n"), { recursive: true });
    for (const path of ["tsconfig.json", "src/i18n/i18n.tsx", "src/i18n/native-errors.ts", "src/i18n/zh-CN.ts"]) {
      copyFileSync(path, join(project, path));
    }
    for (const [name, content] of Object.entries(files)) {
      const path = join(project, "src", name);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, content);
    }
    const result = spawnSync(process.execPath, [checkScript], { cwd: project, encoding: "utf8" });
    if (result.error) throw result.error;
    return { status: result.status, diagnostics: result.stderr };
  } finally {
    rmSync(project, { recursive: true, force: true });
  }
}

describe("frontend conventions", () => {
  it("checks the translation binding while allowing an unrelated function named t", () => {
    const { status, diagnostics } = lintFixture({
      "Test.tsx": `
        import { useLanguage } from "./i18n/i18n";
        function unrelated() {
          const t = (selector: string) => selector.length;
          return t("selector");
        }
        export function Test() {
          const { t: localize } = useLanguage();
          return <span>{localize("Missing label")} {unrelated()}</span>;
        }
      `,
    });
    expect(status).toBe(1);
    expect(diagnostics).toContain('"Missing label"');
    expect(diagnostics).not.toContain('"selector"');
  });

  it("keeps button sizes centralized without restricting unrelated input and icon sizes", () => {
    const { status, diagnostics } = lintFixture({
      "Test.tsx": `
        import { Button as Action, ActionIcon, TextInput } from "@mantine/core";
        export function Test() {
          return <><Action size="xs" /><ActionIcon size="sm" aria-label="Test" /><TextInput size="xs" /><Action /></>;
        }
      `,
    });
    expect(status).toBe(1);
    expect(diagnostics.match(/TT-FE-07/g)).toHaveLength(2);
  });

  it("rejects Mantine Modal through both named and wildcard re-exports", () => {
    const { status, diagnostics } = lintFixture({
      "named.ts": 'export { Modal as Dialog } from "@mantine/core";',
      "all.ts": 'export * from "@mantine/core";',
      "Test.tsx": `
        import { Dialog } from "./named";
        import * as Mantine from "./all";
        export function Test() {
          return <><Dialog opened onClose={() => {}} /><Mantine.Modal opened onClose={() => {}} /></>;
        }
      `,
    });
    expect(status).toBe(1);
    expect(diagnostics.match(/TT-FE-05/g)).toHaveLength(2);
  });
});
