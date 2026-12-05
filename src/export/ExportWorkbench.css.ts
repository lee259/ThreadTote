import { globalStyle, style } from "@vanilla-extract/css";
import { theme, windowWidth } from "../shared/theme.css";

export const exportSelector = style({
  display: "flex",
  flexDirection: "column",
  minWidth: 0,
  minHeight: 0,
  background: theme.surface.canvas,
});

export const exportSearchClear = style({
  color: theme.text.muted,
  selectors: {
    "&:hover": {
      background: theme.surface.hover,
      color: theme.text.primary,
    },
  },
});

export const categoryTabs = style({
  display: "flex",
  alignItems: "center",
  gap: 2,
  padding: "0 20px",
  borderBottom: `1px solid ${theme.border.subtle}`,
  overflowX: "auto",
  scrollbarWidth: "none",
  flexShrink: 0,
  selectors: {
    "&::-webkit-scrollbar": {
      display: "none",
    },
  },
  "@media": {
    [windowWidth.compact]: {
      paddingInline: 16,
    },
  },
});

export const categoryTab = style({
  position: "relative",
  display: "inline-flex",
  alignItems: "center",
  padding: "9px 10px",
  border: 0,
  background: "transparent",
  color: theme.text.muted,
  font: "inherit",
  fontSize: 12.5,
  fontWeight: 500,
  whiteSpace: "nowrap",
  cursor: "pointer",
  transition: "color 120ms ease",
  selectors: {
    "&::after": {
      content: "\"\"",
      position: "absolute",
      left: 10,
      right: 10,
      bottom: 0,
      height: 2,
      borderRadius: "2px 2px 0 0",
      background: "transparent",
      transition: "background-color 120ms ease",
    },
    "&:hover": {
      color: theme.text.primary,
    },
    "&[data-active]": {
      color: theme.text.primary,
      fontWeight: 600,
    },
    "&[data-active]::after": {
      background: theme.accent.base,
    },
    "&:focus-visible": {
      outline: `2px solid ${theme.accent.base}`,
      outlineOffset: -2,
      borderRadius: theme.radius.small,
    },
  },
});

export const categoryTabLabel = style({
  display: "inline-flex",
  alignItems: "center",
  gap: 5,
});

export const tabCount = style({
  fontSize: 11,
  color: theme.text.muted,
});

export const tabSelectedBadge = style({
  padding: "0 5px",
  minWidth: 16,
  height: 16,
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  borderRadius: 999,
  background: theme.accent.surface,
  color: theme.accent.text,
  fontSize: 10.5,
  fontWeight: 600,
});

export const exportListArea = style({
  flex: 1,
  minHeight: 0,
  display: "flex",
  flexDirection: "column",
});

export const exportSubbar = style({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  flexWrap: "wrap",
  gap: "8px 12px",
  padding: "8px 20px",
  borderBottom: `1px solid ${theme.border.subtle}`,
  flexShrink: 0,
  "@media": {
    [windowWidth.compact]: {
      paddingInline: 16,
    },
  },
});

export const exportSubbarLeft = style({
  display: "flex",
  alignItems: "center",
  gap: 8,
  flexWrap: "wrap",
});

export const exportSubbarStats = style({
  fontSize: 12,
  color: theme.text.muted,
  fontVariantNumeric: "tabular-nums",
});

export const exportSubbarActions = style({
  display: "flex",
  alignItems: "center",
  gap: 2,
});

export const exportSearchInput = style({
  width: 220,
  maxWidth: "100%",
  flexShrink: 0,
  "@media": {
    [windowWidth.narrow]: {
      width: 180,
    },
    [windowWidth.compact]: {
      width: "100%",
    },
  },
});

export const exportScroll = style({
  flex: 1,
  minHeight: 0,
  overflowY: "auto",
  padding: "10px 20px 20px",
  scrollbarWidth: "thin",
  "@media": {
    [windowWidth.compact]: {
      paddingInline: 16,
    },
  },
});

export const flatItemsList = style({
  display: "flex",
  flexDirection: "column",
  gap: 2,
});

