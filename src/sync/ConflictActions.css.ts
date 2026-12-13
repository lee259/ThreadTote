import { style } from "@vanilla-extract/css";
import { theme } from "../shared/theme.css";

export const list = style({ maxHeight: "45vh", overflowY: "auto" });
export const row = style({
  display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap",
  paddingBlock: 12, borderTop: `1px solid ${theme.border.subtle}`,
});
export const copy = style({
  display: "grid", minWidth: 0, flex: "1 1 220px", gap: 4, fontSize: 12, overflowWrap: "anywhere", color: theme.text.secondary,
});
export const path = style({ fontSize: 13, color: theme.text.primary, overflowWrap: "anywhere", userSelect: "text" });
export const backups = style({ display: "grid", gap: 4, maxHeight: "16vh", overflowY: "auto" });
