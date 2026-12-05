import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import ts from "typescript";

const globalStyles = new Set([
  "@mantine/core/styles.css",
  "./app.css",
  "./shared/flow.css",
]);
const sourceFiles = readdirSync("src", { recursive: true, withFileTypes: true })
  .filter(entry => entry.isFile() && /\.tsx?$/.test(entry.name) && !/\.(test|spec)\.tsx?$/.test(entry.name))
  .map(entry => join(entry.parentPath, entry.name))
  .sort();

let failures = 0;
let reviewNotes = 0;

for (const path of sourceFiles) {
  const name = relative(".", path).split(sep).join("/");
  const text = readFileSync(path, "utf8");
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  const lineCount = text.trimEnd().split(/\r?\n/).length;

  if (path.endsWith(".tsx") && lineCount > 450) {
    console.warn(`${name}:1: TT-FE-01 Review the responsibilities in this ${lineCount}-line TSX file.`);
    reviewNotes++;
  }

  function fail(node, message) {
    const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
    console.error(`${name}:${line + 1}: TT-FE-06 ${message}`);
    failures++;
  }

  function visit(node) {
    if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
        ts.isIdentifier(node.tagName) && node.tagName.text === "svg") {
      fail(node, "Use a shared icon component or import SVG artwork as an asset.");
    }

    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const imported = node.moduleSpecifier.text;
      const isGlobalStyle = imported.endsWith(".css") && !imported.endsWith(".module.css");
      if (isGlobalStyle && !(name === "src/App.tsx" && globalStyles.has(imported))) {
        fail(node, "Use a .module.css file for component styles. Load shared global styles from App.tsx.");
      }
      if (/^lucide-react(?:\/|$)/.test(imported) && name !== "src/shared/icons.tsx") {
        fail(node, "Import Lucide icons through src/shared/icons.tsx.");
      }
    }

    ts.forEachChild(node, visit);
  }

  visit(source);
}

if (failures > 0) {
  console.error(`Frontend conventions check failed with ${failures} violation(s).`);
  process.exitCode = 1;
} else {
  console.log(`Frontend conventions check passed for ${sourceFiles.length} source files (${reviewNotes} review notes).`);
}