export const sessionGroupItems = style({
  background: theme.surface.panel,
  borderTop: `1px solid ${theme.border.subtle}`,
});

export const itemRow = style({
  display: "flex",
  alignItems: "center",
  borderRadius: theme.radius.small,
  border: "1px solid transparent",
  transition: "background-color 100ms ease, border-color 100ms ease",
  selectors: {
    "&:hover": {
      background: theme.surface.hover,
    },
    "&[data-checked]": {
      background: theme.surface.selected,
    },
    [`${sessionGroupItems} &`]: {
      border: 0,
      borderRadius: 0,
    },
    [`${sessionGroupItems} & + &`]: {
      borderTop: `1px solid ${theme.border.subtle}`,
    },
  },
});

export const itemPreviewButton = style({
  flex: "none",
  marginInlineEnd: 6,
  opacity: 0,
  transition: "opacity 120ms ease",
  selectors: {
    [`${itemRow}:hover &, ${itemRow}:focus-within &, &:focus-visible`]: {
      opacity: 1,
    },
  },
});

export const itemLabelStack = style({
  display: "grid",
  gap: 2,
  minWidth: 0,
});

export const itemLabelMain = style({
  display: "flex",
  alignItems: "baseline",
  gap: 7,
  minWidth: 0,
});

export const itemTitle = style({
  fontSize: 13,
  fontWeight: 500,
  color: theme.text.primary,
  overflowWrap: "anywhere",
});

export const itemId = style({
  color: theme.text.muted,
  fontSize: 11,
  opacity: 0.85,
});

