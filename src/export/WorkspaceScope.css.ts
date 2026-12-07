import { style } from "@vanilla-extract/css";
import { theme, windowWidth } from "../shared/theme.css";

export const headLeft = style({
  display: "flex",
  alignItems: "center",
  gap: 10,
  minWidth: 0,
});

export const headControls = style({
  display: "flex",
  alignItems: "center",
  gap: 8,
  flexWrap: "wrap",
});

export const search = style({
  width: 220,
  maxWidth: "100%",
  "@media": {
    [windowWidth.compact]: { width: 160 },
  },
});

export const filter = style({ width: 126 });

export const workbench = style({
  flex: 1,
  minHeight: 0,
  display: "grid",
  gridTemplateColumns: "248px minmax(0, 1fr)",
  overflow: "hidden",
  "@media": {
    [windowWidth.narrow]: { gridTemplateColumns: "212px minmax(0, 1fr)" },
    [windowWidth.compact]: {
      gridTemplateColumns: "minmax(0, 1fr)",
      gridTemplateRows: "auto minmax(0, 1fr)",
    },
  },
});

export const sidebar = style({
  display: "flex",
  flexDirection: "column",
  minHeight: 0,
  background: "var(--bg-sidebar)",
  borderRight: `1px solid ${theme.border.subtle}`,
  overflow: "hidden",
  "@media": {
    [windowWidth.compact]: {
      borderRight: 0,
      borderBottom: `1px solid ${theme.border.subtle}`,
      maxHeight: 220,
    },
  },
});

export const sidebarSearch = style({
  padding: "10px 8px 4px",
  flexShrink: 0,
});

export const agentPanel = style({
  padding: "6px 8px 8px",
  borderBottom: `1px solid ${theme.border.subtle}`,
  display: "grid",
  gap: 4,
  flexShrink: 0,
});

export const agentPanelHead = style({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 6,
  padding: "0 4px 2px",
  fontSize: 11,
  fontWeight: 600,
  color: theme.text.muted,
});

export const agentPanelActions = style({
  display: "flex",
  alignItems: "center",
  gap: 2,
});

export const agentRow = style({
  display: "flex",
  alignItems: "center",
  gap: 6,
  padding: "3px 6px",
  border: "1px solid transparent",
  borderRadius: theme.radius.small,
  transition: "background-color 110ms ease, border-color 110ms ease",
  selectors: {
    "&:hover": { background: theme.surface.hover },
    '&[data-active="true"]': {
      background: theme.surface.panel,
      borderColor: theme.border.subtle,
      boxShadow: "var(--shadow-card)",
    },
  },
});

export const agentFilterBtn = style({
  display: "flex",
  alignItems: "center",
  gap: 7,
  flex: 1,
  minWidth: 0,
  height: 24,
  padding: 0,
  border: 0,
  background: "transparent",
  color: theme.text.primary,
  font: "inherit",
  fontSize: 12.5,
  fontWeight: 500,
  textAlign: "left",
  cursor: "pointer",
  selectors: {
    "&:focus-visible": {
      outline: `2px solid ${theme.accent.base}`,
      outlineOffset: 2,
      borderRadius: 4,
    },
  },
});

export const agentLogo = style({
  flexShrink: 0,
  borderRadius: 4,
});

export const agentCount = style({
  marginInlineStart: "auto",
  fontSize: 11,
  fontVariantNumeric: "tabular-nums",
  color: theme.text.muted,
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
  gap: 8,
  flexWrap: "wrap",
  marginLeft: "auto",
});

export const sidebarTabs = style({
  position: "relative",
  display: "grid",
  gridTemplateColumns: "1fr 1fr",
  gap: 2,
  margin: "10px 8px 6px",
  padding: 2,
  borderRadius: theme.radius.small,
  background: theme.surface.hover,
  border: `1px solid ${theme.border.subtle}`,
  flexShrink: 0,
});

export const sidebarTabIndicator = style({
  position: "absolute",
  top: 2,
  bottom: 2,
  left: 2,
  width: "calc(50% - 3px)",
  borderRadius: 4,
  background: theme.surface.panel,
  boxShadow: "var(--shadow-card)",
  transition: "transform 180ms cubic-bezier(0.2, 0.8, 0.2, 1)",
  pointerEvents: "none",
  selectors: {
    '&[data-tab="global"]': {
      transform: "translateX(calc(100% + 2px))",
    },
  },
});

