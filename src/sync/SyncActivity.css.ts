import { style } from "@vanilla-extract/css";
import { theme } from "../shared/theme.css";

export const pending = style({
  color: theme.accent.text,
  backgroundColor: theme.accent.surface,
  selectors: {
    "&:hover": { backgroundColor: theme.surface.selected },
  },
});

export const pendingContent = style({
  maxHeight: "min(640px, calc(100vh - 48px))",
});

export const filterHeader = style({
  display: "flex",
  flexDirection: "column",
  gap: 10,
  marginBottom: 14,
});

export const filterBar = style({
  display: "flex",
  alignItems: "center",
  flexWrap: "wrap",
  gap: "8px 12px",
});

export const segmentGroup = style({
  display: "inline-flex",
  alignItems: "center",
  flexWrap: "wrap",
  gap: 2,
  padding: 2,
  borderRadius: 8,
  background: theme.surface.subtle,
  border: `1px solid ${theme.border.subtle}`,
});

export const segmentBtn = style({
  height: 26,
  padding: "0 10px",
  border: "1px solid transparent",
  borderRadius: 6,
  background: "transparent",
  color: theme.text.secondary,
  font: "inherit",
  fontSize: 12,
  fontWeight: 500,
  cursor: "pointer",
  transition: "background-color 110ms ease, color 110ms ease, border-color 110ms ease",
  selectors: {
    "&:hover": {
      color: theme.text.primary,
    },
    '&[aria-pressed="true"]': {
      background: theme.surface.panel,
      borderColor: theme.border.subtle,
      color: theme.text.primary,
      fontWeight: 600,
      boxShadow: "var(--shadow-card)",
    },
    "&:focus-visible": {
      outline: `2px solid ${theme.accent.base}`,
      outlineOffset: -1,
    },
  },
});

export const categoryGroup = style({
  display: "inline-flex",
  alignItems: "center",
  flexWrap: "wrap",
  gap: 4,
});

export const categoryBtn = style({
  height: 26,
  padding: "0 9px",
  border: `1px solid transparent`,
  borderRadius: 999,
  background: "transparent",
  color: theme.text.muted,
  font: "inherit",
  fontSize: 12,
  fontWeight: 500,
  cursor: "pointer",
  transition: "background-color 110ms ease, color 110ms ease, border-color 110ms ease",
  selectors: {
    "&:hover": {
      background: theme.surface.hover,
      color: theme.text.primary,
    },
    '&[aria-pressed="true"]': {
      background: theme.accent.surface,
      color: theme.accent.text,
      fontWeight: 600,
    },
    "&:focus-visible": {
      outline: `2px solid ${theme.accent.base}`,
      outlineOffset: -1,
    },
  },
});

export const sectionHeader = style({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 8,
  margin: "0 0 8px",
  fontSize: 12,
  fontWeight: 600,
  color: theme.text.secondary,
  fontVariantNumeric: "tabular-nums",
});

export const listCard = style({
  border: `1px solid ${theme.border.subtle}`,
  borderRadius: 10,
  background: theme.surface.panel,
  overflow: "hidden",
  marginBottom: 14,
});

export const pendingList = style({
  flex: 1,
  minHeight: 0,
  overflowY: "auto",
});

export const backButton = style({
  alignSelf: "flex-start",
  flexShrink: 0,
  marginBottom: 8,
});

export const incomingRow = style({
  padding: "10px 14px",
  display: "grid",
  gap: 3,
  color: theme.text.secondary,
  borderBottom: `1px solid ${theme.border.subtle}`,
  overflowWrap: "anywhere",
  fontSize: 12,
  selectors: {
    "&:last-child": { borderBottom: 0 },
  },
});

export const fileHeading = style({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 12,
  minWidth: 0,
  whiteSpace: "nowrap",
  fontVariantNumeric: "tabular-nums",
});

export const filename = style({
  overflow: "hidden",
  textOverflow: "ellipsis",
  fontSize: 13,
  fontWeight: 550,
  color: theme.text.primary,
});

export const filePath = style({ fontSize: 11.5, color: theme.text.muted, userSelect: "text" });
export const review = style({ color: theme.warning.text });

export const page = style({
  borderTop: `1px solid ${theme.border.subtle}`,
  paddingTop: 10,
  marginTop: 4,
  color: theme.text.muted,
  fontSize: 12,
  fontVariantNumeric: "tabular-nums",
  minHeight: 32,
  flexShrink: 0,
});
