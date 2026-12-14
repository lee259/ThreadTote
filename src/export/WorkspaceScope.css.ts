import { globalStyle, keyframes, style } from "@vanilla-extract/css";
import { theme, windowWidth } from "../shared/theme.css";

export {
  workbench,
  sidebar,
  footerContent,
  footerActions,
  sectionLabel,
  navButton,
  navIcon,
  navLabel,
  titleLine,
  main,
  mainHeader,
  mainHeaderTop,
  mainTitleGroup,
  mainTitle,
  mainHeaderActions,
} from "../shared/Workbench.css";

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

export const sidebarSearch = style({
  padding: "10px 8px 4px",
  flexShrink: 0,
});

export const agentPanel = style({
  padding: "12px 12px 12px",
  borderBottom: `1px solid ${theme.border.subtle}`,
  display: "grid",
  gridTemplateColumns: "minmax(0, 1fr)",
  minWidth: 0,
  gap: 5,
  flexShrink: 0,
});

export const agentPanelHead = style({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 6,
  padding: "0 6px 2px",
  fontSize: 11,
  fontWeight: 600,
  letterSpacing: "0.02em",
  color: theme.text.muted,
  whiteSpace: "nowrap",
});

export const agentPanelActions = style({
  display: "flex",
  alignItems: "center",
  gap: 2,
});

export const agentRow = style({
  display: "flex",
  alignItems: "center",
  minWidth: 0,
  gap: 8,
  padding: "1px 8px",
  borderRadius: theme.radius.small,
  transition: "background-color 110ms ease",
  selectors: {
    "&:hover": { background: theme.surface.hover },
    '&[data-active="true"]': {
      background: theme.accent.surface,
    },
  },
});

export const agentFilterBtn = style({
  display: "flex",
  alignItems: "center",
  gap: 6,
  flex: 1,
  minWidth: 0,
  height: "var(--control-height)",
  padding: 0,
  border: 0,
  background: "transparent",
  color: theme.text.primary,
  font: "inherit",
  fontSize: 12.5,
  fontWeight: 500,
  textAlign: "left",
  whiteSpace: "nowrap",
  cursor: "pointer",
  selectors: {
    "&:focus-visible": {
      outline: `2px solid ${theme.accent.base}`,
      outlineOffset: 2,
      borderRadius: 4,
    },
  },
});

