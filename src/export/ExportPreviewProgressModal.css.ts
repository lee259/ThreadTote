import { keyframes, style } from "@vanilla-extract/css";
import { theme } from "../shared/theme.css";

const spin = keyframes({
  to: { transform: "rotate(360deg)" },
});

export const headerMeta = style({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 8,
  fontSize: 12,
  color: theme.text.muted,
});

export const stepList = style({
  display: "flex",
  flexDirection: "column",
  gap: 2,
  padding: "4px 0",
});

export const stepRow = style({
  display: "flex",
  alignItems: "flex-start",
  gap: 10,
  padding: "8px 10px",
  borderRadius: theme.radius.small,
  background: "transparent",
  transition: "background 120ms ease",
  selectors: {
    "&[data-state='active']": {
      background: theme.surface.subtle,
    },
  },
});

export const stepIndicator = style({
  width: 18,
  height: 18,
  marginTop: 1,
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  flexShrink: 0,
});

export const stepDoneIcon = style({
  width: 16,
  height: 16,
  borderRadius: "50%",
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  background: theme.success.surface,
  color: theme.success.text,
});

export const stepSpinner = style({
  width: 14,
  height: 14,
  borderRadius: "50%",
  border: `2px solid ${theme.border.strong}`,
  borderTopColor: theme.accent.base,
  animation: `${spin} 700ms linear infinite`,
  "@media": {
    "(prefers-reduced-motion: reduce)": {
      animation: "none",
    },
  },
});

export const stepPendingDot = style({
  width: 8,
  height: 8,
  borderRadius: "50%",
  border: `1.5px solid ${theme.border.strong}`,
});

export const stepBody = style({
  flex: 1,
  minWidth: 0,
  display: "flex",
  flexDirection: "column",
  gap: 2,
});

export const stepTop = style({
  display: "flex",
  alignItems: "baseline",
  justifyContent: "space-between",
  gap: 8,
});

export const stepLabel = style({
  fontSize: 13,
  fontWeight: 500,
  color: theme.text.primary,
  selectors: {
    [`${stepRow}[data-state='pending'] &`]: {
      color: theme.text.muted,
      fontWeight: 400,
    },
    [`${stepRow}[data-state='done'] &`]: {
      color: theme.text.secondary,
      fontWeight: 400,
    },
  },
});

export const stepCount = style({
  fontSize: 12,
  color: theme.text.muted,
  flexShrink: 0,
});

export const stepDetail = style({
  fontSize: 11,
  color: theme.text.muted,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});
