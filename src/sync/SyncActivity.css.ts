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
  height: "min(640px, calc(100vh - 48px))",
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
  padding: "9px 4px", display: "grid", gap: 2, color: theme.text.secondary,
  borderBottom: `1px solid ${theme.border.subtle}`,
  overflowWrap: "anywhere",
  fontSize: 12,
});

export const fileHeading = style({
  display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12,
  minWidth: 0, whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums",
});
export const filename = style({
  overflow: "hidden", textOverflow: "ellipsis", fontSize: 13, fontWeight: 550, color: theme.text.primary,
});
export const filePath = style({ fontSize: 11.5, color: theme.text.muted, userSelect: "text" });
export const review = style({ color: theme.warning.text });
export const page = style({
  borderTop: `1px solid ${theme.border.subtle}`, paddingTop: 8, color: theme.text.secondary,
  fontSize: 12, fontVariantNumeric: "tabular-nums", minHeight: 32, flexShrink: 0,
});
