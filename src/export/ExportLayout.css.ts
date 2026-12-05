import { style } from "@vanilla-extract/css";
import { windowWidth } from "../shared/theme.css";

export const exportWorkbench = style({
  flex: 1,
  minHeight: 0,
  display: "grid",
  gridTemplateColumns: "minmax(0, 1fr) 296px",
  "@media": {
    [windowWidth.narrow]: { gridTemplateColumns: "minmax(0, 1fr) 252px" },
    [windowWidth.compact]: {
      gridTemplateColumns: "minmax(0, 1fr)",
      gridTemplateRows: "minmax(0, 1fr) auto",
    },
  },
});
