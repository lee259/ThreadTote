import { style } from "@vanilla-extract/css";
import { theme } from "../shared/theme.css";

export const preferences = style({
  border: `1px solid ${theme.border.subtle}`,
  borderRadius: theme.radius.medium,
  backgroundColor: theme.surface.subtle,
});

export const row = style({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "10px 16px",
  padding: "12px 14px",
  selectors: {
    "& + &": { borderTop: `1px solid ${theme.border.subtle}` },
  },
});

export const label = style({
  color: theme.text.primary,
  fontSize: 13,
  fontWeight: 600,
});

export const option = style({
  display: "inline-flex",
  alignItems: "center",
  gap: 5,
});

export const updateRow = style({
  borderTop: `1px solid ${theme.border.subtle}`,
  padding: "12px 14px",
});
export const sectionHeading = style([label, { margin: "0 0 6px" }]);
