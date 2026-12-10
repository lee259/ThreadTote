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

export const summaryGrid = style({
  display: "grid",
  gridTemplateColumns: "repeat(4, minmax(0, 1fr))",
  gap: 10,
  "@media": {
    [windowWidth.compact]: {
      gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
    },
  },
});

export const summaryTile = style({
  display: "flex",
  flexDirection: "column",
  gap: 4,
  padding: "10px 12px",
  borderRadius: 10,
  border: `1px solid ${theme.border.subtle}`,
  background: theme.surface.panel,
  selectors: {
    "&[data-tone='warning']": {
      background: theme.warning.surface,
    },
  },
});

export const summaryLabel = style({
  fontSize: 11.5,
  fontWeight: 500,
  color: theme.text.muted,
});

export const summaryValue = style({
  fontSize: 15,
  fontWeight: 600,
  letterSpacing: "-0.015em",
  color: theme.text.primary,
  selectors: {
    "&[data-tone='warning']": {
      color: theme.warning.text,
    },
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
});

export const workspaceItem = style({
  padding: "12px 14px",
  display: "flex",
  flexDirection: "column",
  gap: 6,
  borderTop: `1px solid ${theme.border.subtle}`,
  selectors: {
    "&:first-child": { borderTop: "none" },
  },
});

export const workspaceItemHeader = style({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 8,
  flexWrap: "wrap",
});

export const workspaceItemTitle = style({
  display: "inline-flex",
  alignItems: "center",
  gap: 7,
  fontSize: 13,
  fontWeight: 600,
  color: theme.text.primary,
});

export const workspaceBranch = style({
  fontSize: 11.5,
  color: theme.text.muted,
});

export const workspaceToggleRow = style({
  display: "flex",
  alignItems: "center",
  flexWrap: "wrap",
  gap: 8,
  marginTop: 2,
});

export const workspaceToggleBtn = style({
  display: "inline-flex",
  alignItems: "center",
  gap: 5,
  padding: "3px 8px",
  borderRadius: theme.radius.small,
  border: `1px solid ${theme.border.subtle}`,
  background: theme.surface.subtle,
  color: theme.text.secondary,
  fontSize: 11.5,
  fontWeight: 500,
  cursor: "pointer",
  selectors: {
    "&:hover": {
      background: theme.surface.hover,
      color: theme.text.primary,
    },
    "&[data-tone='warning']": {
      background: theme.warning.surface,
      color: theme.warning.text,
    },
    "&:focus-visible": {
      outline: `2px solid ${theme.accent.base}`,
      outlineOffset: 1,
    },
  },
});

export const inlineFileListBox = style({
  marginTop: 4,
  borderRadius: theme.radius.small,
  border: `1px solid ${theme.border.subtle}`,
  overflow: "hidden",
});

export const categoryRow = style({
  borderTop: `1px solid ${theme.border.subtle}`,
  selectors: {
    "&:first-child": { borderTop: "none" },
  },
});

export const categoryHead = style({
  padding: "9px 14px",
  background: theme.surface.panel,
  selectors: {
    "&[data-open='true']": {
      background: theme.surface.subtle,
      borderBottom: `1px solid ${theme.border.subtle}`,
    },
  },
});

export const footerMeta = style({
  display: "inline-flex",
  alignItems: "center",
  gap: 8,
  fontSize: 12,
  color: theme.text.muted,
});

export const remoteCard = style({
  border: `1px solid ${theme.border.subtle}`,
  borderRadius: 10,
  background: theme.surface.panel,
  padding: "12px 14px",
  display: "flex",
  flexDirection: "column",
  gap: 10,
});

export const remoteCardRow = style({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 12,
  flexWrap: "wrap",
});

export const remoteCardInfo = style({
  minWidth: 0,
  flex: 1,
  display: "flex",
  flexDirection: "column",
  gap: 3,
});

export const remoteCardTitle = style({
  display: "inline-flex",
  alignItems: "center",
  gap: 7,
  fontSize: 13,
  fontWeight: 600,
  color: theme.text.primary,
  minWidth: 0,
});

export const remoteCardSubtitle = style({
  fontSize: 12,
  color: theme.text.secondary,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

export const remoteCardActions = style({
  display: "flex",
  alignItems: "center",
  gap: 8,
  flexShrink: 0,
});

export const syncBadge = style({
  marginLeft: "auto",
  display: "inline-flex",
  alignItems: "center",
  gap: 4,
  padding: "1px 7px",
  borderRadius: 999,
  fontSize: 11,
  fontWeight: 500,
  color: theme.text.muted,
  background: theme.surface.subtle,
  selectors: {
    "&[data-state='active']": {
      color: theme.accent.text,
      background: theme.accent.surface,
    },
    "&[data-state='done']": {
      color: theme.success.text,
      background: theme.success.surface,
    },
  },
});

export const sidebarSyncDone = style({
  marginLeft: "auto",
  display: "inline-flex",
  alignItems: "center",
  gap: 4,
  fontSize: 11.5,
  color: theme.success.text,
});

export const sidebarSyncActive = style({
  marginLeft: "auto",
  fontSize: 11.5,
  fontWeight: 600,
  color: theme.accent.text,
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
