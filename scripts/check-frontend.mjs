import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import ts from "typescript";

const globalStyles = new Set([
  "./mantine.css",
  "./app.css",
  "./shared/flow.css",
]);
const nativeAdapter = "src/tauri/native.ts";
const desktopModal = "src/shared/DesktopModal.tsx";
const localePath = "src/i18n/zh-CN.ts";
const localeSource = ts.createSourceFile(localePath, readFileSync(localePath, "utf8"), ts.ScriptTarget.Latest, true);
const localeDeclaration = localeSource.statements
  .filter(ts.isVariableStatement)
  .flatMap(statement => [...statement.declarationList.declarations])
  .find(declaration => ts.isIdentifier(declaration.name) && declaration.name.text === "zhCN");
if (!localeDeclaration?.initializer || !ts.isObjectLiteralExpression(localeDeclaration.initializer)) {
  throw new Error(`${localePath}: expected zhCN to be an object literal`);
}
const translations = new Map();
for (const property of localeDeclaration.initializer.properties) {
  if (ts.isPropertyAssignment(property) && ts.isStringLiteralLike(property.name) && ts.isStringLiteralLike(property.initializer)) {
    translations.set(property.name.text, property.initializer.text);
  }
}
const placeholders = value => [...new Set(value.match(/\{\d+\}/g) ?? [])].sort().join(",");
const toProjectPath = path => relative(".", path).split(sep).join("/");
const files = readdirSync("src", { recursive: true, withFileTypes: true })
  .filter(entry => entry.isFile())
  .map(entry => join(entry.parentPath, entry.name));
const sourceFiles = files
  .filter(path => /\.tsx?$/.test(path) && !/\.(test|spec)\.tsx?$/.test(path))
  .sort();
const config = ts.readConfigFile("tsconfig.json", ts.sys.readFile);
if (config.error) throw new Error(ts.flattenDiagnosticMessageText(config.error.messageText, "\n"));
const { options } = ts.parseJsonConfigFileContent(config.config, ts.sys, ".");
const program = ts.createProgram(sourceFiles, options);
const checker = program.getTypeChecker();
const i18nPath = "src/i18n/i18n.tsx";

function localizedMessage(call) {
  if (!call.arguments.some(ts.isStringLiteralLike)) return undefined;
  const signature = checker.getResolvedSignature(call)?.getDeclaration();
  if (!signature || toProjectPath(signature.getSourceFile().fileName) !== i18nPath) return undefined;
  if (ts.isFunctionTypeNode(signature) && ts.isTypeAliasDeclaration(signature.parent) &&
      signature.parent.name.text === "Translate") return call.arguments[0];
  if (ts.isFunctionDeclaration(signature) && signature.name?.text === "translate") return call.arguments[1];
}

function mantineComponent(tag) {
  const symbol = checker.getSymbolAtLocation(tag);
  if (!symbol) return undefined;
  const component = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
  return component.declarations?.some(declaration =>
    declaration.getSourceFile().fileName.replaceAll("\\", "/").includes("/node_modules/@mantine/core/"),
  ) ? component.name : undefined;
}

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
  const source = program.getSourceFile(path);
  const lineCount = source.text.trimEnd().split(/\r?\n/).length;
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
    if (ts.isCallExpression(node)) {
      const message = localizedMessage(node);
      if (message && ts.isStringLiteralLike(message)) {
        const translated = translations.get(message.text);
        if (!translated?.trim() || placeholders(translated) !== placeholders(message.text)) {
          fail(message, "TT-FE-05", `Add a zh-CN translation with matching placeholders for ${JSON.stringify(message.text)}.`);
        }
      }
    }

    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = ts.isIdentifier(node.tagName) ? node.tagName.text : null;
      const component = mantineComponent(node.tagName);
      if ((component === "Button" || component === "ActionIcon") && getJsxAttrNames(node).has("size")) {
        fail(node, "TT-FE-07", "Use the shared control height in app.css instead of a per-button size.");
      }
      if (name !== desktopModal && component === "Modal") {
        fail(node, "TT-FE-05", `Use ${desktopModal} for a named close button and reduced-motion transitions.`);
      }
      if (tag === "svg") {
        fail(node, "TT-FE-06", "Use a shared icon component or import SVG artwork as an asset.");
      }
      if (tag === "details") {
        const attrs = getJsxAttrNames(node);
        if (!attrs.has("className")) {
          fail(node, "TT-FE-06", "Style <details> with a shared or component disclosure class instead of raw browser defaults.");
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

    const moduleSpecifier = ts.isImportDeclaration(node) || ts.isExportDeclaration(node)
      ? node.moduleSpecifier
      : ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword
        ? node.arguments[0]
        : undefined;
    if (moduleSpecifier && ts.isStringLiteralLike(moduleSpecifier)) {
      const imported = moduleSpecifier.text;
      if (/^@tauri-apps\/(?:api|plugin-[^/]+)(?:\/|$)/.test(imported) && name !== nativeAdapter) {
        fail(node, "TT-FE-04", `Route native API access through ${nativeAdapter}.`);
      }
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
