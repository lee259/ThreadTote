import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

function config(path) {
  return JSON.parse(readFileSync(new URL("../src-tauri/" + path, import.meta.url), "utf8"));
}

it("keeps native window controls outside the WebView and permits dragging the toolbar", () => {
  const main = config("tauri.conf.json").app.windows.find(window => window.label === "main");
  expect(main).toBeDefined();
  expect(main.decorations).not.toBe(false);
  expect(main.titleBarStyle ?? "Visible").toBe("Visible");
  expect(main.trafficLightPosition).toBeUndefined();

  const capability = config("capabilities/main.json");
  expect(capability.windows).toContain(main.label);
  expect(capability.permissions).toContain("core:window:allow-start-dragging");
  expect(capability.permissions).toContain("core:window:allow-internal-toggle-maximize");
});
