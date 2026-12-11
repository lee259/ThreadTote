import { inlineNote, pill } from "../shared/appearance.css";
import * as styles from "./RestoreView.css";
import { useEffect, useRef } from "react";
import { IconAlertTriangle, IconTerminal } from "../shared/icons";
import { Button, CopyButton } from "@mantine/core";
import { useLanguage } from "../i18n/i18n";
import { formatSize } from "../shared/format";
import type { MemoryStore, MemoryVerification, SessionVerification } from "../tauri/protocol";

export function MemoryPanel({ stores, check, onVerify, onPickCodex, codexBin, disabled }: {
  stores: MemoryStore[];
  check?: MemoryVerification;
  onVerify?: () => void;
  onPickCodex?: () => void;
  codexBin?: string;
  disabled: boolean;
}) {
  const { t, errorText } = useLanguage();
  if (!stores.length) return null;
  const canVerify = onVerify && stores.some(store => store.launch_command);

  return (
    <section className="verify-panel" aria-label={t("Codex memories")}>
      <div className={styles.verifyPanelHead}>
        <div>
          <h3>{t("Codex memories")}</h3>
          <p className="view-subtitle">{onVerify
            ? t("Verification checks the summary in an isolated Codex session without a model request.")
            : t("Memory files will be kept in a separate Codex home. Existing memory stays in place.")}</p>
        </div>
        {canVerify && (
          <div className={styles.verifyPanelActions}>
            <Button size="xs" variant="default" disabled={disabled} onClick={onPickCodex}>{t("Choose Codex CLI")}</Button>
            <Button size="xs" disabled={disabled} onClick={onVerify}>{t("Verify memories")}</Button>
          </div>
        )}
      </div>
      {canVerify && codexBin && <div className={[styles.cliPathChip, "mono"].join(" ")} title={codexBin}>Codex CLI: {codexBin}</div>}
      <ul className="mono-file-list" aria-label={t("Memory stores")}>
        {stores.map(store => {
          const verified = check?.verified.find(item => item.version === store.version);
          const failure = check?.failed.find(item => item.version === store.version);
          const command = verified?.launch_command ?? store.launch_command;
          const status = verified ? t("Summary verified by Codex")
            : failure ? errorText(failure.reason)
              : t({
                will_restore: "Will restore to the isolated Codex home",
                restored_unverified: "Files restored. Summary verification pending.",
                summary_missing: "Archive only. The memory summary was not included.",
                summary_unsupported: "Archive only. The memory summary format is unsupported.",
              }[store.status]);
          return (
            <li key={store.version} className="restore-resume-item">
              <div>
                <strong>{store.version} · {t("Files: {0}", store.files)} · {formatSize(store.bytes)}</strong>
                <div className="view-subtitle item-preview-path mono">{store.path}</div>
                <div className="view-subtitle" aria-live="polite">{status}</div>
              </div>
              {command && (
                <CopyCommand command={command} label={t("Copy memory launch command")} ariaLabel={t("Copy {0} memory launch command", store.version)} />
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function CopyCommand({ command, label, ariaLabel, primary = false }: {
  command: string;
  label: string;
  ariaLabel?: string;
  primary?: boolean;
}) {
  const { t } = useLanguage();
  return (
    <CopyButton value={command}>
      {({ copied, copy }) => (
        <Button size="xs" variant={primary ? "light" : "default"} onClick={copy} aria-label={copied ? undefined : ariaLabel}>
          {copied ? t("Copied") : label}
        </Button>
      )}
    </CopyButton>
  );
}

export function VerificationList({
  label,
  values,
  tone,
}: {
  label: string;
  values: string[];
  tone?: "success" | "warning" | "neutral";
}) {
  if (!values.length) return null;
  return (
    <div className={styles.verifyGroup}>
      <div className={styles.verifyGroupHead}>
        <span>{label}</span>
        <span className={pill({ tone: tone ?? "neutral" })}>
          {values.length}
        </span>
      </div>
      <ul className="mono-file-list" aria-label={label}>
        {values.map(value => (
          <li key={value} className="mono">
            {value}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function SessionVerificationPanel({
  sessionCheck, sessionCheckError, codexBin, disabled, onPickCodex, onVerify,
}: {
  sessionCheck?: SessionVerification;
  sessionCheckError?: string;
  codexBin?: string;
  disabled: boolean;
  onPickCodex: () => void;
  onVerify: () => void;
}) {
  const { t, errorText } = useLanguage();
  const verificationSummary = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (sessionCheck || sessionCheckError) verificationSummary.current?.focus();
  }, [sessionCheck, sessionCheckError]);
  return (
    <section className="verify-panel" aria-label={t("Verify restored sessions")}>
      <div className={styles.verifyPanelHead}>
        <div>
          <h3>{t("Verify restored sessions")}</h3>
          <p className="view-subtitle">{t("Read session history in an isolated Codex environment without sending a model request.")}</p>
        </div>
        <div className={styles.verifyPanelActions}>
          <Button
            size="xs"
            variant="default"
            leftSection={<IconTerminal size={14} />}
            disabled={disabled}
            onClick={onPickCodex}
          >{t("Choose Codex CLI")}</Button>
          {sessionCheck && <Button size="xs" variant="default" disabled={disabled} onClick={onVerify}>{t("Verify with Codex")}</Button>}
        </div>
      </div>

      {codexBin && (
        <div className={[styles.cliPathChip, "mono"].join(" ")} title={codexBin}>
          Codex CLI: {codexBin}
        </div>
      )}

      {sessionCheckError && (
        <div className={inlineNote({ tone: "warning" })} role="alert" tabIndex={-1} ref={verificationSummary}>
          <IconAlertTriangle size={15} />
          <span className="item-preview-path">{sessionCheckError}</span>
        </div>
      )}

      {sessionCheck && (
        <div className="verify-results">
          <div className="verify-summary" role="status" tabIndex={-1} ref={verificationSummary}>{t("Codex readable: {0} · Verification failed: {1}", sessionCheck.verified.length, sessionCheck.failed.length)}</div>
          {sessionCheck.codex_client && (
            <div className={[styles.cliPathChip, "mono"].join(" ")}>{sessionCheck.codex_client}</div>
          )}
          {sessionCheck.verified.length > 0 && (
            <div className={styles.verifyGroup}>
              <div className={styles.verifyGroupHead}>{t("Verified sessions")}</div>
              <p className={["view-subtitle", styles.verifyGroupNote].join(" ")}>{t("History is readable. Run a resume command to continue, and sign in or configure your provider if prompted.")}</p>
              <ul className="mono-file-list" aria-label={t("Verified sessions")}>
                {sessionCheck.verified.map(item => (
                  <li key={item.id} className="restore-resume-item">
                    <div className={styles.restoreSessionMeta}>
                      {item.name && <strong>{item.name}</strong>}
                      <span className="mono">{t("{0} · Turns: {1}", item.id, item.turns_truncated ? `${item.turns}+` : item.turns)}</span>
                      {item.cwd && <span className="mono item-preview-path">{item.cwd}</span>}
                    </div>
                    {item.resume_command && (
                      <CopyCommand primary command={item.resume_command} label={t("Copy resume command")} ariaLabel={t("Copy resume command for {0}", item.id)} />
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <VerificationList
            label={t("Verification failed")}
            tone="warning"
            values={sessionCheck.failed.map(
              item => `${item.id} · ${errorText(item.reason)}`,
            )}
          />
          <VerificationList
            label={t("Archived only")}
            tone="neutral"
            values={sessionCheck.archive_only}
          />
        </div>
      )}
    </section>
  );
}
