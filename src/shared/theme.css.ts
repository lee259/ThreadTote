import { createGlobalThemeContract } from "@vanilla-extract/css";

export const theme = createGlobalThemeContract({
  surface: {
    canvas: "bg-canvas",
    panel: "bg-surface",
    subtle: "bg-subtle",
    hover: "bg-hover",
    selected: "bg-selected",
  },
  text: {
    primary: "ink-primary",
    secondary: "ink-secondary",
    muted: "ink-muted",
  },
  border: {
    subtle: "border-subtle",
    strong: "border-strong",
  },
  radius: {
    small: "radius-sm",
    medium: "radius-md",
  },
  accent: { base: "accent", surface: "accent-soft", text: "accent-ink" },
  success: { surface: "success-soft", text: "success-ink" },
  warning: { base: "warning", surface: "warning-soft", text: "warning-ink" },
  danger: { surface: "danger-soft", text: "danger-ink" },
}, name => name ?? "");

export const windowWidth = {
  narrow: "(max-width: 900px)",
  compact: "(max-width: 740px)",
};
