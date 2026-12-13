import { style } from "@vanilla-extract/css";
import { theme } from "../shared/theme.css";

export const setupShell = style({
  flex: 1,
  minHeight: 0,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  padding: 24,
  overflowY: "auto",
});

export const setupCard = style({
  width: "100%",
  maxWidth: 480,
  border: `1px solid ${theme.border.subtle}`,
  borderRadius: theme.radius.medium,
  background: theme.surface.panel,
  padding: "22px 24px",
  display: "grid",
  gap: 14,
});

export const setupTitle = style({
  margin: 0,
  fontSize: 20,
  fontWeight: 600,
  color: theme.text.primary,
});

export const setupDesc = style({
  margin: 0,
  fontSize: 13,
  lineHeight: 1.5,
  color: theme.text.secondary,
});
