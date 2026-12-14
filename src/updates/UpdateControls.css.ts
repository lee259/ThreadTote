import { keyframes, style } from "@vanilla-extract/css";
import { theme } from "../shared/theme.css";

export const row = style({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  flexWrap: "wrap",
  gap: "10px 16px",
});

export const info = style({
  minWidth: 0,
  flex: 1,
  display: "grid",
  gap: 2,
});

export const title = style({
  margin: 0,
  color: theme.text.primary,
  fontSize: 13,
  fontWeight: 600,
});

export const message = style({
  margin: 0,
  color: theme.text.muted,
  fontSize: 12,
  lineHeight: 1.4,
  overflowWrap: "anywhere",
});

export const availableMessage = style([message, { color: theme.accent.text, fontWeight: 550 }]);
export const error = style([message, { color: theme.danger.text }]);

export const actions = style({
  display: "flex",
  alignItems: "center",
  gap: 8,
  flexShrink: 0,
});

export const progressPanel = style({
  display: "grid",
  width: "100%",
  minWidth: 0,
  gap: 8,
});

export const progressLabel = style({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  flexWrap: "wrap",
  gap: "4px 12px",
});

export const progressMeta = style({
  display: "inline-flex",
  alignItems: "center",
  flexWrap: "wrap",
  gap: 6,
  color: theme.text.secondary,
  fontSize: 12,
  fontVariantNumeric: "tabular-nums",
});

export const track = style({ backgroundColor: theme.border.subtle });
export const fill = style({ backgroundColor: theme.accent.base });

const sweep = keyframes({
  from: { transform: "translateX(0)" },
  to: { transform: "translateX(212%)" },
});
export const indeterminate = style([fill, {
  animation: `${sweep} 1.1s ease-in-out infinite alternate`,
  "@media": { "(prefers-reduced-motion: reduce)": { animation: "none", transform: "translateX(106%)" } },
}]);

export const banner = style({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 6,
  minHeight: "var(--control-height)",
  minWidth: 0,
  width: "100%",
  maxWidth: "100%",
  padding: "0 10px",
  borderRadius: theme.radius.small,
  border: `1px solid ${theme.border.subtle}`,
  background: theme.surface.panel,
  selectors: {
    "&:has(button + button)": {
      paddingRight: 0,
    },
  },
});

export const bannerAction = style({
  display: "inline-flex",
  alignItems: "center",
  gap: 7,
  minWidth: 0,
  flex: 1,
  padding: 0,
  border: 0,
  background: "transparent",
  color: theme.text.primary,
  fontSize: 12,
  fontWeight: 500,
  textAlign: "left",
  cursor: "pointer",
  ":hover": {
    color: theme.accent.text,
  },
  ":disabled": {
    opacity: 0.5,
    cursor: "not-allowed",
    color: theme.text.primary,
  },
  ":focus-visible": {
    outline: `2px solid ${theme.accent.base}`,
    outlineOffset: 2,
    borderRadius: theme.radius.small,
  },
});

export const bannerDot = style({
  width: 6,
  height: 6,
  borderRadius: "50%",
  background: theme.accent.base,
  flexShrink: 0,
});

export const bannerText = style({
  minWidth: 0,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});
