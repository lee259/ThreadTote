import { style } from "@vanilla-extract/css";
import { theme } from "./theme.css";

export const panel = style({
  margin: "8px 16px",
  flexShrink: 0,
  maxHeight: "20vh",
  overflowY: "auto",
  fontVariantNumeric: "tabular-nums",
  padding: "7px 10px",
  border: `1px solid ${theme.border.subtle}`,
  borderRadius: theme.radius.small,
  background: theme.surface.panel,
  color: theme.text.secondary,
  fontSize: 12,
  overflowWrap: "anywhere",
});

export const status = style({
  color: theme.text.primary,
  fontWeight: 600,
  selectors: {
    '&[data-tone="success"]': { color: theme.success.text },
    '&[data-tone="warning"]': { color: theme.warning.text },
  },
});

export const summary = style({
  flex: 1,
  minWidth: 0,
  minHeight: 23,
});

export const detailButton = style({ flexShrink: 0 });

export const detail = style({
  width: "max-content",
  maxWidth: "min(360px, calc(100vw - 32px))",
  maxHeight: 200,
  overflowY: "auto",
  overflowWrap: "anywhere",
  padding: "8px 10px",
  background: theme.surface.panel,
  borderColor: theme.border.subtle,
  color: theme.text.secondary,
  fontSize: 12,
});

export const bar = style({ marginTop: 6 });
