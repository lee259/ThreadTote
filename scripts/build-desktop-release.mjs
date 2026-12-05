import { execFileSync } from "node:child_process";
import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const { TAURI_UPDATER_PUBLIC_KEY, TAURI_SIGNING_PRIVATE_KEY } = process.env;
const pubkey = TAURI_UPDATER_PUBLIC_KEY?.trim();
if (process.platform !== "darwin" || process.arch !== "arm64") {
  throw new Error("Build the ThreadTote desktop release on an Apple Silicon Mac.");
}
if (!pubkey || !TAURI_SIGNING_PRIVATE_KEY?.trim()) {
  throw new Error("Set TAURI_UPDATER_PUBLIC_KEY and TAURI_SIGNING_PRIVATE_KEY before building a desktop release.");
}

const { version } = JSON.parse(readFileSync("package.json", "utf8"));
const tauri = JSON.parse(readFileSync("src-tauri/tauri.conf.json", "utf8"));
const metadata = JSON.parse(execFileSync("cargo", [
  "metadata", "--no-deps", "--locked", "--format-version", "1", "--manifest-path", "src-tauri/Cargo.toml",
], { encoding: "utf8" }));
const desktop = metadata.packages.find(pkg => pkg.name === "threadtote-desktop");
if (version !== tauri.version || version !== desktop?.version) {
  throw new Error("Use the same release version in package.json, tauri.conf.json, and Cargo.toml.");
}

const config = JSON.stringify({
  bundle: { createUpdaterArtifacts: true },
  plugins: { updater: { pubkey } },
});
execFileSync("pnpm", [
  "build:desktop", "--bundles", "app,dmg", "--ci", "--config", config, "--", "--locked",
], { stdio: "inherit" });

const output = join(metadata.target_directory, "release", "bundle", "macos");
const source = join(output, `${tauri.productName}.app.tar.gz`);
const asset = `ThreadTote-${version}-macos-arm64.app.tar.gz`;
const signature = readFileSync(`${source}.sig`, "utf8").trim();
if (!signature) throw new Error("The updater archive has no signature.");
copyFileSync(source, join(output, asset));
copyFileSync(`${source}.sig`, join(output, `${asset}.sig`));
writeFileSync(join(output, "latest.json"), JSON.stringify({
  version,
  platforms: {
    "darwin-aarch64": {
      url: `https://github.com/lee259/ThreadTote/releases/download/v${version}/${asset}`,
      signature,
    },
  },
}, null, 2) + "\n");
console.log(`Updater artifacts are ready in ${output}.`);
