import { style } from "@vanilla-extract/css";
import { theme } from "../shared/theme.css";

export const bundleTotals = style({
  display: "grid",
  gap: 2,
  color: theme.text.secondary,
  fontSize: 12,
  fontVariantNumeric: "tabular-nums",
});

export const savedPathRow = style({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 8,
  flexWrap: "wrap",
  padding: "8px 10px",
  borderRadius: theme.radius.small,
  background: theme.surface.subtle,
});

export const savedPath = style({
  margin: 0,
  flex: "1 1 220px",
  minWidth: 0,
  fontSize: 12,
  overflowWrap: "anywhere",
});
