import { style } from "@vanilla-extract/css";
import { recipe } from "@vanilla-extract/recipes";
import { theme, windowWidth } from "./theme.css";

export const routeGrid = style({
  display: "grid",
  gridTemplateColumns: "minmax(0, 1fr) auto minmax(0, 1fr)",
  alignItems: "stretch",
  gap: 8,
  "@media": {
    [windowWidth.compact]: { gridTemplateColumns: "minmax(0, 1fr)" },
  },
});

export const routeArrow = style({
  display: "grid",
  placeItems: "center",
  width: 22,
  color: theme.text.muted,
  opacity: 0.65,
  "@media": {
    [windowWidth.compact]: { width: "auto", height: 16, transform: "rotate(90deg)" },
  },
});

export const routeSlot = recipe({
  base: {
    display: "flex",
    flexDirection: "column",
    justifyContent: "space-between",
    gap: 10,
    padding: "12px 14px",
    border: `1px dashed ${theme.border.strong}`,
    borderRadius: theme.radius.medium,
    backgroundColor: theme.surface.panel,
    minWidth: 0,
    transition: "border-color 120ms ease, background-color 120ms ease",
  },
  variants: {
    state: {
      filled: { borderStyle: "solid", borderColor: theme.border.subtle },
      selectable: {
        cursor: "pointer",
        ":hover": { borderColor: theme.accent.base, backgroundColor: theme.surface.subtle },
      },
    },
  },
});
