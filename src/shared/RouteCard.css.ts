import { style } from "@vanilla-extract/css";
import { recipe } from "@vanilla-extract/recipes";
import { theme } from "./theme.css";

export const routeRows = style({
  border: `1px solid ${theme.border.subtle}`,
  borderRadius: theme.radius.medium,
  backgroundColor: theme.surface.panel,
  overflow: "hidden",
  transition: "border-color 120ms ease, background-color 120ms ease",
  selectors: {
    '&[data-dragging="true"]': {
      borderColor: theme.accent.base,
      backgroundColor: theme.accent.surface,
    },
  },
});

export const routeRow = recipe({
  base: {
    display: "flex",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 10,
    padding: 12,
    transition: "background-color 120ms ease",
    selectors: {
      "& + &": { borderTop: `1px solid ${theme.border.subtle}` },
    },
  },
  variants: {
    state: {
      selectable: {
        cursor: "pointer",
        ":hover": { backgroundColor: theme.surface.subtle },
      },
      warning: {
        backgroundColor: theme.warning.surface,
      },
    },
  },
});

export const routeText = style({
  display: "grid",
  gap: 2,
  flex: "1 1 180px",
  minWidth: 0,
  overflowWrap: "anywhere",
  fontSize: 13,
});

export const routeTitleRow = style({
  display: "flex",
  alignItems: "center",
  flexWrap: "wrap",
  gap: 6,
});

export const routePath = style({
  color: theme.text.secondary,
  fontSize: 12,
  overflowWrap: "anywhere",
});

export const routeActions = style({
  display: "flex",
  alignItems: "center",
  flexWrap: "wrap",
  gap: 6,
});
