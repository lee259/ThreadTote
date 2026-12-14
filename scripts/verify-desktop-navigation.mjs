import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { verifyInstalledSync } from "./verify-desktop-sync.mjs";

const [port, origin = "http://tauri.localhost"] = process.argv.slice(2);
assert.match(port ?? "", /^\d+$/, "Pass the local DevTools port");

async function waitFor(description, probe) {
  for (let attempt = 0; attempt < 80; attempt++) {
    const result = await probe();
    if (result) return result;
    await delay(250);
  }
  throw new Error(`Timed out waiting for ${description}`);
}

let discovery = "DevTools endpoint unavailable";
const target = await waitFor(`the ThreadTote WebView at ${origin}`, async () => {
  const response = await fetch(`http://127.0.0.1:${port}/json/list`, {
    signal: AbortSignal.timeout(1_000),
  }).catch(() => undefined);
  if (!response?.ok) return;
  const targets = await response.json();
  discovery = `DevTools targets: ${JSON.stringify(targets.map(({ type, url }) => ({ type, url })))}`;
  return targets.find(page =>
    page.type === "page" && page.webSocketDebuggerUrl && new URL(page.url).origin === origin);
}).catch(error => {
  throw new Error(`${error.message} (${discovery})`, { cause: error });
});

const socket = new WebSocket(target.webSocketDebuggerUrl);
let nextId = 0;

function call(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++nextId;
    const timer = setTimeout(() => {
      socket.removeEventListener("message", onMessage);
      reject(new Error(`DevTools did not answer ${method}`));
    }, 5_000);
    function onMessage({ data }) {
      const reply = JSON.parse(data);
      if (reply.id !== id) return;
      clearTimeout(timer);
      socket.removeEventListener("message", onMessage);
      if (reply.error) reject(new Error(`${method}: ${reply.error.message}`));
      else resolve(reply.result);
    }
    socket.addEventListener("message", onMessage);
    socket.send(JSON.stringify({ id, method, params }));
  });
}

async function evaluate(fn, ...args) {
  const argumentsSource = args.map(arg => typeof arg === "function" ? `(${arg})` : JSON.stringify(arg));
  const response = await call("Runtime.evaluate", {
    expression: `(${fn})(${argumentsSource.join(", ")})`,
    awaitPromise: true,
    returnByValue: true,
  });
  if (response.exceptionDetails) {
    throw new Error(response.exceptionDetails.exception?.description ?? response.exceptionDetails.text);
  }
  return response.result.value;
}

async function evaluateWhileLoading(fn, ...args) {
  try {
    return await evaluate(fn, ...args);
  } catch (error) {
    if (/execution context was destroyed|cannot find (default|context)/i.test(error.message)) return false;
    throw error;
  }
}

function visibleNavigation() {
  return [...document.querySelectorAll("nav.migration-tabs")].find(nav => nav.offsetWidth > 0);
}

function selectExport(findNavigation, timeOrigin, language, theme, exportLabel) {
  const nav = findNavigation();
  if (!nav || !document.documentElement || performance.timeOrigin === timeOrigin || document.documentElement.lang !== language
      || document.documentElement.dataset.mantineColorScheme !== theme) return false;
  const button = [...nav.querySelectorAll("button")].find(button => button.textContent.trim() === exportLabel);
  if (!button || button.disabled) return false;
  if (button.getAttribute("aria-pressed") === "true") return true;
  button.click();
  return false;
}