export const itemSubpath = style({
  fontSize: 11.5,
  color: theme.text.muted,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

export const itemWarning = style({
  color: theme.warning.text,
  fontSize: 11.5,
  fontWeight: 500,
});

export const sessionGroups = style({
  display: "flex",
  flexDirection: "column",
  gap: 10,
});

export const sessionGroup = style({
  border: `1px solid ${theme.border.subtle}`,
  borderRadius: theme.radius.medium,
  background: theme.surface.panel,
  overflow: "hidden",
});

export const sessionGroupHead = style({
  display: "flex",
  alignItems: "center",
  gap: 8,
  padding: "6px 8px",
  background: theme.surface.subtle,
});

export const sessionGroupHeading = style({
  flex: 1,
  minWidth: 0,
  margin: 0,
  font: "inherit",
});

export const sessionGroupToggle = style({
  display: "flex",
  alignItems: "center",
  gap: 7,
  minWidth: 0,
  width: "100%",
  padding: "2px 4px",
  border: 0,
  borderRadius: theme.radius.small,
  background: "transparent",
  color: theme.text.primary,
  font: "inherit",
  textAlign: "left",
  cursor: "pointer",
  selectors: {
    "&:hover:not([aria-disabled=\"true\"])": {
      background: theme.surface.hover,
    },
    "&[aria-disabled=\"true\"]": {
      cursor: "default",
    },
  },
});

export const sessionGroupLabel = style({
  display: "flex",
  alignItems: "center",
  gap: 7,
  minWidth: 0,
  flex: 1,
});

export const sessionGroupChevron = style({
  display: "flex",
  flex: "none",
  selectors: {
    "&[data-rotate]": {
      transform: "rotate(90deg)",
    },
  },
});

export const groupFolderIcon = style({
  color: theme.text.muted,
  flexShrink: 0,
});

export const sessionGroupMeta = style({
  display: "grid",
  flex: 1,
  minWidth: 0,
});

export const sessionGroupName = style({
  fontSize: 12.5,
  fontWeight: 600,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

export const sessionGroupPath = style({
  fontSize: 11,
  color: theme.text.muted,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

export const emptyState = style({
  display: "grid",
  justifyItems: "center",
  gap: 8,
  padding: "48px 20px",
  textAlign: "center",
  color: theme.text.muted,
});

export const otherMatches = style({
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  gap: 8,
  marginTop: 6,
  fontSize: 12,
});

export const otherMatchChips = style({
  display: "flex",
  flexWrap: "wrap",
  justifyContent: "center",
  gap: 6,
});

export const jumpChip = style({
  padding: "3px 10px",
  border: `1px solid ${theme.border.strong}`,
  borderRadius: 999,
  background: theme.surface.panel,
  color: theme.accent.text,
  font: "inherit",
  fontSize: 12,
  fontWeight: 500,
  cursor: "pointer",
  transition: "border-color 120ms ease, background-color 120ms ease",
  selectors: {
    "&:hover": {
      borderColor: theme.accent.base,
      background: theme.accent.surface,
    },
  },
});

export const projectSelectorCard = style({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 12,
  padding: "12px 14px",
  border: `1px solid ${theme.border.subtle}`,
  borderRadius: theme.radius.medium,
  background: theme.surface.panel,
  selectors: {
    "& + &": {
      marginTop: 8,
    },
  },
});

export const projectSelectorInfo = style({
  display: "flex",
  alignItems: "center",
  gap: 10,
  minWidth: 0,
});

export const projectSelectorText = style({
  display: "grid",
  gap: 2,
  minWidth: 0,
});

export const projectSelectorActions = style({
  display: "flex",
  alignItems: "center",
  gap: 6,
  flexShrink: 0,
});

export const projectScopeNotes = style({
  marginTop: 12,
  padding: "12px 14px",
  border: `1px solid ${theme.border.subtle}`,
  borderRadius: theme.radius.medium,
  background: theme.surface.subtle,
});

export const projectExtrasBox = style({
  marginTop: 14,
  position: "relative",
});

export const projectExtrasHead = style({
  display: "flex",
  justifyContent: "flex-end",
  marginBottom: -20,
  position: "relative",
  zIndex: 1,
  pointerEvents: "none",
});

export const projectActionLabel = style({
  minWidth: 0,
  overflow: "hidden",
  textOverflow: "ellipsis",
});

export const encryptBlock = style({
  display: "flex",
  flexDirection: "column",
  gap: 8,
});

export const sessionGroupOrigin = style({
  flexShrink: 0,
  margin: 0,
  padding: "6px 20px",
  borderBottom: `1px solid ${theme.border.subtle}`,
  overflowWrap: "anywhere",
});

globalStyle(`${emptyState} strong`, {
  color: theme.text.primary,
  fontSize: 13,
  fontWeight: 600,
});

globalStyle(`${projectSelectorText} strong`, {
  fontSize: 13.5,
  fontWeight: 600,
});

globalStyle(`${projectScopeNotes} h3`, {
  margin: "0 0 8px",
  fontSize: 12,
  fontWeight: 600,
  color: theme.text.secondary,
});

globalStyle(`${projectScopeNotes} ul`, {
  margin: "0 0 8px",
  paddingLeft: 16,
  display: "grid",
  gap: 4,
  fontSize: 12,
  color: theme.text.muted,
});

globalStyle(`${projectScopeNotes} ul:last-child`, {
  marginBottom: 0,
});

export const exportSearchField = style({
  selectors: {
    [`${exportSearchInput} &`]: {
      height: 28,
      minHeight: 28,
      fontSize: 12,
      borderRadius: theme.radius.small,
    },
  },
});

export const itemCheckbox = {
  root: style({
    selectors: {
      [`${itemRow} &`]: {
        flex: 1,
        minWidth: 0,
      },
    },
  }),
  body: style({
    selectors: {
      [`${itemRow} &`]: {
        alignItems: "flex-start",
        padding: "7px 10px",
        cursor: "pointer",
      },
    },
  }),
  inner: style({
    selectors: {
      [`${itemRow} &`]: {
        marginTop: 2,
      },
    },
  }),
  labelWrapper: style({
    selectors: {
      [`${itemRow} &`]: {
        flex: 1,
        minWidth: 0,
      },
    },
  }),
  label: style({
    selectors: {
      [`${itemRow} &`]: {
        display: "block",
        width: "100%",
        paddingInlineStart: 10,
        cursor: "pointer",
      },
    },
  }),
};
