import { pill } from "../shared/appearance.css";
import styles from "./SyncView.module.css";
import { useLanguage } from "../i18n/i18n";
import { parseSessionPath } from "../shared/format";
import type { SyncReport } from "../tauri/protocol";

const SYNC_LABELS: Record<SyncReport["sessions"][number]["action"], string> = {
  new: "New session",
  fast_forward: "Update session",
  unchanged: "Already synced",
  target_ahead: "Destination is ahead",
  conflict: "Conflict, destination kept",
  unmapped: "Could not map work directory",
};

const SYNC_ORDER = [
  "conflict",
  "unmapped",
  "target_ahead",
  "new",
  "fast_forward",
  "unchanged",
] as const;

export function SyncChanges({ report, applied }: { report: SyncReport; applied: boolean }) {
  const { t, errorText } = useLanguage();
  const written = new Set(report.applied);
  const writeErrors = new Map(report.errors?.map(error => [error.id, error.reason]));
  const readErrors = new Map(report.verification?.failed.map(error => [error.id, error.reason]));
  const readable = new Set(report.verification?.verified.map(item => item.id));
  const rows = SYNC_ORDER.flatMap(action =>
    report.sessions.filter(session => session.action === action),
  );

  if (rows.length === 0) {
    return <p className="view-subtitle">{t("This bundle has no sessions.")}</p>;
  }

  return (
    <ul className={styles.syncChanges} aria-label={t("Session changes list")}>
      {rows.map(session => {
        const parsed = parseSessionPath(session.path, session.id);
        const writes = session.action === "new" || session.action === "fast_forward";
        const writeError = writeErrors.get(session.id);
        const readError = readErrors.get(session.id);
        const didWrite = written.has(session.id);
        const label =
          applied && writes
            ? didWrite
              ? t("Written")
              : t("Write failed")
            : t(SYNC_LABELS[session.action]);
        const attention = session.action === "conflict" || session.action === "unmapped" || session.action === "target_ahead";
        const tone = applied && writes ? (didWrite ? "success" : "danger") : attention ? "warning" : "neutral";

        return (
          <li key={session.id} className={styles.syncChange}>
            <div className={styles.syncChangeMain} title={session.path}>
              <div className={styles.syncChangeFile}>
                <span className={[styles.syncChangeName, "tabular"].join(" ")}>{parsed.title}</span>
                {parsed.shortId && (
                  <span className={[styles.syncChangeId, "mono"].join(" ")}>{parsed.shortId}</span>
                )}
              </div>
              <span className={[styles.syncChangePath, "mono"].join(" ")}>{session.path}</span>
            </div>
            <div className={styles.syncChangeStatus}>
              <span
                className={pill({ tone: tone })}
              >
                {label}
              </span>
              {readable.has(session.id) && <span className={pill({ tone: "success" })}>{t("Codex readable")}</span>}
              {readError && <span className={pill({ tone: "danger" })}>{t("Verification failed")}</span>}
            </div>
            {writeError && <span className={styles.syncChangeError}>{errorText(writeError)}</span>}
            {readError && <span className={styles.syncChangeError}>{errorText(readError)}</span>}
          </li>
        );
      })}
    </ul>
  );
}