async function measureNavigation(findNavigation) {
  await document.fonts.ready;
  const nav = findNavigation();
  const sidebar = nav.closest(".app-sidebar");
  const settings = sidebar.querySelector(".migration-settings");
  const buttons = [...nav.querySelectorAll("button"), settings];
  const row = sidebar.getBoundingClientRect().toJSON();
  const controls = buttons.map(button => {
    const label = button.getAttribute("aria-label") || button.textContent.trim();
    const box = button.getBoundingClientRect().toJSON();
    const range = document.createRange();
    range.selectNodeContents(button);
    const content = [...range.getClientRects()].filter(rect => rect.width > 0 && rect.height > 0);
    const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    return {
      label,
      box,
      contentFits: content.every(rect =>
        rect.left >= box.left - 1 && rect.right <= box.right + 1
        && rect.top >= box.top - 1 && rect.bottom <= box.bottom + 1),
      hasHitTarget: button.contains(hit),
    };
  });
  const actions = [...document.querySelectorAll(".mantine-Button-root, .mantine-ActionIcon-root")]
    .filter(button => button.offsetWidth > 0)
    .map(button => ({
      label: button.getAttribute("aria-label") || button.textContent.trim(),
      height: button.offsetHeight,
      footer: Boolean(button.closest(".stage-footer")),
    }));
  return { row, controls, actions, viewport: [innerWidth, innerHeight, devicePixelRatio] };
}

try {
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", () => reject(new Error("Could not connect to ThreadTote DevTools")), { once: true });
    setTimeout(() => reject(new Error("DevTools connection timed out")), 5_000).unref();
  });
  await waitFor("the loaded desktop document", () =>
    evaluateWhileLoading(origin => location.origin === origin && document.readyState === "complete", origin));

  for (const [language, labels] of [
    ["zh-CN", ["同步", "导出", "导入", "设置"]],
    ["en", ["Sync", "Export", "Import", "Settings"]],
  ]) {
    for (const theme of ["light", "dark"]) {
      const timeOrigin = await evaluate((language, theme) => {
        localStorage.setItem("agent-move.language", language);
        localStorage.setItem("mantine-color-scheme-value", theme);
        return performance.timeOrigin;
      }, language, theme);
      await call("Page.reload");
      await waitFor(`${language} / ${theme} export navigation`, () =>
        evaluateWhileLoading(selectExport, visibleNavigation, timeOrigin, language, theme, labels[1]));

      for (const [width, height, scale] of [[1100, 800, 1], [800, 600, 1.25], [720, 560, 1.5]]) {
        const scenario = `${language} / ${theme} / ${width}x${height} @ ${scale}x`;
        await call("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: scale, mobile: false });
        let baseline;
        for (const index of [0, 2, 1]) {
          await waitFor(`${scenario} / ${labels[index]}`, () => evaluate((findNavigation, index) => {
            const button = findNavigation()?.querySelectorAll("button")[index];
            if (!button || button.disabled) return false;
            if (button.getAttribute("aria-pressed") === "true") return true;
            button.click();
            return false;
          }, visibleNavigation, index));
          const { row, controls, actions, viewport } = await evaluate(measureNavigation, visibleNavigation);
          assert.deepEqual(viewport, [width, height, scale], scenario);
          assert.deepEqual(controls.map(control => control.label), labels, scenario);
          let bottom = row.top;
          for (const { label, box, contentFits, hasHitTarget } of controls) {
            const message = `${scenario}: ${label} at ${Math.round(box.x)} with width ${Math.round(box.width)}`;
            assert.ok(box.width > 0 && box.height > 0 && box.left >= row.left - 1 && box.right <= row.right + 1
              && box.top >= bottom - 1 && box.bottom <= row.bottom + 1,
              `${message} overlaps another control or exceeds the sidebar`);
            assert.ok(contentFits && hasHitTarget, `${message} clips its content or cannot be clicked`);
            bottom = box.bottom;
          }
          for (const action of actions) {
            assert.equal(action.height, action.footer ? 34 : 30, `${scenario}: inconsistent height for ${action.label}`);
          }
          const positions = controls.map(({ box }) => [box.x, box.y, box.width, box.height]);
          baseline ??= positions;
          assert.deepEqual(positions, baseline, `${scenario}: navigation moved on ${labels[index]}`);
        }
        console.log(`Navigation fits: ${scenario}`);
      }
    }
  }
  if (process.env.THREADTOTE_WINDOWS_SYNC_FIXTURE) {
    await verifyInstalledSync({ call, evaluate, waitFor }, process.env.THREADTOTE_WINDOWS_SYNC_FIXTURE);
  }
} finally {
  socket.close();
}
