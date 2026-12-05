import { styleVariants } from "@vanilla-extract/css";
import { recipe } from "@vanilla-extract/recipes";
import { theme } from "./theme.css";

const tones = styleVariants({
  neutral: { backgroundColor: theme.surface.hover, color: theme.text.secondary },
  accent: { backgroundColor: theme.accent.surface, color: theme.accent.text },
  success: { backgroundColor: theme.success.surface, color: theme.success.text },
  warning: { backgroundColor: theme.warning.surface, color: theme.warning.text },
  danger: { backgroundColor: theme.danger.surface, color: theme.danger.text },
});

export const pill = recipe({
  base: {
    display: "inline-flex",
    alignItems: "center",
    gap: 4,
    padding: "1px 7px",
    borderRadius: 999,
    fontSize: 11,
    fontWeight: 550,
    lineHeight: 1.5,
    whiteSpace: "nowrap",
  },
  variants: {
    tone: tones,
    fixed: { true: { flexShrink: 0 } },
  },
  defaultVariants: { tone: "neutral" },
});

export const surfaceIcon = recipe({
  base: { display: "grid", placeItems: "center" },
  variants: {
    tone: tones,
    shape: {
      route: { width: 26, height: 26, borderRadius: theme.radius.small, flexShrink: 0 },
      status: { width: 22, height: 22, borderRadius: "50%" },
    },
  },
});

export const inlineNote = recipe({
  base: {
    display: "flex",
    alignItems: "center",
    gap: 8,
    padding: "9px 12px",
    borderRadius: theme.radius.small,
    fontSize: 12,
  },
  variants: {
    tone: {
      neutral: { backgroundColor: theme.surface.subtle, color: theme.text.secondary },
      warning: tones.warning,
    },
  },
  defaultVariants: { tone: "neutral" },
});
