import { globalStyle, style } from "@vanilla-extract/css";
import { theme } from "../shared/theme.css";

export const restoreFileBox = style({
  border: `1px solid ${theme.border.subtle}`,
  borderRadius: theme.radius.small,
  overflow: "hidden",
});

export const restoreOpenFolder = style({
  flexShrink: 0,
});

export const restoreFileHead = style({
  padding: "7px 12px",
  background: theme.surface.subtle,
  borderBottom: `1px solid ${theme.border.subtle}`,
  fontSize: 11.5,
  fontWeight: 600,
  color: theme.text.secondary,
});

export const verifyPanelHead = style({
  display: "flex",
  alignItems: "flex-start",
  justifyContent: "space-between",
  flexWrap: "wrap",
  gap: "8px 14px",
});

export const verifyPanelActions = style({
  display: "flex",
  alignItems: "center",
  gap: 6,
  flexWrap: "wrap",
});

export const cliPathChip = style({
  padding: "5px 10px",
  borderRadius: theme.radius.small,
  background: theme.surface.subtle,
  fontSize: 11.5,
  color: theme.text.secondary,
  overflowWrap: "anywhere",
});

export const verifyGroup = style({
  borderRadius: theme.radius.small,
  background: theme.surface.subtle,
  overflow: "hidden",
});

export const verifyGroupHead = style({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  padding: "7px 12px",
  borderBottom: `1px solid ${theme.border.subtle}`,
  fontSize: 11.5,
  fontWeight: 600,
  color: theme.text.secondary,
});

export const restoreSessionMeta = style({
  display: "grid",
  flex: "1 1 230px",
  gap: 2,
  minWidth: 0,
  overflowWrap: "anywhere",
});

export const verifyGroupNote = style({
  padding: "8px 12px 2px",
});

export const restoreErrorCopy = style({
  minWidth: 0,
  overflowWrap: "anywhere",
});

export const restoreSecondary = style({
  display: "flex",
  justifyContent: "flex-end",
});

export const linkedCheckout = style({});

export const restorePathDetails = style({
  fontSize: 12,
  color: theme.text.secondary,
});

globalStyle(`${restoreSessionMeta} .mono`, {
  color: theme.text.muted,
});

globalStyle(`${restoreErrorCopy} h2`, {
  margin: 0,
  fontSize: 14,
});

globalStyle(`${restoreErrorCopy} p`, {
  margin: "4px 0 0",
});

globalStyle(`${linkedCheckout} .mono-file-list li`, {
  whiteSpace: "pre-wrap",
});

globalStyle(`${restorePathDetails} summary`, {
  cursor: "pointer",
  overflowWrap: "anywhere",
});

globalStyle(`${restorePathDetails} p`, {
  margin: "6px 0 0",
});
