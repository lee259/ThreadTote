import { style } from "@vanilla-extract/css";
import { theme } from "../shared/theme.css";

export const list = style({
  maxHeight: "min(40vh, 380px)", overflowY: "auto", overflowWrap: "anywhere",
  borderRadius: theme.radius.small, border: `1px solid ${theme.border.subtle}`,
  selectors: { "&:focus-visible": { outline: `2px solid ${theme.accent.base}` } },
});
export const row = style({
  display: "grid", gap: 7, padding: "10px 12px", fontSize: 12,
  selectors: { "& + &": { borderTop: `1px solid ${theme.border.subtle}` } },
});
export const path = style({
  display: "grid", gridTemplateColumns: "72px minmax(0, 1fr)", gap: 6, color: theme.text.secondary,
});
export const keep = style({ color: theme.success.text });
export const remove = style({ color: theme.danger.text });
export const error = style({ color: theme.danger.text, overflowWrap: "anywhere" });

export const destination = style({ overflowWrap: "anywhere", color: theme.text.secondary, fontSize: 12 });
export const device = style({
  padding: "8px 12px", fontSize: 12, fontVariantNumeric: "tabular-nums",
  selectors: { "& + &": { borderTop: `1px solid ${theme.border.subtle}` } },
});
