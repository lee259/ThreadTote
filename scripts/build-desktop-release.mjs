import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const { version } = JSON.parse(readFileSync("package.json", "utf8"));
const tauri = JSON.parse(readFileSync("src-tauri/tauri.conf.json", "utf8"));
const repository = "https://github.com/lee259/ThreadTote";
const targets = {
  "darwin-aarch64": {
    bundles: "app,dmg",
    source: ["macos", `${tauri.productName}.app.tar.gz`],
    asset: `ThreadTote-${version}-macos-arm64.app.tar.gz`,
    dmg: `${tauri.productName}_${version}_aarch64.dmg`,
  },
  "windows-x86_64": {
    bundles: "nsis",
    source: ["nsis", `${tauri.productName}_${version}_x64-setup.exe`],
    asset: `ThreadTote-${version}-windows-x64-setup.exe`,
  },
};

function readSignature(path) {
  const signature = readFileSync(path, "utf8").trim();
  const [, encodedPacket, trustedComment] = Buffer.from(signature, "base64").toString("utf8").split(/\r?\n/);
  const packet = Buffer.from(encodedPacket ?? "", "base64");
  if (packet.length !== 74 || !trustedComment?.startsWith("trusted comment: ") ||
      !trustedComment.split("\t").includes(`version:${version}`)) {
    throw new Error(`Expected an updater signature bound to version ${version} in ${path}.`);
  }
  // A minisign signature packet begins with the 2-byte algorithm and 8-byte key ID.
  return { signature, keyId: packet.subarray(2, 10).toString("hex") };
}

function writeManifest(directory) {
  const keyIds = new Set();
  const platforms = Object.fromEntries(Object.entries(targets).map(([platform, { asset }]) => {
    if (!statSync(join(directory, asset)).size) throw new Error(`${asset} is empty.`);
    const { signature, keyId } = readSignature(join(directory, `${asset}.sig`));
    keyIds.add(keyId);
    return [platform, {
      url: `${repository}/releases/download/v${version}/${asset}`,
      signature,
    }];
  }));
  if (keyIds.size !== 1) throw new Error("Sign both desktop packages with the same updater key.");
  writeFileSync(join(directory, "latest.json"), JSON.stringify({ version, platforms }, null, 2) + "\n");
}

function buildRelease() {
  const target = process.platform === "darwin" && process.arch === "arm64"
    ? targets["darwin-aarch64"]
    : process.platform === "win32" && process.arch === "x64"
      ? targets["windows-x86_64"]
      : undefined;
  if (!target) throw new Error("Build on an Apple Silicon Mac or Windows x64.");

  const pubkey = process.env.TAURI_UPDATER_PUBLIC_KEY?.trim();
  if (!pubkey || !process.env.TAURI_SIGNING_PRIVATE_KEY?.trim()) {
    throw new Error("Set TAURI_UPDATER_PUBLIC_KEY and TAURI_SIGNING_PRIVATE_KEY before building a desktop release.");
  }
  const metadata = JSON.parse(execFileSync("cargo", [
    "metadata", "--no-deps", "--locked", "--format-version", "1", "--manifest-path", "src-tauri/Cargo.toml",
  ], { encoding: "utf8" }));
  const desktop = metadata.packages.find(pkg => pkg.name === "threadtote-desktop");
  if (version !== tauri.version || version !== desktop?.version) {
    throw new Error("Use the same release version in package.json, tauri.conf.json, and Cargo.toml.");
  }

  const selfSignedMac = process.platform === "darwin"
    && Boolean(process.env.APPLE_SIGNING_IDENTITY?.trim())
    && !process.env.APPLE_ID?.trim();
  const config = JSON.stringify({
    bundle: {
      createUpdaterArtifacts: true,
      ...(selfSignedMac ? { macOS: { hardenedRuntime: false } } : {}),
    },
    plugins: { updater: { pubkey } },
  });
  execFileSync(process.execPath, [
    require.resolve("@tauri-apps/cli/tauri.js"),
    "build", "--bundles", target.bundles, "--ci", "--config", config, "--", "--locked",
  ], { stdio: "inherit" });

  const bundles = join(metadata.target_directory, "release", "bundle");
  const source = join(bundles, ...target.source);
  const output = join(bundles, "release-assets");
  readSignature(`${source}.sig`);
  mkdirSync(output, { recursive: true });
  copyFileSync(source, join(output, target.asset));
  copyFileSync(`${source}.sig`, join(output, `${target.asset}.sig`));
  if (target.dmg) {
    copyFileSync(join(bundles, "dmg", target.dmg), join(output, `ThreadTote-${version}-macos-arm64.dmg`));
  }
  console.log(`Signed updater assets are ready in ${output}.`);
}

const [command, directory] = process.argv.slice(2);
if (command === "--manifest" && directory) {
  writeManifest(directory);
} else if (command === undefined) {
  buildRelease();
} else {
  throw new Error("Use build:desktop:release or build:desktop:manifest <asset-directory>.");
}
