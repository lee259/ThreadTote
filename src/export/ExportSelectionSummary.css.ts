import { globalStyle, style } from "@vanilla-extract/css";
import { theme, windowWidth } from "../shared/theme.css";

export const exportInspector = style({
  display: "flex",
  flexDirection: "column",
  minWidth: 0,
  minHeight: 0,
  background: theme.surface.subtle,
  borderLeft: `1px solid ${theme.border.subtle}`,
  "@media": {
    [windowWidth.compact]: {
      borderLeft: 0,
      borderTop: `1px solid ${theme.border.subtle}`,
      maxHeight: "min(210px, 36vh)",
    },
  },
});

export const inspectorHead = style({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 8,
  minHeight: 39,
  padding: "0 16px",
  borderBottom: `1px solid ${theme.border.subtle}`,
  flexShrink: 0,
  "@media": {
    [windowWidth.compact]: {
      paddingBlock: 6,
    },
  },
});

export const inspectorHeadTitle = style({
  display: "flex",
  alignItems: "center",
  gap: 8,
});

export const inspectorList = style({
  flex: 1,
  minHeight: 0,
  overflowY: "auto",
  padding: "12px 16px",
  scrollbarWidth: "thin",
  "@media": {
    [windowWidth.compact]: {
      paddingBlock: 6,
    },
  },
});

export const inspectorEmpty = style({
  padding: "20px 0",
  textAlign: "center",
});

export const inspectorGroups = style({
  display: "flex",
  flexDirection: "column",
  gap: 14,
});

export const inspectorSuggestions = style({
  display: "grid",
  minWidth: 0,
  gap: 4,
  overflowWrap: "anywhere",
});

export const inspectorGroupTitle = style({
  display: "flex",
  justifyContent: "space-between",
  marginBottom: 4,
  fontSize: 11,
  fontWeight: 600,
  color: theme.text.muted,
});

export const inspectorItems = style({
  margin: 0,
  padding: 0,
  listStyle: "none",
  display: "flex",
  flexDirection: "column",
});

export const inspectorChip = style({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 6,
  padding: "4px 2px 4px 6px",
  borderRadius: theme.radius.small,
  fontSize: 12,
  transition: "background-color 100ms ease",
  selectors: {
    "&:hover": {
      background: theme.surface.hover,
    },
  },
});

export const inspectorRemoveBtn = style({
  color: theme.text.muted,
  flexShrink: 0,
  opacity: 0,
  transition: "opacity 100ms ease, background-color 100ms ease, color 100ms ease",
  selectors: {
    [`${inspectorChip}:hover &, ${inspectorChip}:focus-within &, &:focus-visible`]: {
      opacity: 1,
    },
    "&:hover": {
      background: theme.surface.hover,
      color: theme.danger.text,
    },
  },
});

export const inspectorChipText = style({
  flex: 1,
  minWidth: 0,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
  color: theme.text.primary,
});

export const exportOptions = style({
  borderTop: `1px solid ${theme.border.subtle}`,
  background: theme.surface.subtle,
  padding: "0 16px",
  flexShrink: 0,
});

export const exportOptionsHeading = style({
  display: "inline-flex",
  alignItems: "center",
  gap: 5,
});

export const exportOptionsChevron = style({
  color: theme.text.muted,
  transition: "transform 140ms ease",
  selectors: {
    [`${exportOptions}[open] &`]: { transform: "rotate(90deg)" },
  },
});

export const exportOptionsStatus = style({
  fontSize: 11.5,
  fontWeight: 450,
  color: theme.text.muted,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

export const exportOptionsBody = style({
  display: "grid",
  gap: 10,
  padding: "2px 0 12px",
});

globalStyle(`${inspectorHead} h2`, {
  margin: 0,
  fontSize: 12.5,
  fontWeight: 600,
  color: theme.text.secondary,
});

globalStyle(`${exportOptions} summary`, {
  listStyle: "none",
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 8,
  padding: "10px 0",
  cursor: "pointer",
  fontSize: 12.5,
  fontWeight: 550,
  color: theme.text.primary,
  userSelect: "none",
});

globalStyle(`${exportOptions} summary::-webkit-details-marker`, {
  display: "none",
});
