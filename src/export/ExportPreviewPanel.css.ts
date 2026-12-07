import { globalStyle, style } from "@vanilla-extract/css";
import { theme } from "../shared/theme.css";

export const exportReview = style({
  flex: 1,
  minHeight: 0,
  width: "100%",
  maxWidth: 820,
  margin: "0 auto",
  padding: "16px 20px 0",
  display: "flex",
  flexDirection: "column",
});

export const reviewBanner = style({
  display: "flex",
  alignItems: "center",
  gap: 12,
  padding: "12px 14px",
  border: `1px solid ${theme.border.subtle}`,
  borderRadius: theme.radius.medium,
  background: theme.surface.panel,
  flexShrink: 0,
});

export const reviewBannerText = style({
  flex: 1,
  minWidth: 0,
});

export const reviewBody = style({
  flex: 1,
  minHeight: 0,
  overflowY: "auto",
  padding: "14px 0 20px",
  display: "flex",
  flexDirection: "column",
  gap: 10,
  scrollbarWidth: "thin",
});

export const reviewAttention = style({
  display: "grid",
  gridTemplateColumns: "minmax(0, 1fr)",
  justifyItems: "start",
  gap: 8,
});

export const reviewGroup = style({
  border: `1px solid ${theme.border.subtle}`,
  borderRadius: theme.radius.medium,
  background: theme.surface.panel,
  overflow: "hidden",
});

export const reviewGroupHead = style({
  padding: "8px 12px",
  background: theme.surface.subtle,
  borderBottom: `1px solid ${theme.border.subtle}`,
});

export const reviewGroupTitle = style({
  display: "flex",
  alignItems: "center",
  gap: 8,
});

export const reviewProjectCard = style({
  display: "grid",
  gap: 10,
  padding: "12px 14px",
  border: `1px solid ${theme.border.subtle}`,
  borderRadius: theme.radius.medium,
  background: theme.surface.panel,
});

export const reviewProjectHead = style({
  display: "flex",
  alignItems: "center",
  gap: 7,
  fontSize: 13,
});

export const reviewProjectPath = style({
  marginTop: 5,
  fontSize: 12,
  overflowWrap: "anywhere",
});

export const suggestedActions = style({
  display: "flex",
  flexWrap: "wrap",
  gap: 6,
});

export const projectActionLabel = style({
  minWidth: 0,
  overflow: "hidden",
  textOverflow: "ellipsis",
});

export const workspaceDisclosure = style({
  display: "block",
});

export const workspaceSummary = style({
  display: "flex",
  alignItems: "center",
  gap: 6,
  padding: "8px 12px",
  background: theme.surface.subtle,
  fontSize: 12.5,
  fontWeight: 600,
  cursor: "pointer",
  listStyle: "none",
  selectors: {
    "&::-webkit-details-marker": { display: "none" },
    "&:focus-visible": {
      outline: `2px solid ${theme.accent.base}`,
      outlineOffset: -2,
    },
  },
});

export const workspaceChevron = style({
  flexShrink: 0,
  color: theme.text.muted,
  selectors: {
    [`${workspaceDisclosure}[open] > ${workspaceSummary} > &`]: {
      transform: "rotate(90deg)",
    },
  },
});

export const workspaceList = style({
  display: "grid",
  gap: 8,
  padding: 10,
  borderTop: `1px solid ${theme.border.subtle}`,
});

export const reviewFooter = style({
  display: "flex",
  alignItems: "center",
  justifyContent: "flex-end",
  flexWrap: "wrap",
  gap: "10px 16px",
  padding: "12px 0",
  borderTop: `1px solid ${theme.border.subtle}`,
  flexShrink: 0,
});

export const reviewFooterActions = style({
  display: "flex",
  alignItems: "center",
  gap: 8,
});

globalStyle(`${reviewBannerText} h1`, {
  margin: 0,
  fontSize: 15.5,
  fontWeight: 650,
  letterSpacing: "-0.015em",
});

globalStyle(`${reviewBannerText} h1:focus`, {
  outline: "none",
});

globalStyle(`${reviewProjectCard} > h3`, {
  margin: 0,
  fontSize: 13.5,
  fontWeight: 650,
});

globalStyle(`${reviewBody} > *`, {
  flexShrink: 0,
});

globalStyle(`${reviewAttention} > button`, {
  maxWidth: "100%",
});

globalStyle(`${reviewAttention} > :not(button)`, {
  justifySelf: "stretch",
});

globalStyle(`${reviewGroupTitle} h3`, {
  margin: 0,
  fontSize: 12.5,
  fontWeight: 600,
});
