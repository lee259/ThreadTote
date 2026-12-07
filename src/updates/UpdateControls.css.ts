import { style } from "@vanilla-extract/css";
import { theme } from "../shared/theme.css";

export const row = style({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "10px 16px",
});

export const info = style({
  minWidth: 0,
  flex: 1,
  display: "grid",
  gap: 2,
});

export const title = style({
  margin: 0,
  color: theme.text.primary,
  fontSize: 13,
  fontWeight: 600,
});

export const message = style({
  margin: 0,
  color: theme.text.muted,
  fontSize: 12,
  lineHeight: 1.4,
  overflowWrap: "anywhere",
});

export const availableMessage = style([message, { color: theme.accent.text, fontWeight: 550 }]);
export const error = style([message, { color: theme.danger.text }]);

export const actions = style({
  display: "flex",
  alignItems: "center",
  gap: 6,
  flexShrink: 0,
});

export const progressPanel = style({
  display: "grid",
  gap: 8,
});

export const progressLabel = style({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 12,
});

export const progressMeta = style({
  display: "inline-flex",
  alignItems: "center",
  gap: 6,
  color: theme.text.secondary,
  fontSize: 12,
  fontVariantNumeric: "tabular-nums",
});

export const track = style({ backgroundColor: theme.border.subtle });
export const fill = style({ backgroundColor: theme.accent.base });
