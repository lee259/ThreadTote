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

export const pathLine = style({ display: "flex", alignItems: "center", minWidth: 0, gap: 4 });
export const routePath = style({
  userSelect: "text", minWidth: 0, display: "-webkit-box", WebkitBoxOrient: "vertical", WebkitLineClamp: 2, overflow: "hidden",
  color: theme.text.secondary,
  fontSize: 12,
  overflowWrap: "anywhere",
});

export const routeActions = style({
  display: "flex",
  alignItems: "center",
  flexWrap: "wrap",
  gap: "var(--action-gap)",
  marginInlineStart: "auto",
  justifyContent: "flex-end",
});

export const dropArea = style({
  display: "grid", alignContent: "center", justifyItems: "center", gap: 12, width: "100%", textAlign: "center",
  font: "inherit", color: "inherit", background: theme.surface.canvas, cursor: "pointer",
  minHeight: "clamp(160px, 32vh, 300px)", padding: 24,
  border: `1px dashed ${theme.border.strong}`, borderRadius: theme.radius.medium,
  transition: "border-color 120ms ease, background-color 120ms ease",
  selectors: {
    "&:hover:not(:disabled)": { borderColor: theme.accent.base, background: theme.surface.subtle },
    "&:focus-visible": { outline: `2px solid ${theme.accent.base}`, outlineOffset: 2 },
    "&:disabled": { opacity: 0.6, cursor: "not-allowed" },
    '&[data-dragging="true"]': { borderColor: theme.accent.base, background: theme.accent.surface },
  },
});
