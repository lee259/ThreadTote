import { style } from "@vanilla-extract/css";
import { recipe } from "@vanilla-extract/recipes";
import { theme } from "../shared/theme.css";

export const panel = recipe({
  base: {
    display: "grid",
    gap: 6,
    padding: "6px 8px",
    color: theme.text.secondary,
    fontSize: 12,
  },
  variants: {
    available: {
      true: {
        backgroundColor: theme.accent.surface,
        borderRadius: theme.radius.small,
      },
    },
  },
});

export const message = style({ margin: 0, overflowWrap: "anywhere" });
export const availableMessage = style([message, { color: theme.accent.text, fontWeight: 600 }]);
export const error = style([message, { color: theme.danger.text }]);

export const actions = style({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 4,
  minWidth: 0,
});

export const progressLabel = style([actions, { fontVariantNumeric: "tabular-nums" }]);

export const check = style({
  paddingInline: 2,
  color: theme.text.secondary,
  ":hover": { backgroundColor: theme.surface.hover },
});

export const install = style({
  minWidth: 0,
  flex: 1,
  paddingInline: 4,
  fontSize: 12,
});

export const track = style({ backgroundColor: theme.border.subtle });
export const fill = style({ backgroundColor: theme.accent.base });
