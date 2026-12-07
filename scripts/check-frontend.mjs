import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import ts from "typescript";

const globalStyles = new Set([
  "./mantine.css",
  "./app.css",
  "./shared/flow.css",
]);
const toProjectPath = path => relative(".", path).split(sep).join("/");
const files = readdirSync("src", { recursive: true, withFileTypes: true })
  .filter(entry => entry.isFile())
  .map(entry => join(entry.parentPath, entry.name));
const sourceFiles = files
  .filter(path => /\.tsx?$/.test(path) && !/\.(test|spec)\.tsx?$/.test(path))
  .sort();

let failures = 0;
let reviewNotes = 0;

for (const path of files) {
  const name = toProjectPath(path);
  if (name.endsWith(".module.css")) {
    console.error(`${name}:1: TT-FE-06 Use a vanilla-extract .css.ts file for component styles.`);
    failures++;
  }
}

function getJsxAttrNames(node) {
  const attrs = new Set();
  for (const prop of node.attributes.properties) {
    if (ts.isJsxAttribute(prop)) {
      attrs.add(prop.name.getText());
    }
  }
  return attrs;
}

for (const path of sourceFiles) {
  const name = toProjectPath(path);
  const text = readFileSync(path, "utf8");
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  const lineCount = text.trimEnd().split(/\r?\n/).length;
  const isStyleFile = name.endsWith(".css.ts");

  if (path.endsWith(".tsx") && lineCount > 450) {
    console.warn(`${name}:1: TT-FE-01 Review the responsibilities in this ${lineCount}-line TSX file.`);
    reviewNotes++;
  }

  function fail(node, rule, message) {
    const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
    console.error(`${name}:${line + 1}: ${rule} ${message}`);
    failures++;
  }

  function visit(node) {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = ts.isIdentifier(node.tagName) ? node.tagName.text : null;
      if (tag === "svg") {
        fail(node, "TT-FE-06", "Use a shared icon component or import SVG artwork as an asset.");
      }
      if (tag === "details") {
        const attrs = getJsxAttrNames(node);
        if (!attrs.has("className")) {
          fail(node, "TT-FE-06", "Style <details> with a shared or component disclosure class instead of raw browser defaults.");
        }
      }
      if (tag === "Modal") {
        const attrs = getJsxAttrNames(node);
        if (!attrs.has("closeButtonProps")) {
          fail(node, "TT-FE-05", "Provide localized closeButtonProps (including aria-label) on <Modal>.");
        }
        if (!attrs.has("transitionProps")) {
          fail(node, "TT-FE-05", "Provide transitionProps on <Modal> and respect useReducedMotion().");
        }
      }
      if (tag === "ActionIcon") {
        const attrs = getJsxAttrNames(node);
        if (!attrs.has("aria-label") && !attrs.has("aria-labelledby")) {
          fail(node, "TT-FE-05", "Icon-only <ActionIcon> controls must set aria-label or aria-labelledby.");
        }
      }
    }

    if (isStyleFile && ts.isPropertyAssignment(node)) {
      const propName = ts.isIdentifier(node.name) || ts.isStringLiteral(node.name) ? node.name.text : null;
      const init = node.initializer;
      if (propName === "opacity" && ts.isNumericLiteral(init) && Number(init.text) === 0) {
        fail(node, "TT-FE-05", "Avoid opacity: 0 on interactive styles; keep actions subtly visible at rest for discoverability.");
      }
      if ((propName === "marginTop" || propName === "marginBottom") &&
          ts.isPrefixUnaryExpression(init) && init.operator === ts.SyntaxKind.MinusToken) {
        fail(node, "TT-FE-05", "Avoid negative vertical margin overlap hacks in component styles; use explicit flex/grid layout.");
      }
      if (ts.isStringLiteral(init) && /(?:#[0-9a-fA-F]{3,8}\b|rgba?\s*\()/i.test(init.text)) {
        fail(node, "TT-FE-06", "Use semantic tokens from src/shared/theme.css.ts instead of hardcoded colors in .css.ts files.");
      }
    }

    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const imported = node.moduleSpecifier.text;
      if (imported.endsWith(".css") &&
          !(name === "src/App.tsx" && globalStyles.has(imported))) {
        const target = resolve(dirname(path), imported);
        const isTypedStyle = imported.startsWith(".") && !existsSync(target) && existsSync(`${target}.ts`);
        if (!isTypedStyle) {
          fail(node, "TT-FE-06", "Use a vanilla-extract .css.ts file for component styles. Load shared global styles from App.tsx.");
        }
      }
      if (/^@vanilla-extract\/(?:css|recipes)(?:\/|$)/.test(imported) && !isStyleFile) {
        fail(node, "TT-FE-06", "Define vanilla-extract styles in .css.ts files and import their named exports.");
      }
      if (/^lucide-react(?:\/|$)/.test(imported) && name !== "src/shared/icons.tsx") {
        fail(node, "TT-FE-06", "Import Lucide icons through src/shared/icons.tsx.");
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
