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
