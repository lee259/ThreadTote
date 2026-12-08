import { style } from "@vanilla-extract/css";
import { theme } from "../shared/theme.css";

export const preferences = style({
  display: "flex",
  flexDirection: "column",
});

export const row = style({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "10px 16px",
  padding: "11px 0",
  selectors: {
    "& + &": { borderTop: `1px solid ${theme.border.subtle}` },
  },
});

export const label = style({
  color: theme.text.primary,
  fontSize: 13,
  fontWeight: 500,
});

export const option = style({
  display: "inline-flex",
  alignItems: "center",
  gap: 5,
  fontSize: 12.5,
});

export const updateRow = style({
  borderTop: `1px solid ${theme.border.subtle}`,
  padding: "12px 0 2px",
});

export const about = style({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 12,
  borderBottom: `1px solid ${theme.border.subtle}`,
  padding: "4px 0 14px",
  marginBottom: 2,
});

export const aboutBrand = style({
  display: "flex",
  alignItems: "center",
  gap: 10,
  minWidth: 0,
});

export const aboutIcon = style({
  flexShrink: 0,
  borderRadius: theme.radius.medium,
});

export const aboutCopy = style({
  display: "grid",
  gap: 2,
  minWidth: 0,
});

export const aboutTitle = style({
  display: "inline-flex",
  alignItems: "baseline",
  gap: 6,
  fontSize: 13.5,
  fontWeight: 650,
  letterSpacing: "-0.01em",
  color: theme.text.primary,
});

export const aboutVersion = style({
  fontSize: 11.5,
  fontWeight: 500,
  fontVariantNumeric: "tabular-nums",
  color: theme.text.muted,
});

export const aboutMeta = style({
  fontSize: 12,
  color: theme.text.muted,
});

export const aboutLinks = style({
  display: "inline-flex",
  alignItems: "center",
  gap: 8,
  flexShrink: 0,
});

export const aboutLink = style({
  fontSize: 12,
  fontWeight: 500,
  color: theme.text.secondary,
  textDecoration: "none",
  transition: "color 120ms ease",
  selectors: {
    "&:hover": {
      color: theme.accent.text,
      textDecoration: "underline",
    },
    "&:focus-visible": {
      outline: `2px solid ${theme.accent.base}`,
      outlineOffset: 2,
      borderRadius: 4,
    },
  },
});
