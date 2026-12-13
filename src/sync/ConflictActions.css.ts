import { style } from "@vanilla-extract/css";
import { theme } from "../shared/theme.css";

export const list = style({ maxHeight: "45vh", overflowY: "auto" });
export const row = style({
  display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap",
  paddingBlock: 12, borderTop: `1px solid ${theme.border.subtle}`,
});
export const copy = style({
  display: "grid", minWidth: 0, flex: "1 1 220px", gap: 4, fontSize: 12, overflowWrap: "anywhere", color: theme.text.secondary,
});
export const path = style({ fontSize: 13, color: theme.text.primary, overflowWrap: "anywhere", userSelect: "text" });
export const backups = style({ display: "grid", gap: 4, maxHeight: "16vh", overflowY: "auto" });

export const full = style({ flexBasis: "100%", minWidth: 0, display: "grid", gap: 6 });
export const diff = style({ maxHeight: "26vh", overflow: "auto", borderRadius: theme.radius.medium, userSelect: "text" });
const line = style({
  display: "grid", gridTemplateColumns: "116px minmax(0, 1fr)", gap: 8, padding: "5px 10px",
  fontSize: 12, lineHeight: 1.6, fontVariantNumeric: "tabular-nums", whiteSpace: "pre-wrap", overflowWrap: "anywhere",
});
export const removed = style([line, { background: theme.danger.surface, color: theme.danger.text }]);
export const added = style([line, { background: theme.success.surface, color: theme.success.text }]);
export const changed = style({ background: "color-mix(in srgb, currentColor 16%, transparent)", borderRadius: 2, fontWeight: 700 });
