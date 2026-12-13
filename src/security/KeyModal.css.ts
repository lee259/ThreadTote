import { globalStyle, style } from "@vanilla-extract/css";
import { theme } from "../shared/theme.css";

export const resultBox = style({
  padding: 12,
  borderRadius: theme.radius.medium,
  border: `1px solid ${theme.border.subtle}`,
  background: theme.surface.subtle,
});

export const savedPath = style({
  display: "grid",
  gap: 3,
});

export const savedLabel = style({
  fontSize: 12,
  fontWeight: 600,
  color: theme.text.secondary,
});

globalStyle(`${savedPath} code`, {
  fontSize: 12,
  overflowWrap: "anywhere",
  color: theme.text.muted,
});

export const error = style({ color: theme.danger.text, fontSize: 13, overflowWrap: "anywhere" });
