import { globalStyle, style } from "@vanilla-extract/css";
import { theme } from "../shared/theme.css";

export const project = style({
  padding: "12px 14px", border: `1px solid ${theme.border.subtle}`,
  borderRadius: theme.radius.medium, background: theme.surface.panel,
});
export const device = style({
  display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: theme.text.secondary,
});
export const commit = style({ fontSize: 11.5, color: theme.text.muted });
export const source = style({ color: theme.text.secondary, fontSize: 12, minWidth: 0, overflowWrap: "anywhere", userSelect: "text" });
export const branch = style({ minWidth: 0, maxWidth: "100%" });
export const branchName = style({ overflow: "hidden", textOverflow: "ellipsis" });
export const match = style({
  padding: "5px 8px", fontSize: 12, color: theme.success.text, background: theme.success.surface,
  borderRadius: theme.radius.small,
});

export const body = style({ overflowWrap: "anywhere", fontSize: 13 });

export const row = style({ display: "flex", alignItems: "center", gap: 4 });
export const treeLabel = style({ display: "inline-flex", marginLeft: 38, fontSize: 12, color: theme.text.secondary });
export const group = style({
  borderTop: `1px solid ${theme.border.subtle}`,
  selectors: { '&[data-child="true"]': { marginLeft: 30, borderLeft: `2px solid ${theme.border.subtle}`, paddingLeft: 8 } },
});
export const toggle = style({
  flex: 1, minWidth: 0, minHeight: 56, padding: "10px 8px", display: "flex", gap: 10, alignItems: "center",
  border: 0, color: theme.text.secondary, background: "transparent", textAlign: "left", font: "inherit", cursor: "pointer",
  selectors: { "&:hover": { background: theme.surface.hover }, '&[aria-expanded="true"]': { background: theme.surface.subtle } },
});
export const name = style({ flex: 1, minWidth: 0, display: "grid", gap: 3 });
export const count = style({ color: theme.accent.text, fontSize: 12, fontVariantNumeric: "tabular-nums" });
export const prompt = style({ padding: "8px 12px", background: theme.surface.subtle, borderRadius: theme.radius.medium });
export const detail = style({ padding: "12px 16px 16px 40px" });
globalStyle(`${name} strong, ${name} span`, { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" });
globalStyle(`${name} strong`, { fontWeight: 600, color: theme.text.primary });
globalStyle(`${name} span`, { fontSize: 12, color: theme.text.muted });

export const reviewList = style({ maxHeight: "42vh", overflowY: "auto" });
export const reviewRow = style({ display: "grid", gap: 4, padding: "10px 4px", borderTop: `1px solid ${theme.border.subtle}` });
