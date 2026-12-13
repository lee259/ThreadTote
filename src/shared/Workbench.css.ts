import { globalStyle, style } from "@vanilla-extract/css";
import { theme, windowWidth } from "./theme.css";

export const workbench = style({
  flex: 1,
  minHeight: 0,
  display: "grid",
  gridTemplateColumns: "260px minmax(0, 1fr)",
  overflow: "hidden",
  "@media": {
    [windowWidth.narrow]: { gridTemplateColumns: "228px minmax(0, 1fr)" },
  },
});

export const detailPane = style({
  display: "flex", flex: 1, minHeight: 0, width: "100%", maxWidth: 960, marginInline: "auto",
});

export const singlePane = style({
  display: "flex", flex: 1, minHeight: 0, width: "100%", maxWidth: 732, marginInline: "auto",
});

export const sidebar = style({
  display: "flex",
  flexDirection: "column",
  minHeight: 0,
  background: "var(--bg-sidebar)",
  borderRight: `1px solid ${theme.border.subtle}`,
  overflow: "hidden",
});

export const footerContent = style({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  flexWrap: "wrap",
  gap: "6px 16px",
  width: "100%",
});

export const footerActions = style({
  display: "flex",
  alignItems: "center",
  gap: "var(--action-gap)",
  flexWrap: "wrap",
  marginLeft: "auto",
});

export const sectionLabel = style({
  padding: "4px 8px",
  fontSize: 11,
  fontWeight: 600,
  color: theme.text.muted,
  letterSpacing: "0.02em",
});

export const navButton = style({
  display: "flex",
  alignItems: "center",
  gap: 7,
  width: "100%",
  minHeight: "var(--control-height)",
  padding: "4px 8px",
  border: 0,
  borderRadius: theme.radius.small,
  background: "transparent",
  color: theme.text.secondary,
  font: "inherit",
  fontSize: 13,
  fontWeight: 500,
  textAlign: "left",
  cursor: "pointer",
  transition: "background-color 110ms ease, color 110ms ease",
  selectors: {
    "&:hover:not(:disabled)": {
      background: theme.surface.hover,
      color: theme.text.primary,
    },
    "&:disabled": { color: theme.text.muted, cursor: "not-allowed" },
    '&[data-active="true"]': {
      background: theme.accent.surface,
      color: theme.accent.text,
      fontWeight: 600,
    },
    "&:focus-visible": {
      outline: `2px solid ${theme.accent.base}`,
      outlineOffset: -2,
    },
  },
});

export const navIcon = style({
  flexShrink: 0,
  color: theme.text.muted,
  selectors: {
    [`${navButton}[data-active="true"] &`]: {
      color: theme.accent.base,
    },
  },
});

export const navLabel = style({
  flex: 1,
  minWidth: 0,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

export const main = style({
  flex: 1,
  minHeight: 0,
  minWidth: 0,
  display: "flex",
  flexDirection: "column",
  background: theme.surface.canvas,
  overflow: "hidden",
});

export const mainHeader = style({
  flexShrink: 0,
  padding: "14px 20px 12px",
  borderBottom: `1px solid ${theme.border.subtle}`,
  background: theme.surface.panel,
  display: "grid",
  gap: 10,
  "@media": {
    [windowWidth.compact]: { padding: "12px 16px" },
  },
});

export const mainHeaderTop = style({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 12,
  flexWrap: "wrap",
});

export const mainTitleGroup = style({
  minWidth: 0,
  flex: "1 1 200px",
});

export const mainTitle = style({
  margin: 0,
  fontSize: 20,
  overflowWrap: "anywhere",
  fontWeight: 650,
  letterSpacing: "-0.02em",
  color: theme.text.primary,
});

export const mainHeaderActions = style({
  display: "flex",
  alignItems: "center",
  gap: 8,
  flexWrap: "wrap",
  flexShrink: 0,
});

export const route = style({
  display: "grid",
  gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
  margin: 0,
  padding: "6px 9px",
  gap: 12,
  border: `1px solid ${theme.border.subtle}`,
  borderRadius: theme.radius.small,
  background: theme.surface.canvas,
});

export const routeItem = style({
  minWidth: 0,
  color: theme.text.muted,
  fontSize: 12,
});

export const routeValue = style({
  margin: 0,
  color: theme.text.primary,
  whiteSpace: "nowrap",
  textOverflow: "ellipsis",
  overflow: "hidden",
});

export const scanStatus = style({
  display: "inline-flex", alignItems: "center", gap: 6, minWidth: 0,
  fontSize: 12, color: theme.text.secondary, fontVariantNumeric: "tabular-nums",
});
export const titleLine = style({
  minHeight: "var(--control-height)",
  display: "flex", alignItems: "center", flexWrap: "wrap", gap: "3px 12px",
});

export const importPane = style({
  display: "flex", flexDirection: "column", flex: 1, minHeight: 0,
  background: theme.surface.panel, paddingTop: "clamp(12px, 3vh, 28px)",
  selectors: { '&[data-review="true"]': { paddingTop: 8 } },
});
globalStyle(`${importPane} > ${main}, ${singlePane} > ${main}`, {
  background: theme.surface.panel, width: "100%", maxWidth: 708, marginInline: "auto",
});
globalStyle(`${importPane}[data-review="true"] > ${main}`, { maxWidth: 960 });
globalStyle(`${importPane} ${mainHeader}`, { borderBottom: 0, paddingBottom: 0 });
export const importTools = style({
  display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12,
  width: "100%", maxWidth: 708, marginInline: "auto", padding: "0 20px 8px",
  "@media": { [windowWidth.compact]: { paddingInline: 16 } },
});
globalStyle(`${importPane}[data-review="true"] ${importTools}`, { maxWidth: 960 });
export const importModes = style({ display: "flex", alignItems: "center", gap: 4 });
globalStyle(`${importModes} ${navButton}`, { width: "auto", fontSize: 13, paddingInline: 12 });
globalStyle(`${importModes} ${navButton}[data-active="true"]`, { cursor: "default" });
