import { globalStyle, style } from "@vanilla-extract/css";
import { theme, windowWidth } from "../shared/theme.css";

export const sidebarNav = style({
  flex: 1,
  minHeight: 0,
  overflowY: "auto",
  padding: "10px 8px 12px",
  display: "flex",
  flexDirection: "column",
  gap: 2,
});

export const sidebarSectionLabel = style({
  padding: "4px 8px 6px",
  fontSize: 11,
  fontWeight: 600,
  color: theme.text.muted,
});

export const sidebarNavBtn = style({
  width: "100%",
  display: "flex",
  alignItems: "center",
  gap: 8,
  padding: "7px 8px",
  border: "none",
  borderRadius: theme.radius.small,
  background: "transparent",
  color: theme.text.secondary,
  fontSize: 12.5,
  fontWeight: 500,
  textAlign: "left",
  cursor: "pointer",
  selectors: {
    "&:hover": {
      background: theme.surface.hover,
      color: theme.text.primary,
    },
    "&[data-active='true']": {
      background: theme.surface.selected,
      color: theme.text.primary,
      fontWeight: 600,
    },
  },
});

export const sidebarNavCount = style({
  marginLeft: "auto",
  fontSize: 11.5,
  color: theme.text.muted,
});

export const mainPane = style({
  flex: 1,
  minWidth: 0,
  minHeight: 0,
  display: "flex",
  flexDirection: "column",
  background: theme.surface.canvas,
});

export const mainHeader = style({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 12,
  padding: "16px 24px 14px",
  borderBottom: `1px solid ${theme.border.subtle}`,
  background: theme.surface.canvas,
  flexShrink: 0,
  "@media": {
    [windowWidth.compact]: { padding: "14px 16px 12px" },
  },
});

export const headerTitleGroup = style({
  minWidth: 0,
  display: "flex",
  flexDirection: "column",
  gap: 2,
});

export const reviewBody = style({
  flex: 1,
  minHeight: 0,
  overflowY: "auto",
  padding: "18px 24px 28px",
  display: "flex",
  flexDirection: "column",
  gap: 18,
  scrollbarWidth: "thin",
  "@media": {
    [windowWidth.compact]: { padding: "16px 16px 24px" },
  },
});

export const providerSection = style({
  display: "flex",
  flexDirection: "column",
  gap: 10,
});

export const providerHeader = style({
  display: "flex",
  alignItems: "center",
  gap: 8,
  padding: "0 2px",
});

export const providerTitle = style({
  margin: 0,
  fontSize: 13.5,
  fontWeight: 600,
  color: theme.text.primary,
});

export const providerMeta = style({
  fontSize: 12,
  color: theme.text.muted,
});

export const card = style({
  border: `1px solid ${theme.border.subtle}`,
  borderRadius: 10,
  background: theme.surface.panel,
  overflow: "hidden",
});

export const reviewAttention = style({
  display: "flex",
  flexDirection: "column",
  gap: 8,
});

export const reviewGroupHead = style({
  padding: "10px 14px",
  background: theme.surface.panel,
  selectors: {
    "&[data-open='true']": {
      background: theme.surface.subtle,
      borderBottom: `1px solid ${theme.border.subtle}`,
    },
  },
});

export const reviewGroupTitle = style({
  display: "flex",
  alignItems: "center",
  gap: 8,
});

export const dependencyBody = style({
  padding: "10px 14px 12px",
});

export const projectBlock = style({
  padding: "12px 14px",
  display: "flex",
  flexDirection: "column",
  gap: 4,
});

export const reviewProjectHead = style({
  display: "flex",
  alignItems: "center",
  gap: 7,
  fontSize: 13,
  fontWeight: 600,
  color: theme.text.primary,
});

export const reviewProjectPath = style({
  fontSize: 12,
  color: theme.text.secondary,
  overflowWrap: "anywhere",
});

export const suggestedActions = style({
  display: "flex",
  flexWrap: "wrap",
  gap: 6,
});

export const projectActionLabel = style({
  minWidth: 0,
  overflow: "hidden",
  textOverflow: "ellipsis",
});

export const workspaceDisclosure = style({
  display: "block",
  borderTop: `1px solid ${theme.border.subtle}`,
});

export const workspaceSummary = style({
  display: "flex",
  alignItems: "center",
  gap: 6,
  padding: "10px 14px",
  background: theme.surface.subtle,
  fontSize: 12.5,
  fontWeight: 500,
  color: theme.text.secondary,
  cursor: "pointer",
  listStyle: "none",
  selectors: {
    "&::-webkit-details-marker": { display: "none" },
    "&:hover": { color: theme.text.primary },
    "&:focus-visible": {
      outline: `2px solid ${theme.accent.base}`,
      outlineOffset: -2,
    },
  },
});

export const workspaceChevron = style({
  flexShrink: 0,
  color: theme.text.muted,
  selectors: {
    [`${workspaceDisclosure}[open] > ${workspaceSummary} > &`]: {
      transform: "rotate(90deg)",
    },
  },
});

export const workspaceList = style({
  display: "flex",
  flexDirection: "column",
  borderTop: `1px solid ${theme.border.subtle}`,
});

export const workspaceItem = style({
  padding: "10px 14px",
  display: "flex",
  flexDirection: "column",
  gap: 6,
  borderTop: `1px solid ${theme.border.subtle}`,
  selectors: {
    "&:first-child": { borderTop: "none" },
  },
});

export const workspaceItemTitle = style({
  fontSize: 12.5,
  fontWeight: 600,
  color: theme.text.primary,
});

export const footerContent = style({
  width: "100%",
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 12,
});

export const footerMeta = style({
  display: "inline-flex",
  alignItems: "center",
  gap: 8,
  fontSize: 12,
  color: theme.text.muted,
});

export const footerActions = style({
  display: "flex",
  alignItems: "center",
  gap: 8,
});

globalStyle(`${headerTitleGroup} h1`, {
  margin: 0,
  fontSize: 16,
  fontWeight: 600,
  letterSpacing: "-0.015em",
  color: theme.text.primary,
});

globalStyle(`${reviewGroupTitle} h3`, {
  margin: 0,
  fontSize: 12.5,
  fontWeight: 600,
  color: theme.text.primary,
});

globalStyle(`${card} .mono-file-list`, {
  maxHeight: 220,
  overflowY: "auto",
  borderRadius: 0,
  border: 0,
  margin: 0,
  scrollbarWidth: "thin",
});

globalStyle(`${card} .disclosure-btn`, {
  width: "100%",
  padding: 0,
  fontSize: 12.5,
});

globalStyle(`${dependencyBody} > section`, {
  border: 0,
  padding: 0,
  margin: 0,
});
