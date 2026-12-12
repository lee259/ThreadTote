import { globalStyle, style } from "@vanilla-extract/css";
import { theme } from "../shared/theme.css";

export const home = style({ background: theme.surface.panel });
export const header = style({
  display: "flex", alignItems: "center", justifyContent: "space-between", padding: "12px 20px",
  borderBottom: `1px solid ${theme.border.subtle}`, gap: 12, flexShrink: 0,
});
globalStyle(`${header}:has([data-platform="macos"])`, { paddingLeft: 86 });
globalStyle(`${header} .sidebar-chrome`, { display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", justifyContent: "flex-end", flexShrink: 1 });
globalStyle(`${header} .sidebar-brand-bar`, { order: 1, height: "auto", padding: 0 });
globalStyle(`${header} .sidebar-chrome[data-platform] .sidebar-mode-nav`, { padding: 0, border: 0 });
globalStyle(`${header} .migration-tabs`, { width: 240 });
export const scroll = style({ overflowY: "auto", minHeight: 0, flex: 1 });
export const content = style({ maxWidth: 732, margin: "0 auto", padding: "clamp(16px, 5vh, 44px) 32px 24px" });
export const tools = style({ display: "flex", gap: 10, alignItems: "center", marginBottom: 14 });
globalStyle(`${tools} h1`, { margin: 0, fontSize: 14, fontWeight: 550, color: theme.text.secondary });
globalStyle(`${tools} button`, { marginLeft: "auto" });
export const footer = style({ display: "flex", alignItems: "center", gap: 8 });
export const links = style({ display: "flex", alignItems: "center", gap: 4, flexWrap: "wrap", marginTop: 16 });
globalStyle(`${links} > :first-child`, { marginRight: "auto" });
export const destination = style({ flex: 1, minWidth: 0, color: theme.text.secondary, fontSize: 13 });
globalStyle(`${destination} button`, { display: "flex", alignItems: "center", gap: 8, padding: 0, maxWidth: "100%", height: 34, background: "none", color: "inherit", font: "inherit", cursor: "pointer", border: 0 });
globalStyle(`${destination} button:hover`, { color: theme.accent.text });
globalStyle(`${destination} span`, { display: "block", textOverflow: "ellipsis", whiteSpace: "nowrap", overflow: "hidden" });