export const sidebarTab = style({
  position: "relative",
  zIndex: 1,
  height: 26,
  padding: "0 6px",
  border: 0,
  borderRadius: 4,
  background: "transparent",
  color: theme.text.secondary,
  font: "inherit",
  fontSize: 12,
  fontWeight: 500,
  whiteSpace: "nowrap",
  overflow: "hidden",
  textOverflow: "ellipsis",
  cursor: "pointer",
  transition: "color 140ms ease",
  selectors: {
    "&:hover": { color: theme.text.primary },
    '&[data-active="true"]': {
      color: theme.text.primary,
      fontWeight: 600,
    },
    "&:focus-visible": {
      outline: `2px solid ${theme.accent.base}`,
      outlineOffset: -2,
    },
  },
});

export const sidebarScroll = style({
  flex: 1,
  minHeight: 0,
  overflowY: "auto",
  padding: "4px 8px 10px",
  display: "flex",
  flexDirection: "column",
  gap: 10,
  scrollbarWidth: "thin",
});

export const sidebarSection = style({
  display: "flex",
  flexDirection: "column",
  gap: 1,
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
  minHeight: 30,
  padding: "4px 8px",
  border: "1px solid transparent",
  borderRadius: theme.radius.small,
  background: "transparent",
  color: theme.text.secondary,
  font: "inherit",
  fontSize: 12.5,
  fontWeight: 500,
  textAlign: "left",
  cursor: "pointer",
  transition: "background-color 110ms ease, color 110ms ease, border-color 110ms ease",
  selectors: {
    "&:hover": {
      background: theme.surface.hover,
      color: theme.text.primary,
    },
    '&[data-active="true"]': {
      background: theme.surface.panel,
      borderColor: theme.border.subtle,
      color: theme.text.primary,
      fontWeight: 600,
      boxShadow: "var(--shadow-card)",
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

export const navCount = style({
  flexShrink: 0,
  fontSize: 11,
  fontVariantNumeric: "tabular-nums",
  color: theme.text.muted,
  selectors: {
    '&[data-partial="true"]': {
      color: theme.accent.text,
      fontWeight: 600,
    },
  },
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
  alignItems: "flex-start",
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
  fontSize: 14.5,
  fontWeight: 650,
  letterSpacing: "-0.015em",
  color: theme.text.primary,
});

export const mainPath = style({
  margin: "2px 0 0",
  fontSize: 11.5,
  color: theme.text.muted,
  overflowWrap: "anywhere",
});

export const mainHeaderActions = style({
  display: "flex",
  alignItems: "center",
  gap: 8,
  flexWrap: "wrap",
  flexShrink: 0,
});

export const mainSearch = style({
  width: 196,
  maxWidth: "100%",
  "@media": {
    [windowWidth.compact]: { width: 156 },
  },
});

export const workspaceBar = style({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 10,
  flexWrap: "wrap",
  padding: "8px 10px",
  borderRadius: theme.radius.small,
  background: theme.surface.subtle,
  border: `1px solid ${theme.border.subtle}`,
});

export const mainScroll = style({
  flex: 1,
  minHeight: 0,
  overflowY: "auto",
  padding: "14px 20px 20px",
  display: "flex",
  flexDirection: "column",
  gap: 10,
  scrollbarWidth: "thin",
  "@media": {
    [windowWidth.compact]: { padding: "12px 16px 16px" },
  },
});

export const notice = style({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  flexWrap: "wrap",
  gap: 8,
  padding: "8px 12px",
  margin: 0,
  fontSize: 12,
  color: theme.warning.text,
  background: theme.warning.surface,
  borderRadius: theme.radius.small,
});

export const listCard = style({
  flexShrink: 0,
  border: `1px solid ${theme.border.subtle}`,
  borderRadius: theme.radius.medium,
  background: theme.surface.panel,
  overflow: "hidden",
});

export const items = style({
  padding: 0,
  margin: 0,
  listStyle: "none",
});

export const itemRow = style({
  display: "flex",
  alignItems: "center",
  gap: 10,
  padding: "8px 12px",
  transition: "background-color 100ms ease",
  selectors: {
    "& + &": { borderTop: `1px solid ${theme.border.subtle}` },
    "&:hover": { background: theme.surface.subtle },
  },
});

export const itemCheckbox = {
  root: style({ flex: 1, minWidth: 0 }),
  body: style({ alignItems: "flex-start" }),
  inner: style({ marginTop: 2 }),
  labelWrapper: style({ flex: 1, minWidth: 0 }),
  label: style({ display: "block", width: "100%", paddingInlineStart: 10, cursor: "pointer" }),
};

export const itemTitle = style({
  display: "block",
  fontSize: 13,
  fontWeight: 500,
  color: theme.text.primary,
  overflowWrap: "anywhere",
});

export const itemMeta = style({
  display: "flex",
  alignItems: "center",
  flexWrap: "wrap",
  gap: "4px 8px",
  marginTop: 2,
  minWidth: 0,
  fontSize: 11.5,
  color: theme.text.muted,
});

export const itemSubpath = style({
  minWidth: 0,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
  maxWidth: "100%",
});

export const warning = style({
  color: theme.warning.text,
  fontSize: 11,
  fontWeight: 500,
});

export const previewBtn = style({
  flexShrink: 0,
  opacity: 0.4,
  transition: "opacity 120ms ease",
  selectors: {
    [`${itemRow}:hover &, ${itemRow}:focus-within &, &:focus-visible`]: {
      opacity: 1,
    },
  },
});

export const emptyState = style({
  display: "grid",
  justifyItems: "center",
  gap: 6,
  padding: "48px 20px",
  textAlign: "center",
  color: theme.text.muted,
});

export const optionsStack = style({
  display: "grid",
  gap: 12,
});

export const encryptBlock = style({
  display: "flex",
  flexDirection: "column",
  gap: 8,
});

export const optionsCard = style({
  display: "grid",
  gap: 12,
  padding: 14,
  border: `1px solid ${theme.border.subtle}`,
  borderRadius: theme.radius.medium,
  background: theme.surface.panel,
});

export const optionsCardHead = style({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 8,
});

export const optionsTitle = style({
  margin: 0,
  fontSize: 13.5,
  fontWeight: 650,
  letterSpacing: "-0.01em",
  color: theme.text.primary,
});

export const optionsProjectsDisclosure = style({
  display: "grid",
  gap: 6,
});

export const optionsProjectsSummary = style({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 8,
  fontSize: 12,
  fontWeight: 600,
  color: theme.text.secondary,
  cursor: "pointer",
  listStyle: "none",
  selectors: {
    "&::-webkit-details-marker": { display: "none" },
    "&:focus-visible": {
      outline: `2px solid ${theme.accent.base}`,
      outlineOffset: 2,
      borderRadius: theme.radius.small,
    },
  },
});

export const optionsProjectsSummaryLabel = style({
  display: "inline-flex",
  alignItems: "center",
  gap: 4,
});

export const optionsProjectsChevron = style({
  flexShrink: 0,
  color: theme.text.muted,
  transition: "transform 120ms ease",
  selectors: {
    [`${optionsProjectsDisclosure}[open] > ${optionsProjectsSummary} &`]: {
      transform: "rotate(90deg)",
    },
  },
});

export const optionsGroup = style({
  display: "grid",
  gap: 8,
});

export const optionsDivider = style({
  display: "grid",
  gap: 6,
  paddingTop: 10,
  borderTop: `1px solid ${theme.border.subtle}`,
});

export const optionsSubhead = style({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 8,
  fontSize: 12,
  fontWeight: 600,
  color: theme.text.secondary,
});

export const optionsList = style({
  margin: 0,
  padding: 0,
  listStyle: "none",
  display: "grid",
  gap: 6,
});

export const optionsListItem = style({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 8,
  padding: "6px 8px",
  borderRadius: theme.radius.small,
  background: theme.surface.subtle,
});

export const optionsPathCopy = style({
  display: "grid",
  gap: 1,
  minWidth: 0,
  fontSize: 12.5,
});
