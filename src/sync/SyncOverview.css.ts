import { style } from "@vanilla-extract/css";
import { theme, windowWidth } from "../shared/theme.css";

export const body = style({
  minHeight: 0, overflowY: "auto", padding: "16px 20px", flex: 1, fontSize: 13,
  color: theme.text.primary, fontVariantNumeric: "tabular-nums",
  "@media": { [windowWidth.narrow]: { padding: "12px 16px" } },
});
export const columns = style({
  display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(40%, 1fr))", gap: 16,
  "@media": { [windowWidth.narrow]: { gap: 10 } },
});
const panel = style({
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
export const heading = style([action, panel, {
  display: "grid", gridTemplateColumns: "minmax(0,1fr) auto", gap: "6px 4px",
  border: `1px solid ${theme.border.subtle}`, background: theme.surface.canvas,
  selectors: { "&:not(:disabled):hover": { borderColor: theme.accent.base } },
  padding: "14px 16px", textAlign: "start",
  "@media": { [windowWidth.narrow]: { padding: "9px 11px", gap: "3px 6px" } },
}]);
export const direction = style({
  display: "flex", alignItems: "center", gap: 8, fontWeight: 600, fontSize: 14, color: theme.text.primary,
  "@media": { [windowWidth.narrow]: { fontSize: 13, gap: 6 } },
});
export const summary = style({
  display: "flex", alignItems: "center", gap: 10, gridColumn: "1 / -1", minWidth: 0,
});
export const total = style({
  fontSize: 26, lineHeight: 1.25, fontWeight: 650, letterSpacing: "-0.025em",
  "@media": { [windowWidth.narrow]: { fontSize: 22 } },
});
export const description = style({
  fontSize: 12, color: theme.text.secondary,
  overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis",
});
export const subheading = style({
  display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap",
  margin: "18px 0 8px", minHeight: 24,
  "@media": { [windowWidth.narrow]: { margin: "9px 0 5px" } },
});
export const history = style([action, { padding: "3px 5px", fontSize: 12, color: theme.text.secondary }]);
export const section = style([panel, { overflow: "hidden" }]);
export const row = style({
  display: "grid", gridTemplateColumns: "minmax(0, 1fr) repeat(2, 22%)", alignItems: "stretch",
  padding: "0 6px 0 14px", minHeight: 36,
  selectors: {
    "&:first-child": { background: theme.surface.canvas, minHeight: 44 },
    "& + &": { borderTop: `1px solid ${theme.border.subtle}` },
    "&:hover, &:focus-within": { background: theme.surface.subtle },
  },
  "@media": { [windowWidth.narrow]: { padding: "0 3px 0 9px", minHeight: 29, fontSize: 12 } },
});
export const agent = style({ display: "flex", alignItems: "center", gap: 6, fontWeight: 600 });
export const category = style({ alignSelf: "center", color: theme.text.secondary });
export const count = style([action, { fontWeight: 500, selectors: { "&:hover": { textDecoration: "underline" } } }]);
export const agentCount = style([action, {
  color: theme.accent.text, flexWrap: "wrap", gap: "0 5px",
  "@media": { [windowWidth.narrow]: { flexDirection: "column", gap: 1 } },
}]);
export const blank = style({ placeSelf: "center", color: theme.text.muted });
export const removals = style([action, { marginTop: 12, padding: "8px 12px", color: theme.warning.text, background: theme.warning.surface }]);
export const note = style({ margin: "10px 0 0", color: theme.text.muted, fontSize: 12, lineHeight: 1.5 });
export const ready = style({
  display: "grid", justifyItems: "center", gap: 10, textAlign: "center", padding: "clamp(32px, 10vh, 88px) 16px",
});
export const peers = style({ overflowWrap: "anywhere", fontSize: 12, color: theme.text.secondary });

export const cleanup = style([action, {
  display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto auto",
  marginTop: 10, padding: "8px 12px", textAlign: "left", width: "100%",
  background: theme.accent.surface, color: theme.accent.text, fontSize: 12,
  selectors: { "&:not(:disabled):hover": { background: theme.surface.selected } },
}]);
