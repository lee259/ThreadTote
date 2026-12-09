import { globalStyle, style } from "@vanilla-extract/css";
import { theme } from "../shared/theme.css";

export const modalContent = style({
  maxHeight: "calc(100vh - 48px)",
  display: "flex",
  flexDirection: "column",
  overflow: "hidden",
});

export const modalHeader = style({
  flexShrink: 0,
});

export const modalShellBody = style({
  flex: 1,
  minHeight: 0,
  display: "flex",
  flexDirection: "column",
  overflow: "hidden",
});

export const modalBody = style({
  flex: 1,
  minHeight: 0,
  display: "flex",
  flexDirection: "column",
  gap: 12,
  overflow: "hidden",
});

export const headerCard = style({
  flexShrink: 0,
  display: "flex",
  flexDirection: "column",
  gap: 8,
  padding: "10px 12px",
  borderRadius: theme.radius.medium,
  border: `1px solid ${theme.border.subtle}`,
  background: theme.surface.subtle,
});

export const headerTop = style({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 8,
  flexWrap: "wrap",
});

export const headerIdentity = style({
  display: "flex",
  alignItems: "center",
  gap: 8,
  minWidth: 0,
  flex: 1,
});

export const itemTitle = style({
  margin: 0,
  fontSize: 13.5,
  fontWeight: 600,
  color: theme.text.primary,
  overflowWrap: "anywhere",
});

export const pathRow = style({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 8,
});

export const pathText = style({
  fontSize: 11.5,
  color: theme.text.muted,
  overflowWrap: "anywhere",
  userSelect: "text",
  minWidth: 0,
  flex: 1,
});

export const metaStrip = style({
  display: "flex",
  alignItems: "center",
  flexWrap: "wrap",
  gap: "6px 12px",
  paddingTop: 6,
  borderTop: `1px solid ${theme.border.subtle}`,
  fontSize: 12,
  color: theme.text.secondary,
});

export const metaItem = style({
  display: "inline-flex",
  alignItems: "center",
  gap: 5,
  minWidth: 0,
  overflowWrap: "anywhere",
});

export const contentToolbar = style({
  flexShrink: 0,
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 8,
  flexWrap: "wrap",
});

export const toolbarLabel = style({
  fontSize: 12,
  fontWeight: 600,
  color: theme.text.secondary,
});

export const searchInput = style({
  flex: "1 1 200px",
  maxWidth: 280,
});

export const loadMoreBar = style({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 8,
  flexWrap: "wrap",
  padding: "8px 12px",
  borderRadius: theme.radius.medium,
  border: `1px solid ${theme.border.subtle}`,
  background: theme.surface.subtle,
});

export const loadMoreActions = style({
  display: "flex",
  alignItems: "center",
  gap: 6,
});

export const transcriptScroll = style({
  flex: 1,
  minHeight: 0,
  overflowY: "auto",
  display: "flex",
  flexDirection: "column",
  gap: 8,
  paddingRight: 2,
  scrollbarWidth: "thin",
});

export const turnCard = style({
  display: "flex",
  flexDirection: "column",
  gap: 6,
  padding: "10px 12px",
  borderRadius: theme.radius.medium,
  border: `1px solid ${theme.border.subtle}`,
  background: theme.surface.panel,
  selectors: {
    "&[data-role='user']": {
      background: theme.surface.subtle,
    },
  },
});

export const turnHeader = style({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 8,
});

export const turnRole = style({
  display: "inline-flex",
  alignItems: "center",
  gap: 6,
  fontSize: 11.5,
  fontWeight: 600,
  color: theme.text.secondary,
  selectors: {
    "&[data-role='user']": {
      color: theme.accent.text,
    },
  },
});

export const turnTime = style({
  fontSize: 11,
  color: theme.text.muted,
});

export const turnBody = style({
  fontSize: 12.5,
  lineHeight: 1.6,
  color: theme.text.primary,
  whiteSpace: "pre-wrap",
  overflowWrap: "anywhere",
  userSelect: "text",
});

export const stepFold = style({
  borderRadius: theme.radius.small,
  border: `1px solid ${theme.border.subtle}`,
  background: theme.surface.subtle,
  overflow: "hidden",
});

export const stepFoldTrigger = style({
  width: "100%",
  display: "flex",
  alignItems: "center",
  gap: 6,
  padding: "6px 10px",
  border: "none",
  background: "transparent",
  color: theme.text.secondary,
  fontSize: 11.5,
  fontWeight: 500,
  textAlign: "left",
  cursor: "pointer",
  selectors: {
    "&:hover": {
      background: theme.surface.hover,
      color: theme.text.primary,
    },
    "&:focus-visible": {
      outline: `2px solid ${theme.accent.base}`,
      outlineOffset: -2,
    },
  },
});

export const stepFoldPreview = style({
  marginLeft: "auto",
  fontSize: 11,
  color: theme.text.muted,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
  maxWidth: "55%",
});

export const stepFoldBody = style({
  padding: "8px 10px",
  borderTop: `1px solid ${theme.border.subtle}`,
  display: "flex",
  flexDirection: "column",
  gap: 8,
});

export const thinkingBlock = style({
  display: "flex",
  flexDirection: "column",
  gap: 4,
  padding: "6px 10px",
  borderLeft: `2px solid ${theme.border.strong}`,
  fontSize: 11.5,
  lineHeight: 1.55,
  color: theme.text.secondary,
  whiteSpace: "pre-wrap",
  overflowWrap: "anywhere",
  userSelect: "text",
});

export const thinkingLabel = style({
  fontSize: 11,
  fontWeight: 600,
  color: theme.text.muted,
});