globalStyle(`${agentFilterBtn} > span:first-of-type`, {
  minWidth: 0,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

export const agentLogo = style({
  flexShrink: 0,
  borderRadius: 4,
});

export const agentCount = style({
  marginInlineStart: "auto",
  flexShrink: 0,
  whiteSpace: "nowrap",
  fontSize: 11,
  fontVariantNumeric: "tabular-nums",
  color: theme.text.muted,
});

export const agentCountFull = style({
  "@media": {
    "(max-width: 1040px)": { display: "none" },
  },
});

export const agentCountCompact = style({
  display: "none",
  "@media": {
    "(max-width: 1040px)": { display: "inline" },
  },
});

export const sidebarTabs = style({
  position: "relative",
  display: "grid",
  gridTemplateColumns: "1fr 1fr",
  padding: "0 12px",
  borderBottom: `1px solid ${theme.border.subtle}`,
  flexShrink: 0,
});

export const sidebarTabIndicator = style({
  position: "absolute",
  bottom: 0,
  left: 20,
  width: "calc(50% - 28px)",
  height: 2,
  borderRadius: 1,
  background: theme.accent.base,
  transition: "transform 180ms cubic-bezier(0.2, 0.8, 0.2, 1)",
  pointerEvents: "none",
  selectors: {
    '&[data-tab="global"]': {
      transform: "translateX(calc(100% + 16px))",
    },
  },
});

export const sidebarTab = style({
  position: "relative",
  zIndex: 1,
  height: 34,
  padding: "0 6px",
  border: 0,
  borderRadius: 4,
  background: "transparent",
  color: theme.text.muted,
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
  padding: "8px 12px 12px",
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

export const scopeMain = style({
  flex: 1,
  minHeight: 0,
  minWidth: 0,
  display: "flex",
  flexDirection: "column",
  background: theme.surface.panel,
  overflow: "hidden",
});

export const mainPath = style({
  margin: "2px 0 0",
  fontSize: 11.5,
  color: theme.text.muted,
  whiteSpace: "nowrap",
  overflow: "hidden",
  textOverflow: "ellipsis",
});

export const mainSearch = style({
  width: 196,
  flex: "1 1 150px",
  minWidth: 0,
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
  padding: "6px 10px",
  borderRadius: theme.radius.small,
  background: theme.surface.subtle,
});

export const mainScroll = style({
  flex: 1,
  minHeight: 0,
  overflowY: "auto",
  padding: "14px 20px 20px",
  display: "flex",
  flexDirection: "column",
  gap: 12,
  scrollbarWidth: "thin",
  "@media": {
    [windowWidth.compact]: { padding: "12px 16px 16px" },
  },
});

export const optionsScroll = style({
  flex: 1,
  minHeight: 0,
  overflowY: "auto",
  padding: "20px 24px 28px",
  display: "flex",
  flexDirection: "column",
  background: theme.surface.panel,
  scrollbarWidth: "thin",
  "@media": {
    [windowWidth.compact]: { padding: "14px 16px 20px" },
  },
});

export const notice = style({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  flexWrap: "wrap",
  gap: 8,
  padding: "9px 12px",
  margin: 0,
  fontSize: 12,
  color: theme.warning.text,
  background: theme.warning.surface,
  borderRadius: 8,
});

export const listCard = style({
  flexShrink: 0,
  background: theme.surface.panel,
  border: `1px solid ${theme.border.subtle}`,
  borderRadius: 10,
  boxShadow: "var(--shadow-card)",
  overflow: "hidden",
});

export const sectionPills = style({
  display: "flex",
  alignItems: "center",
  gap: 6,
  flexWrap: "wrap",
});

export const sectionPill = style({
  display: "inline-flex",
  alignItems: "center",
  gap: 5,
  padding: "3px 9px",
  border: `1px solid ${theme.border.subtle}`,
  borderRadius: 999,
  background: "transparent",
  color: theme.text.secondary,
  fontSize: 11.5,
  fontWeight: 500,
  lineHeight: 1.4,
  cursor: "pointer",
  transition: "background-color 100ms ease, border-color 100ms ease, color 100ms ease",
  ":hover": {
    background: theme.surface.hover,
    color: theme.text.primary,
  },
  ":focus-visible": {
    outline: `2px solid ${theme.accent.base}`,
    outlineOffset: 1,
  },
  selectors: {
    "&[data-active='true']": {
      background: theme.accent.surface,
      borderColor: theme.accent.surface,
      color: theme.accent.text,
      fontWeight: 600,
    },
  },
});

export const sectionPillCount = style({
  fontSize: 11,
  color: "inherit",
  fontVariantNumeric: "tabular-nums",
});

export const linkedSession = style({
  maxWidth: 220,
  overflow: "hidden",
  whiteSpace: "nowrap",
  textOverflow: "ellipsis",
  color: theme.text.muted,
});

const skeletonShimmer = keyframes({
  "0%, 100%": { opacity: 0.48 },
  "50%": { opacity: 0.92 },
});

const skeletonBase = style({
  background: theme.surface.subtle,
  borderRadius: theme.radius.small,
  animation: `${skeletonShimmer} 1.4s ease-in-out infinite`,
  "@media": {
    "(prefers-reduced-motion: reduce)": {
      animation: "none",
      opacity: 0.72,
    },
  },
});

export const skeletonNavRow = style({
  display: "flex",
  alignItems: "center",
  gap: 8,
  height: 30,
  padding: "0 8px",
});

export const skeletonIcon = style([skeletonBase, {
  width: 14,
  height: 14,
  flexShrink: 0,
}]);

export const skeletonBar = style([skeletonBase, {
  height: 12,
}]);

export const skeletonCount = style([skeletonBase, {
  width: 22,
  height: 11,
  marginLeft: "auto",
  flexShrink: 0,
}]);

export const skeletonRow = style({
  display: "flex",
  alignItems: "center",
  gap: 10,
  padding: "11px 20px",
  borderBottom: `1px solid ${theme.border.subtle}`,
  "@media": {
    [windowWidth.compact]: { padding: "10px 16px" },
  },
});

export const skeletonCheck = style([skeletonBase, {
  width: 16,
  height: 16,
  flexShrink: 0,
}]);

export const skeletonRowBody = style({
  display: "flex",
  flexDirection: "column",
  gap: 6,
  flex: 1,
  minWidth: 0,
});

export const skeletonAction = style([skeletonBase, {
  width: 40,
  height: 20,
  flexShrink: 0,
}]);

export const items = style({
  padding: 0,
  margin: 0,
  listStyle: "none",
});

export const childGroup = style({ marginInlineStart: 12, borderLeft: `1px solid ${theme.border.subtle}`, paddingInlineStart: 4 });

export const itemRow = style({
  display: "flex",
  alignItems: "center",
  gap: 8,
  padding: "10px 14px",
  borderBottom: `1px solid ${theme.border.subtle}`,
  transition: "background-color 100ms ease",
  selectors: {
    "&:last-child": { borderBottom: 0 },
    "&:hover, &:focus-within": { background: theme.surface.subtle },
  },
  "@media": {
    [windowWidth.compact]: { padding: "9px 12px" },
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
  display: "-webkit-box", WebkitBoxOrient: "vertical", WebkitLineClamp: 2, overflow: "hidden",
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
  color: theme.text.secondary,
  selectors: {
    [`${itemRow}:hover &, ${itemRow}:focus-within &, &:focus-visible`]: {
      color: theme.accent.text,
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
  gap: 22,
  maxWidth: 680,
  width: "100%",
});

export const optionsSection = style({
  display: "grid",
  gap: 8,
});

export const encryptBlock = style({
  display: "flex",
  flexDirection: "column",
  gap: 8,
});

export const optionsCard = style({
  display: "grid",
  gap: 12,
  padding: "14px 16px",
  border: `1px solid ${theme.border.subtle}`,
  borderRadius: theme.radius.medium,
  background: theme.surface.subtle,
});

export const optionsCardHead = style({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 8,
  paddingInline: 2,
});

export const optionsTitle = style({
  margin: 0,
  fontSize: 13,
  fontWeight: 600,
  letterSpacing: "-0.01em",
  color: theme.text.primary,
});

export const optionsHint = style({
  margin: 0,
  paddingInlineStart: 24,
  fontSize: 12,
  lineHeight: 1.5,
  color: theme.text.muted,
});

export const optionsProjectsDisclosure = style({
  display: "grid",
  gap: 6,
});

export const optionsProjectsSummary = style({
  minHeight: "var(--control-height)",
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
  borderTop: `1px solid ${theme.border.subtle}`,
});

export const optionsListItem = style({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 10,
  padding: "7px 2px",
  selectors: {
    "& + &": { borderTop: `1px solid ${theme.border.subtle}` },
  },
});

export const optionsPathCopy = style({
  display: "grid",
  gap: 1,
  minWidth: 0,
  fontSize: 12.5,
});

export const syncPreviewEmpty = style({ margin: "8px 16px", color: theme.text.muted, fontSize: 12 });

export const readOnlyItem = style({
  flex: 1,
  minWidth: 0,
});

export const scopeShell = style({ background: theme.surface.panel });
export const syncNav = style({
  padding: "14px 20px 10px",
  display: "flex",
  justifyContent: "center",
  gap: 4,
  flexWrap: "wrap",
  borderBottom: `1px solid ${theme.border.subtle}`,
  background: theme.surface.canvas,
  flexShrink: 0,
});

globalStyle(`${syncNav} button`, {
  width: "auto",
  minHeight: 30,
  paddingInline: 12,
  fontSize: 12.5,
  borderRadius: 7,
  border: "1px solid transparent",
});
globalStyle(`${syncNav} button[data-active="true"]`, {
  background: theme.surface.subtle,
  borderColor: theme.border.subtle,
  color: theme.text.primary,
  fontWeight: 600,
  boxShadow: "var(--shadow-card)",
});

export const reviewNote = style({
  margin: 0,
  color: theme.text.secondary,
  fontSize: 13,
  lineHeight: 1.6,
});

export const syncPanel = style({
  flex: 1, minHeight: 0, overflowY: "auto", padding: "16px 20px",
  selectors: {
    "&[hidden]": { display: "none" },
    // Switching to the sidebar layout can change line wraps before React detaches the ref.
    '&[data-panel="overview"]': { overflowAnchor: "none" },
  },
  "@media": { [windowWidth.narrow]: { padding: "12px 16px" } },
});
