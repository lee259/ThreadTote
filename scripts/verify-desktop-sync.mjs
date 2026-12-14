import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const device = "windows-e2e";
const firstNewSession = 3;
const lastSession = 26;
const previewText = "Synthetic pending session 20";

function relativeSession(number) {
  const id = String(number).padStart(12, "0");
  return `projects/fixture/00000000-0000-4000-8000-${id}.jsonl`;
}

function writeSession(root, number, text) {
  const relative = relativeSession(number);
  const sessionId = relative.split("/").at(-1).replace(".jsonl", "");
  const record = {
    type: "user",
    sessionId,
    cwd: join(root, "workspace"),
    timestamp: "2026-01-01T12:00:00Z",
    message: { role: "user", content: text },
  };
  writeFileSync(join(root, "claude", relative), JSON.stringify(record) + "\n");
}

function git(root, ...args) {
  return execFileSync("git", args, {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: join(root, "gitconfig") },
    timeout: 15_000,
  }).trim();
}

function prepareFixture(root) {
  mkdirSync(root);
  mkdirSync(join(root, "claude", "projects", "fixture"), { recursive: true });
  mkdirSync(join(root, "codex"));
  mkdirSync(join(root, "workspace"));
  writeFileSync(join(root, "gitconfig"), "[user]\n  name = ThreadTote CI\n  email = ci@example.invalid\n");
  git(root, "-C", "workspace", "init", "-q", "-b", "fixture");
  git(root, "-C", "workspace", "commit", "-qm", "Synthetic workspace", "--allow-empty", "--no-gpg-sign");
  git(root, "-C", "workspace", "remote", "add", "origin", "https://example.invalid/demo/fixture.git");
  git(root, "init", "--bare", "--quiet", "--initial-branch=main", "remote.git");
  const remoteUrl = pathToFileURL(join(root, "remote.git")).href;
  writeFileSync(join(root, "sync.toml"), `enabled = false
device_id = "${device}"
agents = ["claude-code"]
[transport]
kind = "git"
repo_url = ${JSON.stringify(remoteUrl)}
branch = "main"
local_clone = ${JSON.stringify(join(root, "mirror"))}
`);
  writeSession(root, 1, "Leave this session unchanged");
  writeSession(root, 2, "This session will get one new turn");
}

if (process.argv[2] === "--prepare") {
  prepareFixture(resolve(process.argv[3]));
}

