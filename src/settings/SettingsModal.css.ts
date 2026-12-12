import { globalStyle, style } from "@vanilla-extract/css";
import { theme, windowWidth } from "../shared/theme.css";

export const overlay = style({
  position: "fixed",
  inset: 0,
  zIndex: 180,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  padding: 24,
  background: "color-mix(in srgb, var(--mantine-color-black) 42%, transparent)",
  backdropFilter: "blur(6px)",
  WebkitBackdropFilter: "blur(6px)",
  "@media": {
    [windowWidth.compact]: { padding: 12 },
  },
});

export const panel = style({
  display: "flex",
  width: "min(880px, calc(100vw - 48px))",
  height: "min(640px, calc(100vh - 48px))",
  minHeight: 460,
  borderRadius: 12,
  overflow: "hidden",
  background: theme.surface.panel,
  border: `1px solid ${theme.border.strong}`,
  boxShadow: "var(--mantine-shadow-xl)",
  "@media": {
    [windowWidth.compact]: {
      width: "calc(100vw - 24px)",
      height: "calc(100vh - 24px)",
    },
  },
});

export const sidebar = style({
  width: 208,
  flexShrink: 0,
  display: "flex",
  flexDirection: "column",
  background: theme.surface.canvas,
  borderRight: `1px solid ${theme.border.subtle}`,
  padding: "14px 10px",
  gap: 14,
  "@media": {
    [windowWidth.compact]: { width: 168, padding: "12px 8px" },
  },
});

export const navGroup = style({
  display: "flex",
  flexDirection: "column",
  gap: 2,
});

export const navGroupLabel = style({
  padding: "4px 10px 4px",
  fontSize: 11,
  fontWeight: 500,
  color: theme.text.muted,
});

export const navBtn = style({
  display: "flex",
  alignItems: "center",
  gap: 9,
  width: "100%",
  padding: "7px 10px",
  border: 0,
  borderRadius: theme.radius.small,
  background: "transparent",
  color: theme.text.secondary,
  fontSize: 13,
  fontWeight: 500,
  textAlign: "left",
  cursor: "pointer",
  transition: "background-color 100ms ease, color 100ms ease",
  ":hover": {
    background: theme.surface.hover,
    color: theme.text.primary,
  },
  ":focus-visible": {
    outline: `2px solid ${theme.accent.base}`,
    outlineOffset: -1,
  },
  selectors: {
    "&[data-active='true']": {
      background: theme.surface.selected,
      color: theme.text.primary,
      fontWeight: 600,
    },
  },
});

export const navIcon = style({
  flexShrink: 0,
  color: theme.text.muted,
  transition: "color 100ms ease",
  selectors: {
    [`${navBtn}[data-active='true'] &`]: {
      color: theme.text.primary,
    },
  },
});

export const main = style({
  flex: 1,
  minWidth: 0,
  display: "flex",
  flexDirection: "column",
  background: theme.surface.panel,
});

export const topBar = style({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  height: 46,
  padding: "0 16px 0 24px",
  borderBottom: `1px solid ${theme.border.subtle}`,
  flexShrink: 0,
});

export const breadcrumb = style({
  display: "inline-flex",
  alignItems: "center",
  gap: 8,
  fontSize: 13,
  fontWeight: 500,
  color: theme.text.primary,
});

export const breadcrumbMuted = style({
  color: theme.text.muted,
});

export const body = style({
  flex: 1,
  minHeight: 0,
  overflowY: "auto",
  padding: "24px 36px 36px",
  selectors: { "&[data-sync]": { paddingBottom: 0, scrollPaddingBottom: 84 } },
  scrollbarWidth: "thin",
  "@media": {
    [windowWidth.compact]: { padding: "16px 20px 28px" },
  },
});

export const container = style({
  maxWidth: 600,
  margin: "0 auto",
  display: "flex",
  flexDirection: "column",
  gap: 24,
});

export const groupSection = style({
  display: "flex",
  flexDirection: "column",
  gap: 10,
});

export const groupHeadingRow = style({
  display: "flex",
  alignItems: "baseline",
  justifyContent: "space-between",
  gap: 12,
});

export const groupTitle = style({
  margin: 0,
  fontSize: 13,
  fontWeight: 600,
  color: theme.text.primary,
});

export const card = style({
  display: "flex",
  flexDirection: "column",
  borderRadius: 10,
  border: `1px solid ${theme.border.subtle}`,
  background: theme.surface.panel,
  overflow: "hidden",
});

globalStyle(`${card} > * + *`, {
  borderTop: `1px solid ${theme.border.subtle}`,
});

export const settingRow = style({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 16,
  padding: "13px 16px",
});

