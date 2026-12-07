import { style } from "@vanilla-extract/css";
import { theme } from "../shared/theme.css";

export const card = style({
  padding: 12,
  minWidth: 0,
  background: theme.surface.panel,
  border: `1px solid ${theme.border.subtle}`,
  borderRadius: theme.radius.medium,
});

export const cardHeader = style({
  display: "flex",
  justifyContent: "space-between",
  alignItems: "center",
  gap: 4,
  flexWrap: "wrap",
  marginBottom: 10,
});

export const detailsAction = style({ minHeight: 26 });

export const metrics = style({
  display: "grid",
  gap: 8,
  gridTemplateColumns: "1fr 1fr",
  margin: 0,
  padding: "8px 10px",
  background: theme.surface.subtle,
  borderRadius: theme.radius.small,
});

export const metric = style({
  display: "flex",
  flexDirection: "column-reverse",
  color: theme.text.secondary,
  fontSize: 12,
  gap: 2,
});
export const metricValue = style({
  margin: 0,
  color: theme.text.primary,
  fontSize: 24,
  fontWeight: 650,
  fontVariantNumeric: "tabular-nums",
  lineHeight: 1.1,
});
export const inventory = style({
  color: theme.text.secondary,
  fontSize: 12,
  margin: "8px 0 0",
  lineHeight: 1.4,
});
export const inventoryRow = style({
  display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8, padding: "3px 2px",
});
export const inventoryValue = style({ margin: 0, color: theme.text.primary, fontVariantNumeric: "tabular-nums" });

export const countTotal = style({ color: theme.text.muted, fontSize: "0.85em", whiteSpace: "nowrap" });



export const options = style({ display: "grid", gap: 10, paddingTop: 6 });

export const primaryGroup = style({ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 10 });
export const savedPath = style({ margin: 0, overflowWrap: "anywhere" });
