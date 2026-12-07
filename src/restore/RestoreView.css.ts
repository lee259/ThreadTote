import { globalStyle, style } from "@vanilla-extract/css";
import { theme } from "../shared/theme.css";

export const dropArea = style({
  display: "flex", alignItems: "center", gap: 12, width: "100%", textAlign: "left",
  font: "inherit", color: "inherit", background: theme.surface.panel, cursor: "pointer",
  padding: 16, border: `1px dashed ${theme.border.strong}`, borderRadius: theme.radius.medium,
  transition: "border-color 120ms ease, background-color 120ms ease",
  selectors: {
    "&:hover:not(:disabled)": { borderColor: theme.accent.base, background: theme.surface.subtle },
    "&:focus-visible": { outline: `2px solid ${theme.accent.base}`, outlineOffset: 2 },
    "&:disabled": { opacity: 0.6, cursor: "not-allowed" },
    '&[data-dragging="true"]': { borderColor: theme.accent.base, background: theme.accent.surface },
  },
});

export const setupRows = style({
  background: theme.surface.panel,
  border: `1px solid ${theme.border.subtle}`, borderRadius: theme.radius.medium,
  boxShadow: "var(--shadow-card)",
  overflow: "hidden",
  selectors: { '&[data-dragging="true"]': { borderColor: theme.accent.base } },
});

export const secondaryActions = style({
  display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8,
  padding: "0 clamp(16px, 3vw, 24px) 14px",
});

export const setupRow = style({
  display: "flex", alignItems: "center", flexWrap: "wrap", gap: 10, padding: 12,
  selectors: { "& + &": { borderTop: `1px solid ${theme.border.subtle}` } },
});

export const setupText = style({ display: "grid", gap: 2, flex: "1 1 120px", minWidth: 0, overflowWrap: "anywhere", fontSize: 13 });
export const path = style({ color: theme.text.secondary, fontSize: 12, overflowWrap: "anywhere" });
export const previewRoute = style({
  margin: 0, display: "grid", gap: 8, padding: 12,
  borderRadius: theme.radius.small, background: theme.surface.subtle,
});
export const routeItem = style({ display: "grid", gridTemplateColumns: "minmax(90px, 1fr) 3fr", gap: 8, fontSize: 12, color: theme.text.secondary });
export const routeValue = style({ margin: 0, color: theme.text.primary, overflowWrap: "anywhere" });
export const advancedContent = style({ display: "grid", gap: 10 });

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
