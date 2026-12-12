import { Loader } from "@mantine/core";
import { useReducedMotion } from "@mantine/hooks";
import { useEffect, useState } from "react";
import { useLanguage } from "../i18n/i18n";
import * as styles from "./Workbench.css";

// Keep one clock across consecutive phases of the same check.
export function ScanStatus({ label, immediate = false }: { label: string; immediate?: boolean }) {
  const { t } = useLanguage();
  const reduced = useReducedMotion();
  const [elapsed, setElapsed] = useState(0);
  const [visible, setVisible] = useState(immediate);
  useEffect(() => {
    const start = performance.now();
    const reveal = window.setTimeout(() => setVisible(true), 300);
    const tick = window.setInterval(() => setElapsed(Math.floor((performance.now() - start) / 1000)), 1000);
    return () => {
      window.clearTimeout(reveal);
      window.clearInterval(tick);
    };
  }, []);
  if (!visible) return null;
  return <span className={styles.scanStatus}>
    {!reduced && <Loader size={13} aria-hidden="true" />}
    <span role="status">{label}</span>
    {elapsed >= 3 && <span aria-hidden="true">{t("{0}s elapsed", elapsed)}</span>}
  </span>;
}