export const toolList = style({
  listStyle: "none",
  margin: 0,
  padding: 0,
  display: "flex",
  flexDirection: "column",
  gap: 4,
});

export const toolRow = style({
  display: "flex",
  alignItems: "baseline",
  gap: 8,
  fontSize: 11.5,
  lineHeight: 1.45,
});

export const toolName = style({
  flexShrink: 0,
  padding: "1px 6px",
  borderRadius: theme.radius.small,
  border: `1px solid ${theme.border.subtle}`,
  background: theme.surface.panel,
  color: theme.text.primary,
  fontWeight: 600,
  fontSize: 11,
});

export const toolSummary = style({
  minWidth: 0,
  color: theme.text.muted,
  overflowWrap: "anywhere",
  userSelect: "text",
});

export const codeViewport = style({
  flex: 1,
  minHeight: 0,
  overflow: "auto",
  borderRadius: theme.radius.medium,
  border: `1px solid ${theme.border.subtle}`,
  background: theme.surface.subtle,
  scrollbarWidth: "thin",
});

export const codeTable = style({
  width: "100%",
  borderCollapse: "collapse",
  fontSize: 12,
  lineHeight: 1.55,
});

export const codeLineNumber = style({
  width: 1,
  padding: "0 10px 0 12px",
  textAlign: "right",
  verticalAlign: "top",
  color: theme.text.muted,
  userSelect: "none",
  borderRight: `1px solid ${theme.border.subtle}`,
});

export const codeLineText = style({
  padding: "0 12px",
  whiteSpace: "pre-wrap",
  overflowWrap: "anywhere",
  color: theme.text.primary,
  userSelect: "text",
});

export const mdBody = style({
  flex: 1,
  minHeight: 0,
  overflowY: "auto",
  padding: "14px 16px",
  borderRadius: theme.radius.medium,
  border: `1px solid ${theme.border.subtle}`,
  background: theme.surface.panel,
  fontSize: 13,
  lineHeight: 1.6,
  color: theme.text.primary,
  userSelect: "text",
  scrollbarWidth: "thin",
});

export const mdInlineBody = style({
  fontSize: 12.5,
  lineHeight: 1.6,
  color: theme.text.primary,
  userSelect: "text",
});

export const mdHeading = style({
  margin: "12px 0 6px",
  fontWeight: 600,
  letterSpacing: "-0.015em",
  color: theme.text.primary,
  selectors: {
    "&:first-child": { marginTop: 0 },
    "&[data-level='1']": { fontSize: 16 },
    "&[data-level='2']": { fontSize: 14.5 },
    "&[data-level='3']": { fontSize: 13.5 },
    "&[data-level='4']": { fontSize: 13 },
  },
});

export const mdParagraph = style({
  margin: "0 0 8px",
  overflowWrap: "anywhere",
  selectors: {
    "&:last-child": { marginBottom: 0 },
  },
});

export const mdList = style({
  margin: "0 0 8px",
  paddingLeft: 20,
  display: "flex",
  flexDirection: "column",
  gap: 3,
});

export const mdQuote = style({
  margin: "0 0 8px",
  padding: "4px 12px",
  borderLeft: `2px solid ${theme.border.strong}`,
  color: theme.text.secondary,
});

globalStyle(`${mdQuote} p`, {
  margin: 0,
});

export const mdHr = style({
  border: 0,
  borderTop: `1px solid ${theme.border.subtle}`,
  margin: "10px 0",
});

export const mdInlineCode = style({
  padding: "1px 5px",
  borderRadius: theme.radius.small,
  background: theme.surface.subtle,
  border: `1px solid ${theme.border.subtle}`,
  fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
  fontSize: "0.9em",
});

export const mdLink = style({
  color: theme.accent.text,
  textDecoration: "underline",
  textUnderlineOffset: 2,
});

export const mdCodeBlock = style({
  margin: "0 0 10px",
  borderRadius: theme.radius.small,
  border: `1px solid ${theme.border.subtle}`,
  background: theme.surface.subtle,
  overflow: "hidden",
});

export const mdCodeLang = style({
  padding: "4px 10px",
  borderBottom: `1px solid ${theme.border.subtle}`,
  fontSize: 11,
  fontWeight: 600,
  color: theme.text.muted,
});

export const mdCodePre = style({
  margin: 0,
  padding: "10px 12px",
  overflowX: "auto",
  fontSize: 12,
  lineHeight: 1.5,
  fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
});

export const imageFrame = style({
  flex: 1,
  minHeight: 0,
  overflowY: "auto",
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  justifyContent: "center",
  gap: 8,
  padding: 16,
  borderRadius: theme.radius.medium,
  border: `1px solid ${theme.border.subtle}`,
  background: theme.surface.subtle,
});

export const itemPreviewImage = style({
  display: "block",
  maxWidth: "100%",
  maxHeight: "100%",
  marginInline: "auto",
  objectFit: "contain",
  borderRadius: theme.radius.small,
});

export const metadataCard = style({
  flexShrink: 0,
  display: "flex",
  flexDirection: "column",
  gap: 6,
  padding: "14px 16px",
  borderRadius: theme.radius.medium,
  border: `1px solid ${theme.border.subtle}`,
  background: theme.surface.subtle,
});

export const noticeText = style({
  flexShrink: 0,
  fontSize: 12,
  color: theme.text.muted,
});

export const footerBar = style({
  flexShrink: 0,
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 8,
  flexWrap: "wrap",
  paddingTop: 10,
  borderTop: `1px solid ${theme.border.subtle}`,
});

export const footerGroup = style({
  display: "flex",
  alignItems: "center",
  gap: 8,
  flexWrap: "wrap",
});