export const settingBlock = style({
  display: "flex",
  flexDirection: "column",
  gap: 10,
  padding: "13px 16px",
});

export const settingCopy = style({
  display: "flex",
  flexDirection: "column",
  gap: 2,
  minWidth: 0,
  flex: 1,
});

export const label = style({
  color: theme.text.primary,
  fontSize: 13,
  fontWeight: 500,
  lineHeight: 1.4,
});

export const desc = style({
  color: theme.text.muted,
  fontSize: 12,
  lineHeight: 1.45,
});

export const option = style({
  display: "inline-flex",
  alignItems: "center",
  gap: 5,
  fontSize: 12,
});

export const aboutBrand = style({
  display: "flex",
  alignItems: "center",
  gap: 10,
  minWidth: 0,
});

export const aboutIcon = style({
  flexShrink: 0,
  borderRadius: theme.radius.medium,
});

export const aboutTitle = style({
  display: "inline-flex",
  alignItems: "baseline",
  gap: 6,
  fontSize: 13.5,
  fontWeight: 600,
  color: theme.text.primary,
});

export const aboutVersion = style({
  fontSize: 11.5,
  fontWeight: 500,
  fontVariantNumeric: "tabular-nums",
  color: theme.text.muted,
});

export const aboutLinks = style({
  display: "inline-flex",
  alignItems: "center",
  gap: 10,
  flexShrink: 0,
});

export const aboutLink = style({
  fontSize: 12,
  fontWeight: 500,
  color: theme.text.secondary,
  textDecoration: "none",
  borderRadius: 3,
  selectors: {
    "&:hover": {
      color: theme.accent.text,
      textDecoration: "underline",
    },
    "&:focus-visible": {
      outline: `2px solid ${theme.accent.base}`,
      outlineOffset: 2,
    },
  },
});

export const controlRight = style({
  flexShrink: 0,
  display: "inline-flex",
  alignItems: "center",
  gap: 8,
});

export const fieldGrid = style({
  display: "grid",
  gridTemplateColumns: "1fr 1fr",
  gap: 10,
  "@media": {
    [windowWidth.compact]: { gridTemplateColumns: "1fr" },
  },
});

export const inlineField = style({
  display: "flex",
  alignItems: "flex-end",
  gap: 8,
});

export const fieldLabel = style({
  display: "block",
  marginBottom: 4,
  fontSize: 12,
  fontWeight: 500,
  color: theme.text.primary,
});

export const timePickerRow = style({
  display: "grid",
  gridTemplateColumns: "1fr auto 1fr",
  alignItems: "center",
  gap: 6,
});

export const timeSep = style({
  color: theme.text.muted,
  fontWeight: 600,
  fontSize: 12,
});

export const actionRow = style({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  justifyContent: "flex-end",
  gap: 8,
});

export const statusOk = style({
  margin: 0,
  fontSize: 12,
  color: theme.success.text,
});

export const statusError = style({
  maxHeight: "18vh",
  overflowY: "auto",
  overflowWrap: "anywhere",
  margin: 0,
  fontSize: 12,
  color: theme.danger.text,
});

export const emptyCard = style({
  margin: 0,
  padding: "20px 16px",
  borderRadius: 10,
  border: `1px dashed ${theme.border.strong}`,
  color: theme.text.muted,
  fontSize: 12.5,
  textAlign: "center",
});

export const hookTitle = style({
  display: "inline-flex",
  alignItems: "center",
  gap: 6,
  flexWrap: "wrap",
  fontSize: 13,
  fontWeight: 500,
  color: theme.text.primary,
});

export const badge = style({
  fontSize: 11,
  fontWeight: 500,
  padding: "1px 6px",
  borderRadius: 999,
  background: theme.surface.subtle,
  color: theme.text.secondary,
  border: `1px solid ${theme.border.subtle}`,
});

export const weekdayRow = style({
  display: "flex",
  alignItems: "center",
  gap: 5,
  flexWrap: "wrap",
});

export const weekdayBtn = style({
  minWidth: 28,
  height: 26,
  padding: "0 7px",
  borderRadius: theme.radius.small,
  border: `1px solid ${theme.border.subtle}`,
  background: "transparent",
  color: theme.text.secondary,
  fontSize: 12,
  fontWeight: 500,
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
      borderColor: theme.accent.base,
      color: theme.accent.text,
      fontWeight: 600,
    },
  },
});

export const syncActions = style({
  position: "sticky",
  bottom: 0,
  zIndex: 2,
  maxHeight: "40vh",
  overflowY: "auto",
  display: "grid",
  gap: 8,
  padding: "12px 0",
  borderTop: `1px solid ${theme.border.subtle}`,
  background: theme.surface.panel,
  overflowWrap: "anywhere",
});
