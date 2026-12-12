import { globalStyle, style } from "@vanilla-extract/css";
import { theme, windowWidth } from "../shared/theme.css";

export const body = style({
  minHeight: 0, overflowY: "auto", padding: "16px 20px", flex: 1, fontSize: 13,
  color: theme.text.primary, fontVariantNumeric: "tabular-nums",
  "@media": { [windowWidth.narrow]: { padding: "12px 16px" } },
});
export const panel = style({
  overflow: "hidden",
  border: `1px solid ${theme.border.subtle}`, borderRadius: theme.radius.medium,
  background: theme.surface.panel, minWidth: 0,
});
const action = style({
  border: 0, background: "transparent", display: "flex", minWidth: 0,
  alignItems: "center", justifyContent: "center", gap: 5, font: "inherit", color: "inherit",
  padding: 0, cursor: "pointer", borderRadius: theme.radius.small,
  selectors: {
    "&:disabled": { cursor: "default", color: theme.text.muted },
    "&:not(:disabled):hover": { background: theme.accent.surface, color: theme.accent.text },
    "&:focus-visible": { outline: `2px solid ${theme.accent.base}`, outlineOffset: -2 },
  },
});
export const table = style({ width: "100%", tableLayout: "fixed", borderCollapse: "collapse" });
globalStyle(`${table} th, ${table} td`, { textAlign: "center", fontWeight: 500, padding: 0 });
globalStyle(`${table} th:first-child`, { textAlign: "left", width: "36%", paddingLeft: 16 });
globalStyle(`${table} thead`, { background: theme.surface.canvas, color: theme.text.secondary, fontSize: 12 });
globalStyle(`${table} thead th`, { height: 38 });
globalStyle(`${table} tbody tr`, { borderTop: `1px solid ${theme.border.subtle}` });
export const direction = style({ display: "inline-flex", alignItems: "center", gap: 5, verticalAlign: "middle" });
globalStyle(`${direction} svg`, { "@media": { [windowWidth.narrow]: { display: "none" } } });
export const cached = style({ display: "block", fontSize: 11, color: theme.warning.text });
export const total = style({ height: 58 });
globalStyle(`${total} td`, { fontSize: 22 });
globalStyle(`${total} th:first-child`, { fontWeight: 600 });
export const count = style([action, {
  width: "100%", minHeight: 42, fontWeight: 600, color: theme.accent.text,
  selectors: { '&:hover': { textDecoration: "underline" }, 'td[data-removal] &': { color: theme.warning.text } },
}]);
export const blank = style({ display: "block", color: theme.text.muted, fontWeight: 400 });
globalStyle(`${total} ${blank}`, { fontSize: 14 });
export const agent = style([action, { justifyContent: "flex-start", minHeight: 42, fontWeight: 600, paddingInlineEnd: 6 }]);
globalStyle(`${agent} svg`, { color: theme.text.muted });
export const category = style({ background: theme.surface.canvas, color: theme.text.secondary, fontSize: 12 });
globalStyle(`${category} th:first-child`, { paddingLeft: 57, "@media": { [windowWidth.narrow]: { paddingLeft: 36 } } });
globalStyle(`${category} ${count}`, { minHeight: 32, fontWeight: 500 });
export const review = style({ background: theme.warning.surface, color: theme.warning.text, padding: "9px 16px", fontSize: 12 });
export const meta = style({ display: "flex", gap: 12, alignItems: "center", fontSize: 12, color: theme.text.muted, marginBlock: 8 });
export const source = style({ minWidth: 0, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" });
export const history = style([action, { marginInlineStart: "auto", flexShrink: 0, padding: "4px 6px" }]);
export const ready = style({
  display: "grid", justifyItems: "center", gap: 10, textAlign: "center", padding: "clamp(32px, 8vh, 68px) 16px",
});
export const cleanup = style([action, {
  display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto auto", borderTop: `1px solid ${theme.border.subtle}`,
  padding: "10px 4px", textAlign: "left", width: "100%", color: theme.text.secondary, fontSize: 12,
}]);
globalStyle(`${cleanup} strong`, { color: theme.accent.text, fontWeight: 500 });
