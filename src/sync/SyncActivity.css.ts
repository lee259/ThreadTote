import { style } from "@vanilla-extract/css";
import { theme } from "../shared/theme.css";

export const pending = style({
  color: theme.accent.text,
  backgroundColor: theme.accent.surface,
  selectors: {
    "&:hover": { backgroundColor: theme.surface.selected },
  },
});

export const history = style({
  color: theme.text.secondary,
  selectors: {
    "&:hover": { color: theme.text.primary, backgroundColor: theme.surface.hover },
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
  padding: "6px 0",
  borderBottom: `1px solid ${theme.border.subtle}`,
  overflowWrap: "anywhere",
  fontSize: 12,
});
