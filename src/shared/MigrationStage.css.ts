import { style } from "@vanilla-extract/css";
import { theme, windowWidth } from "./theme.css";

export const body = style({
  flex: 1,
  minHeight: 0,
  overflowY: "auto",
  padding: "clamp(16px, 3vw, 32px)",
  "@media": { [windowWidth.compact]: { padding: 12 } },
});

export const stage = style({
  maxWidth: 760,
  marginInline: "auto",
  background: theme.surface.panel,
  border: `1px solid ${theme.border.subtle}`,
  borderRadius: theme.radius.medium,
});

export const content = style({
  display: "grid",
  gap: 12,
  padding: "clamp(14px, 3vw, 24px)",
  "@media": { [windowWidth.compact]: { padding: 14, gap: 10 } },
});

export const intro = style({ display: "grid", gap: 6, marginBottom: 2 });

export const heading = style({
  margin: 0,
  fontSize: "clamp(19px, 2.6vw, 22px)",
  letterSpacing: "-0.025em",
  lineHeight: 1.2,
  color: theme.text.primary,
});

export const metadata = style({ color: theme.text.secondary, fontSize: 12, margin: 0, lineHeight: 1.5 });

export const detail = style({
  padding: "0 10px",
  border: `1px solid ${theme.border.subtle}`,
  borderRadius: theme.radius.small,
  selectors: { "&[open]": { paddingBottom: 10 } },
});

export const disclosure = style({
  display: "flex",
  alignItems: "center",
  minHeight: 34,
  gap: 7,
  cursor: "pointer",
  listStyle: "none",
  fontWeight: 600,
  fontSize: 13,
  selectors: {
    "&::-webkit-details-marker": { display: "none" },
  },
});

export const disclosureIcon = style({
  flexShrink: 0,
  color: theme.text.muted,
  selectors: { [`details[open] > ${disclosure} > &`]: { transform: "rotate(90deg)" } },
});

export const footer = style({
  display: "flex",
  gap: 8,
  justifyContent: "space-between",
  alignItems: "center",
  flexWrap: "wrap",
  background: theme.surface.subtle,
  borderTop: `1px solid ${theme.border.subtle}`,
  borderRadius: `0 0 ${theme.radius.medium} ${theme.radius.medium}`,
  padding: "12px clamp(14px, 3vw, 24px)",
});
