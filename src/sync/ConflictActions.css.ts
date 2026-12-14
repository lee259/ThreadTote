import { style } from "@vanilla-extract/css";
import { theme } from "../shared/theme.css";

export const list = style({ maxHeight: "45vh", overflowY: "auto", overscrollBehavior: "contain" });
export const row = style({
  display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap",
  padding: "12px 4px", borderTop: `1px solid ${theme.border.subtle}`,
  selectors: { "&:first-child": { borderTop: 0 } },
});
export const copy = style({
  display: "grid", minWidth: 0, flex: "1 1 220px", gap: 4, fontSize: 12, overflowWrap: "anywhere", color: theme.text.secondary,
});
export const path = style({ fontSize: 13, color: theme.text.primary, overflowWrap: "anywhere", userSelect: "text" });
export const backups = style({ display: "grid", gap: 4, maxHeight: "16vh", overflowY: "auto" });

export const reviewInfo = style({
  display: "grid", flexShrink: 0, gap: 4, fontSize: 12, color: theme.text.secondary,
  borderBottom: `1px solid ${theme.border.subtle}`, paddingBottom: 8,
});
export const review = style({
  minHeight: 156, maxHeight: "46vh", overflowY: "auto", minWidth: 0, display: "flex",
  flexDirection: "column", gap: 8, paddingBlock: 4, overflowWrap: "anywhere",
});
export const diff = style({
  flexShrink: 0,
  borderRadius: 10,
  border: `1px solid ${theme.border.subtle}`,
  overflow: "hidden",
  userSelect: "text",
});
const line = style({
  display: "grid", gridTemplateColumns: "116px minmax(0, 1fr)", gap: 8, padding: "5px 10px",
  fontSize: 12, lineHeight: 1.6, fontVariantNumeric: "tabular-nums", whiteSpace: "pre-wrap", overflowWrap: "anywhere",
});
export const removed = style([line, { background: theme.danger.surface, color: theme.danger.text }]);
export const added = style([line, { background: theme.success.surface, color: theme.success.text }]);
export const changed = style({ background: "color-mix(in srgb, currentColor 16%, transparent)", borderRadius: 2, fontWeight: 700 });