export async function verifyInstalledSync({ call, evaluate, waitFor }, root) {
  const dialog = '[role="dialog"]';

  async function click(name, scope = "body") {
    const point = await waitFor(`an actionable "${name}" button`, () =>
      evaluate((name, scope) => {
        const button = [...document.querySelectorAll(`${scope} button`)].find(item =>
          !item.disabled && item.offsetWidth > 0
          && (item.getAttribute("aria-label") ?? item.textContent.trim()) === name);
        if (!button) return;
        button.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
        const box = button.getBoundingClientRect();
        const x = Math.round(box.left + box.width / 2);
        const y = Math.round(box.top + box.height / 2);
        if (button.contains(document.elementFromPoint(x, y))) return { x, y };
      }, name, scope));
    await call("Input.dispatchMouseEvent", { type: "mousePressed", ...point, button: "left", clickCount: 1 });
    await call("Input.dispatchMouseEvent", { type: "mouseReleased", ...point, button: "left", clickCount: 1 });
  }

  async function waitForText(text, scope = "body") {
    await waitFor(`"${text}" in ${scope}`, () =>
      evaluate((text, scope) => document.querySelector(scope)?.innerText.includes(text), text, scope));
  }

  const remote = ["--git-dir=remote.git"];
  await click("Sync");
  await waitForText("2 changes");
  await click("Sync now");
  await waitForText("Pushed: 2");
  await waitForText("No files pending sync.");
  const baseline = git(root, ...remote, "rev-parse", "main");

  const updated = join(root, "claude", relativeSession(2));
  const sessionId = relativeSession(2).split("/").at(-1).replace(".jsonl", "");
  appendFileSync(updated, JSON.stringify({
    type: "user",
    sessionId,
    cwd: join(root, "workspace"),
    message: { role: "user", content: "This turn is new" },
  }) + "\n");
  for (let number = firstNewSession; number <= lastSession; number++) {
    writeSession(root, number, `Synthetic pending session ${number}`);
  }

  await click("Refresh sync status");
  await waitForText("25 changes");
  await click("View full list");
  const preview = `Preview ${relativeSession(20)}`;
  function pendingScroller(list) {
    for (let parent = list?.parentElement; parent && !parent.matches('[role="dialog"]'); parent = parent.parentElement) {
      if (["auto", "scroll"].includes(getComputedStyle(parent).overflowY) && parent.scrollHeight > parent.clientHeight) {
        return parent;
      }
    }
  }
  const before = await waitFor("the pending list to scroll to the session", () =>
    evaluate((label, dialog, pendingScroller) => {
      const list = document.querySelector(`${dialog} ul[aria-label="All pending sync items"]`);
      const trigger = [...(list?.querySelectorAll("button") ?? [])].find(
        item => item.getAttribute("aria-label") === label && !item.disabled,
      );
      if (!trigger) return;
      trigger.scrollIntoView({ block: "center", behavior: "instant" });
      const position = pendingScroller(list)?.scrollTop;
      if (position > 0) return position;
    }, preview, dialog, pendingScroller));

  await click(preview, dialog);
  await waitForText("Content preview", dialog);
  await waitFor("the native session preview to load", () =>
    evaluate((text, dialog) => [...document.querySelectorAll(`${dialog} [data-role="user"]`)].some(
      item => item.innerText.includes(text) && item.getClientRects().length > 0,
    ), previewText, dialog));
  assert.equal(await evaluate(dialog => document.querySelectorAll(dialog).length, dialog), 1);
  await click("Back to pending sync items", dialog);
  await waitFor("the preview row to regain focus and its original scroll position", () =>
    evaluate((label, position, dialog, pendingScroller) => {
      const list = document.querySelector(`${dialog} ul[aria-label="All pending sync items"]`);
      return pendingScroller(list)?.scrollTop === position
        && document.activeElement?.getAttribute("aria-label") === label;
    }, preview, before, dialog, pendingScroller));

  for (const type of ["keyDown", "keyUp"]) {
    await call("Input.dispatchKeyEvent", { type, key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  }
  await waitFor("the pending dialog to close and return focus to its opener", () =>
    evaluate(dialog => !document.querySelector(dialog)
      && document.activeElement?.textContent.trim() === "View full list", dialog));

  await click("Sync now");
  await waitForText("Pushed: 25");
  await waitForText("No files pending sync.");
  const paths = git(root, ...remote, "diff", "--name-only", "--no-renames", baseline, "main").split("\n");
  const destination = `devices/${device}`;
  const manifestPath = `${destination}/index.json`;
  const manifestAt = revision => JSON.parse(git(root, ...remote, "show", `${revision}:${manifestPath}`));
  const previous = manifestAt(baseline);
  const manifest = manifestAt("main");
  assert.equal(manifest.format_version, 2);
  const session = number => `claude/sessions/${relativeSession(number)}`;
  assert.deepEqual(manifest.files[session(1)], previous.files[session(1)]);
  const objectPath = oid => `threadtote-objects/v1/${oid.slice(0, 2)}/${oid.slice(2)}`;
  const objects = index => new Set(Object.values(index.files).flatMap(file => file.cas.parts.map(part => objectPath(part.oid))));
  const beforeObjects = objects(previous);
  const afterObjects = objects(manifest);
  const expected = [manifestPath, ...[...afterObjects].filter(path => !beforeObjects.has(path)),
    ...[...beforeObjects].filter(path => !afterObjects.has(path))];
  assert.deepEqual(paths.sort(), expected.sort(), "Only changed objects and the device manifest should change");
  for (let number = 2; number <= lastSession; number++) {
    const entry = manifest.files[session(number)];
    assert.equal(entry.cas.parts.length, 1);
    const { oid } = entry.cas.parts[0];
    const content = execFileSync("git", [...remote, "show", `main:${objectPath(oid)}`], { cwd: root });
    assert.equal(createHash("sha256").update(content).digest("hex"), oid);
    assert.ok(content.includes(number === 2 ? "This turn is new" : `Synthetic pending session ${number}`));
  }

  const projects = JSON.parse(Buffer.from(manifest.workspaces.data, "base64").toString("utf8"));
  assert.equal(projects.length, 1);
  assert.equal(projects[0].sessions.length, lastSession);
  assert.equal(projects[0].origin, "https://example.invalid/demo/fixture.git");
  assert.equal(projects[0].head, git(root, "-C", "workspace", "rev-parse", "HEAD"));
  assert.equal(manifest.changes, undefined, "Normal sync must not include uncommitted changes");
  const projectLabel = await waitFor("a local project in the overview", () =>
    evaluate(() => document.querySelector('[data-project="workspace"]')?.textContent.trim()));
  await click(projectLabel);
  await waitForText("Preview code changes", 'section[aria-label="Sync overview"]');
  assert.equal(await evaluate(() => [...document.querySelectorAll('nav[aria-label="Device sync"] button')]
    .some(button => button.textContent.trim() === "Git workspaces")), false);
  assert.equal(await evaluate(dialog => document.querySelectorAll(dialog).length, dialog), 0);

  await click("Sync history");
  await waitFor("the incremental push to appear in history as manual", () =>
    evaluate(dialog => {
      const labels = [...document.querySelectorAll(`${dialog} span`)];
      return labels.some(label => label.textContent === "Uploaded 24 new · Updated 1 remote"
        && label.parentElement.innerText.includes("Manual sync"));
    }, 'section[aria-label="Sync history"]'));
  function measureSyncFrame(page) {
    const nav = document.querySelector('nav[aria-label="Device sync"]');
    if (nav?.querySelector('[aria-current="page"]')?.textContent.trim() !== page) return null;
    const elements = [nav, document.querySelector(".view-shell dl"), document.querySelector(".stage-footer"),
      document.querySelector('.stage-footer [aria-label="Sync settings"]')];
    if (elements.some(item => !item?.getClientRects().length)) return null;
    return elements.map(item => {
      const { x, y, width, height } = item.getBoundingClientRect();
      return [x, y, width, height];
    });
  }
  const historyFrame = await waitFor("the sync history frame", () => evaluate(measureSyncFrame, "Sync history"));
  await click("Sync overview");
  const overviewFrame = await waitFor("the sync overview frame", () => evaluate(measureSyncFrame, "Sync overview"));
  assert.deepEqual(overviewFrame, historyFrame, "Sync navigation, device row or footer moved between views");
  const navigation = 'nav[aria-label="Device sync"]';
  for (const page of ["Local files", "Sync history", "Sync overview"]) {
    await click(page, navigation);
    await waitFor(`the active sync page to be ${page}`, () =>
      evaluate((selector, page) => {
        const nav = document.querySelector(selector);
        return nav?.querySelector('[aria-current="page"]')?.textContent.trim() === page;
      }, navigation, page));
  }
  assert.ok(await evaluate(selector => {
    const nav = document.querySelector(selector);
    const rect = nav.getBoundingClientRect();
    const y = rect.top + rect.height / 2;
    return ["", "true"].includes(nav.getAttribute("data-tauri-drag-region"))
      && [rect.left + 10, rect.right - 10].every(x => document.elementFromPoint(x, y) === nav);
  }, navigation), "Sync toolbar must have reachable drag space on both sides");

  console.log("Installed sync: preview returned to the original row, only changed files reached Git, and history showed Manual sync");
}
