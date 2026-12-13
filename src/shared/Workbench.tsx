import { Paper } from "@mantine/core";
import type { ReactNode } from "react";
import * as styles from "./Workbench.css";

export function WorkbenchLayout({ children, single = false }: { children: ReactNode; single?: boolean }) {
  return <div className={single ? styles.detailPane : styles.workbench}>{children}</div>;
}

export function WorkbenchFooter({ children }: { children: ReactNode }) {
  return (
    <footer className="stage-footer">
      <div className={styles.footerContent}>{children}</div>
    </footer>
  );
}

interface WorkbenchEndpoint {
  label: string;
  value: string;
  path?: boolean;
}

export function WorkbenchRoute({ source, destination }: {
  source: WorkbenchEndpoint;
  destination: WorkbenchEndpoint;
}) {
  return (
    <Paper component="dl" className={styles.route}>
      {[source, destination].map(({ label, value, path }) => (
        <div className={styles.routeItem} key={label}>
          <dt>{label}</dt>
          <dd className={path ? `${styles.routeValue} mono` : styles.routeValue} title={value}>{value}</dd>
        </div>
      ))}
    </Paper>
  );
}
