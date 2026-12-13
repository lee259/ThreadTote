import { globalStyle, style } from "@vanilla-extract/css";
import { theme, windowWidth } from "../shared/theme.css";

export const body = style({
  fontSize: 13, color: theme.text.primary, fontVariantNumeric: "tabular-nums",
});
export const panel = style({
  overflow: "hidden",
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
globalStyle(`${table} thead`, { color: theme.text.secondary, fontSize: 12 });
globalStyle(`${table} thead th`, { height: 38 });
globalStyle(`${table} tbody tr`, { borderTop: `1px solid ${theme.border.subtle}` });
export const direction = style({ display: "inline-flex", alignItems: "center", gap: 5, verticalAlign: "middle" });
globalStyle(`${direction} svg`, { "@media": { [windowWidth.narrow]: { display: "none" } } });
export const cached = style({ display: "block", fontSize: 11, color: theme.warning.text });
export const count = style([action, {
  width: "100%", minHeight: 52, fontWeight: 600, color: theme.accent.text,
  selectors: { '&:hover': { textDecoration: "underline" }, 'td[data-removal] &': { color: theme.warning.text } },
}]);
export const blank = style({ display: "block", color: theme.text.muted, fontWeight: 400 });
export const agent = style([action, { justifyContent: "flex-start", minHeight: 52, fontWeight: 600, paddingInlineEnd: 6 }]);
globalStyle(`${agent} svg`, { color: theme.text.muted });
export const category = style({ color: theme.text.secondary, fontSize: 12 });
globalStyle(`${category} th:first-child`, { paddingLeft: 57, "@media": { [windowWidth.narrow]: { paddingLeft: 36 } } });
globalStyle(`${category} ${count}`, { minHeight: 32, fontWeight: 500 });
export const review = style({
  display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8,
  borderTop: `1px solid ${theme.border.subtle}`, color: theme.text.secondary, paddingBlock: 10, fontSize: 13,
});
export const detailsToggle = style([action, {
  marginInlineStart: "auto", paddingInline: 8, minHeight: "var(--control-height)", color: theme.text.secondary,
}]);
export const meta = style({ display: "flex", gap: 12, alignItems: "center", fontSize: 12, color: theme.text.muted, marginBlock: 8 });
export const source = style({ minWidth: 0, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" });
export const history = style([action, { marginInlineStart: "auto", flexShrink: 0, padding: "4px 6px" }]);
export const ready = style({
  display: "grid", justifyItems: "center", gap: 10, textAlign: "center", padding: "10px 16px",
});
export const hero = style({ display: "flex", alignItems: "center", gap: 16, margin: "0 0 8px", flexWrap: "wrap" });
export const symbol = style({ width: 44, height: 44, display: "grid", placeItems: "center", borderRadius: 12, color: theme.accent.text, background: theme.accent.surface });
globalStyle(`${hero} h2`, { fontSize: 22, margin: 0, fontWeight: 600, letterSpacing: "-0.02em" });
export const summary = style({ display: "flex", flexWrap: "wrap", gap: "4px 16px", alignItems: "center", fontSize: 13, color: theme.text.secondary, minHeight: 30 });
globalStyle(`${summary} button`, { color: "inherit", background: "none", font: "inherit", border: 0, padding: 0, height: 30, cursor: "pointer" });
globalStyle(`${summary} button:hover`, { color: theme.accent.text, textDecoration: "underline" });
