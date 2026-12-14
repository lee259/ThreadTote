import { globalStyle, style } from "@vanilla-extract/css";
import { theme } from "../shared/theme.css";

export const project = style({
  padding: "11px 13px",
  border: `1px solid ${theme.border.subtle}`,
  borderRadius: theme.radius.medium,
  background: theme.surface.panel,
});

export const device = style({
  display: "inline-flex",
  alignItems: "center",
  gap: 6,
  fontSize: 12,
  fontWeight: 550,
  color: theme.text.secondary,
});

export const commit = style({ fontSize: 11.5, color: theme.text.muted });
export const source = style({
  color: theme.text.primary,
  fontSize: 12,
  minWidth: 0,
  overflowWrap: "anywhere",
  userSelect: "text",
});
export const branch = style({ minWidth: 0, maxWidth: "100%" });
export const branchName = style({ overflow: "hidden", textOverflow: "ellipsis" });
export const match = style({
  padding: "5px 8px",
  fontSize: 12,
  color: theme.success.text,
  background: theme.success.surface,
  borderRadius: theme.radius.small,
});

export const body = style({ overflowWrap: "anywhere", fontSize: 13 });

export const group = style({
  border: `1px solid ${theme.border.subtle}`,
  borderRadius: 10,
  background: theme.surface.panel,
  marginBottom: 8,
  overflow: "hidden",
  boxShadow: "var(--shadow-card)",
  transition: "border-color 120ms ease",
  selectors: {
    "&:hover": { borderColor: theme.border.strong },
    '&[data-child="true"]': {
      marginLeft: 24,
      borderLeft: `2px solid ${theme.accent.base}`,
    },
  },
});

export const row = style({
  display: "flex",
  alignItems: "center",
  gap: 4,
  paddingRight: 8,
  transition: "background-color 110ms ease",
  selectors: {
    "&:hover": { background: theme.surface.hover },
    '&[data-open="true"]': {
      background: theme.surface.subtle,
      borderBottom: `1px solid ${theme.border.subtle}`,
    },
  },
});

export const treeLabel = style({
  display: "inline-flex",
  marginLeft: 32,
  marginBottom: 6,
  fontSize: 12,
  color: theme.text.secondary,
});

export const toggle = style({
  flex: 1,
  minWidth: 0,
  minHeight: 54,
  padding: "10px 10px 10px 12px",
  display: "flex",
  gap: 10,
  alignItems: "center",
  border: 0,
  color: theme.text.secondary,
  background: "transparent",
  textAlign: "left",
  font: "inherit",
  cursor: "pointer",
  selectors: {
    "&:focus-visible": {
      outline: `2px solid ${theme.accent.base}`,
      outlineOffset: -2,
      borderRadius: 8,
    },
  },
});

export const name = style({ flex: 1, minWidth: 0, display: "grid", gap: 2 });
export const count = style({
  color: theme.accent.text,
  fontSize: 12,
  fontWeight: 550,
  fontVariantNumeric: "tabular-nums",
  whiteSpace: "nowrap",
  flexShrink: 0,
});
export const prompt = style({
  padding: "8px 12px",
  background: theme.surface.subtle,
  borderRadius: theme.radius.medium,
});

export const detail = style({
  padding: "14px 16px 16px",
  background: theme.surface.panel,
});

export const detailToolbar = style({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  flexWrap: "wrap",
  gap: "8px 12px",
});

export const summaryBadge = style({
  display: "inline-flex",
  alignItems: "center",
  padding: "3px 9px",
  borderRadius: 999,
  background: theme.surface.subtle,
  border: `1px solid ${theme.border.subtle}`,
  fontSize: 12,
  fontWeight: 550,
  color: theme.text.secondary,
  fontVariantNumeric: "tabular-nums",
});

export const pathBox = style({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  flexWrap: "wrap",
  gap: "6px 10px",
  padding: "7px 10px 7px 12px",
  borderRadius: 8,
  background: theme.surface.subtle,
  border: `1px solid ${theme.border.subtle}`,
});

export const pathBoxMain = style({
  display: "flex",
  alignItems: "center",
  flexWrap: "wrap",
  gap: "4px 10px",
  minWidth: 0,
  flex: 1,
});

export const pathLabel = style({
  fontSize: 11.5,
  fontWeight: 600,
  color: theme.text.secondary,
  flexShrink: 0,
});

export const notesBox = style({
  display: "flex",
  flexDirection: "column",
  gap: 5,
  paddingTop: 2,
});

export const peerRow = style({
  display: "inline-flex",
  alignItems: "center",
  gap: 6,
  fontSize: 12,
  color: theme.text.muted,
});

globalStyle(`${name} strong, ${name} span`, {
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});
globalStyle(`${name} strong`, { fontWeight: 600, fontSize: 13.5, color: theme.text.primary });
globalStyle(`${name} span`, { fontSize: 12, color: theme.text.muted });

export const reviewList = style({ maxHeight: "42vh", overflowY: "auto" });
export const reviewRow = style({
  display: "grid",
  gap: 4,
  padding: "10px 4px",
  borderTop: `1px solid ${theme.border.subtle}`,
});
