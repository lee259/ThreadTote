import { globalStyle, style } from "@vanilla-extract/css";
import { theme, windowWidth } from "../shared/theme.css";

export const body = style({
  fontSize: 13,
  color: theme.text.primary,
  fontVariantNumeric: "tabular-nums",
  border: `1px solid ${theme.border.subtle}`,
  borderRadius: "var(--radius-lg)",
  background: theme.surface.panel,
  boxShadow: "var(--shadow-card)",
  overflow: "hidden",
  marginBottom: 20,
});

export const panel = style({
  overflow: "hidden",
  minWidth: 0,
});

const action = style({
  border: 0,
  background: "transparent",
  display: "flex",
  minWidth: 0,
  alignItems: "center",
  justifyContent: "center",
  gap: 5,
  font: "inherit",
  color: "inherit",
  padding: 0,
  cursor: "pointer",
  borderRadius: theme.radius.small,
  selectors: {
    "&:disabled": { cursor: "default", color: theme.text.muted },
    "&:not(:disabled):hover": { background: theme.accent.surface, color: theme.accent.text },
    "&:focus-visible": { outline: `2px solid ${theme.accent.base}`, outlineOffset: -2 },
  },
});

export const hero = style({
  display: "flex",
  alignItems: "center",
  gap: 14,
  padding: "18px 20px",
  flexWrap: "wrap",
});

export const symbol = style({
  width: 42,
  height: 42,
  display: "grid",
  placeItems: "center",
  borderRadius: 11,
  color: theme.accent.text,
  background: theme.accent.surface,
  flexShrink: 0,
});

globalStyle(`${hero} h2`, {
  fontSize: 20,
  margin: "0 0 6px",
  fontWeight: 650,
  letterSpacing: "-0.025em",
  lineHeight: 1.2,
});

export const summary = style({
  display: "flex",
  flexWrap: "wrap",
  gap: 6,
  alignItems: "center",
  fontSize: 12,
  color: theme.text.secondary,
});

globalStyle(`${summary} button`, {
  color: theme.accent.text,
  background: theme.accent.surface,
  font: "inherit",
  fontWeight: 550,
  border: 0,
  padding: "3px 10px",
  height: 24,
  borderRadius: 999,
  cursor: "pointer",
  transition: "background-color 110ms ease",
});

globalStyle(`${summary} button:hover`, {
  background: theme.surface.selected,
});

globalStyle(`${summary} > span`, {
  padding: "2px 8px",
  borderRadius: 999,
  background: theme.surface.subtle,
  color: theme.text.muted,
});

export const detailsToggle = style([action, {
  marginInlineStart: "auto",
  paddingInline: 10,
  minHeight: 28,
  fontSize: 12,
  fontWeight: 550,
  color: theme.text.secondary,
  background: theme.surface.subtle,
  border: `1px solid ${theme.border.subtle}`,
}]);

export const table = style({
  width: "100%",
  tableLayout: "fixed",
  borderCollapse: "collapse",
  borderTop: `1px solid ${theme.border.subtle}`,
});

globalStyle(`${table} th, ${table} td`, { textAlign: "center", fontWeight: 500, padding: 0 });
globalStyle(`${table} th:first-child`, { textAlign: "left", width: "44%", paddingLeft: 20 });
globalStyle(`${table} thead`, {
  color: theme.text.muted,
  fontSize: 11.5,
  background: theme.surface.subtle,
});
globalStyle(`${table} thead th`, { height: 32, fontWeight: 600 });
globalStyle(`${table} tbody tr`, { borderTop: `1px solid ${theme.border.subtle}` });

export const direction = style({ display: "inline-flex", alignItems: "center", gap: 5, verticalAlign: "middle" });
globalStyle(`${direction} svg`, { "@media": { [windowWidth.narrow]: { display: "none" } } });

export const cached = style({ display: "inline-block", fontSize: 11, color: theme.warning.text });

export const count = style([action, {
  width: "100%",
  minHeight: 40,
  fontWeight: 600,
  fontSize: 13,
  color: theme.accent.text,
  selectors: {
    "&:hover": { textDecoration: "underline" },
    'td[data-removal] &': { color: theme.warning.text },
  },
}]);

export const blank = style({ display: "block", color: theme.text.muted, fontWeight: 400, fontSize: 12.5 });

export const agent = style([action, {
  justifyContent: "flex-start",
  minHeight: 40,
  fontWeight: 600,
  fontSize: 13,
  paddingInlineEnd: 8,
}]);
globalStyle(`${agent} svg`, { color: theme.text.muted });
globalStyle(`${agent} img`, { borderRadius: 4 });

export const category = style({
  color: theme.text.secondary,
  fontSize: 12,
  background: theme.surface.subtle,
});
globalStyle(`${category} th:first-child`, {
  paddingLeft: 56,
  fontWeight: 500,
  "@media": { [windowWidth.narrow]: { paddingLeft: 38 } },
});
globalStyle(`${category} ${count}`, { minHeight: 32, fontWeight: 500, fontSize: 12 });

export const review = style({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  flexWrap: "wrap",
  gap: 8,
  borderTop: `1px solid ${theme.border.subtle}`,
  color: theme.text.secondary,
  padding: "10px 20px",
  fontSize: 12.5,
  background: theme.warning.surface,
});

export const meta = style({
  display: "flex",
  flexWrap: "wrap",
  gap: "6px 14px",
  alignItems: "center",
  fontSize: 12,
  color: theme.text.muted,
  padding: "9px 20px",
  background: theme.surface.subtle,
  borderTop: `1px solid ${theme.border.subtle}`,
});

export const source = style({
  minWidth: 0,
  whiteSpace: "nowrap",
  overflow: "hidden",
  textOverflow: "ellipsis",
});

export const history = style([action, {
  marginInlineStart: "auto",
  flexShrink: 0,
  padding: "3px 7px",
  fontSize: 12,
  color: theme.text.secondary,
}]);

export const ready = style({
  display: "grid",
  justifyItems: "center",
  gap: 8,
  textAlign: "center",
  padding: "24px 20px",
});
