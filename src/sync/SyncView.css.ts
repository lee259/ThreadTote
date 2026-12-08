import { globalStyle, style } from "@vanilla-extract/css";
import { theme, windowWidth } from "../shared/theme.css";

export const sidebarContent = style({
  display: "grid",
  alignContent: "start",
  gap: 12,
  minHeight: 0,
  overflowY: "auto",
  padding: "12px 12px",
  "@media": {
    [windowWidth.compact]: { padding: "6px 12px", gap: 4 },
  },
});

export const sidebarNav = style({
  display: "grid",
  gap: 2,
  "@media": {
    [windowWidth.compact]: { gridTemplateColumns: "repeat(2, minmax(0, 1fr))" },
  },
});

export const sidebarActionLabel = style({
  minWidth: 0,
  overflowWrap: "anywhere",
});

export const body = style({
  flex: 1,
  minHeight: 0,
  overflowY: "auto",
  scrollbarWidth: "thin",
});

export const content = style({
  display: "grid",
  alignContent: "start",
  gap: 12,
  maxWidth: 760,
  padding: "16px 20px 20px",
  "@media": {
    [windowWidth.compact]: { padding: "12px 16px 16px" },
  },
});

export const syncOptionsStrip = style({
  display: "flex",
  flexDirection: "column",
  gap: 10,
  padding: "10px 14px",
  border: `1px solid ${theme.border.subtle}`,
  borderRadius: theme.radius.medium,
  background: theme.surface.panel,
});

export const syncStageSummary = style({
  display: "grid",
  gap: 8,
});

export const syncWarningBox = style({
  padding: "11px 14px",
  borderRadius: theme.radius.small,
  border: `1px solid ${theme.warning.base}`,
  background: theme.warning.surface,
  color: theme.warning.text,
});

export const syncWarningBody = style({
  minWidth: 0,
  gap: 4,
});

export const syncWarningIcon = style({
  flex: "0 0 16px",
  height: 20,
  marginInlineEnd: 8,
});

export const syncWarningTitle = style({
  margin: "0 0 4px",
  fontSize: 13.5,
  fontWeight: 600,
});

export const syncWarningMessage = style({
  color: "inherit",
  fontSize: 12.5,
  overflow: "visible",
  overflowWrap: "anywhere",
});

export const syncChanges = style({
  margin: 0,
  padding: 0,
  listStyle: "none",
  borderTop: `1px solid ${theme.border.subtle}`,
  borderBottom: `1px solid ${theme.border.subtle}`,
  maxHeight: 320,
  overflowY: "auto",
  scrollbarWidth: "thin",
});

export const syncChange = style({
  display: "grid",
  gridTemplateColumns: "minmax(0, 1fr) auto",
  alignItems: "center",
  gap: "4px 12px",
  padding: "8px 4px",
  selectors: {
    "& + &": {
      borderTop: `1px solid ${theme.border.subtle}`,
    },
  },
  "@media": {
    [windowWidth.compact]: {
      gridTemplateColumns: "minmax(0, 1fr)",
    },
  },
});

export const syncChangeMain = style({
  minWidth: 0,
  display: "grid",
  gap: 2,
});

export const syncChangeFile = style({
  display: "flex",
  alignItems: "baseline",
  gap: 7,
  minWidth: 0,
});

export const syncChangeName = style({
  fontSize: 13,
  fontWeight: 550,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

export const syncChangeId = style({
  color: theme.text.muted,
  fontSize: 11,
  opacity: 0.85,
});

export const syncChangePath = style({
  fontSize: 11.5,
  color: theme.text.muted,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

export const syncChangeStatus = style({
  display: "flex",
  alignItems: "center",
  gap: 6,
  flexWrap: "wrap",
});

export const syncChangeError = style({
  gridColumn: "1 / -1",
  fontSize: 12,
  color: theme.danger.text,
  overflowWrap: "anywhere",
});

export const backupDisclosure = style({
  display: "grid",
  gap: 6,
  padding: "9px 12px",
  borderRadius: theme.radius.small,
  background: theme.surface.subtle,
});

export const backupPathRow = style({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 10,
  flexWrap: "wrap",
});

globalStyle(`${backupPathRow} code`, {
  fontSize: 11.5,
  color: theme.text.secondary,
  overflowWrap: "anywhere",
});
