import { style } from "@vanilla-extract/css";
import { theme } from "../shared/theme.css";

export const project = style({
  padding: "12px 14px", border: `1px solid ${theme.border.subtle}`,
  borderRadius: theme.radius.medium, background: theme.surface.panel,
});
export const device = style({
  display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: theme.text.secondary,
});
export const commit = style({ fontSize: 11.5, color: theme.text.muted });
export const source = style({ color: theme.text.secondary, fontSize: 12 });
export const branch = style({ minWidth: 0, maxWidth: "100%" });
export const branchName = style({ overflow: "hidden", textOverflow: "ellipsis" });
export const match = style({
  padding: "5px 8px", fontSize: 12, color: theme.success.text, background: theme.success.surface,
  borderRadius: theme.radius.small,
});

export const body = style({ overflowWrap: "anywhere", fontSize: 13 });
