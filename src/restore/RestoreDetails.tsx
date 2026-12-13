import * as stage from "../shared/MigrationStage.css";
import { IconChevronRight } from "../shared/icons";
import * as styles from "./RestoreView.css";
import { Button } from "@mantine/core";
import { useLanguage } from "../i18n/i18n";
import type { ConfigurationAction, ConfigurationPlan, FileReference, RestoreReport } from "../tauri/protocol";
import { CopyCommand, VerificationList } from "./RestoreVerification";

export function ReferenceList({ references, onRelink, disabled }: {
  references: FileReference[];
  onRelink?: (source: string) => void;
  disabled: boolean;
}) {
  const { t } = useLanguage();
  const bySource = new Map<string, FileReference>();
  for (const item of references) {
    if (!bySource.has(item.source) || item.status !== "archive_only") bySource.set(item.source, item);
  }
  const sources = [...bySource.values()];
  if (!sources.length) return null;
  return (
    <section className="verify-panel">
      <h3>{t("Knowledge and attachment links")}</h3>
      <ul className="mono-file-list restore-file-scroll" aria-label={t("Knowledge and attachment links")}>
        {sources.map(item => (
          <li key={item.source} className="restore-resume-item">
            <div>
              <div className="item-preview-path mono">{item.source}</div>
              <p className="view-subtitle item-preview-path">{item.target || (item.status === "archive_only" ? t("Archive-only session") : t("Source file needs a link"))}</p>
            </div>
            {onRelink && item.status !== "archive_only" ? (
              <Button variant="default" disabled={disabled} onClick={() => onRelink(item.source)}>{t("Relink file")}</Button>
            ) : item.target ? (
              <CopyCommand command={item.target} label={t("Copy file path")} />
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function ClaudeProfile({ profile, restored }: {
  profile?: RestoreReport["claude_profile"];
  restored: boolean;
}) {
  const { t } = useLanguage();
  if (!profile || (!profile.settings && !profile.memories.length)) return null;
  return (
    <section className="verify-panel" aria-label={t("Claude Code profile")}>
      <div className={styles.verifyPanelHead}><h3>{t("Claude Code profile")}</h3></div>
      {profile.settings && (
        <p className="view-subtitle">{t(restored
          ? "Portable preferences restored to the isolated profile."
          : "Restore portable preferences to the isolated profile.")}</p>
      )}
      {profile.memories.map(memory => (
        <div key={memory.source} className="view-subtitle">
          <strong>{t("Auto memory · {0} files", memory.files.length)}</strong>
          {memory.destination ? (
            <p>{t(memory.index_included
              ? "Includes MEMORY.md."
              : "MEMORY.md was not selected. Claude Code may need the index to load these notes.")}</p>
          ) : <p>{t("Archive only. Include the matching Git workspace to restore auto memory.")}</p>}
          <details className={styles.restorePathDetails}>
            <summary className={stage.disclosure}><IconChevronRight size={14} className={stage.disclosureIcon} />{t("Show path")}</summary>
            <p className="mono item-preview-path">{memory.destination ?? memory.source}</p>
          </details>
        </div>
      ))}
    </section>
  );
}

export function ConfigurationPanel({ files, plan, onPlan, disabled }: {
  files: string[];
  plan?: ConfigurationPlan;
  onPlan: (action: ConfigurationAction, plan?: string) => void;
  disabled: boolean;
}) {
  const { t } = useLanguage();
  if (!files.length) return null;
  const changeable = plan?.items.some(item => ["create", "remove", "already_missing"].includes(item.status));
  return (
    <section className="verify-panel" aria-label={t("Restored configuration")}>
      <div className={styles.verifyPanelHead}>
        <div>
          <h3>{t("Restored configuration")}</h3>
          <p className="view-subtitle">{t("Review configuration before activating it in the isolated agent profile. Existing files are kept.")}</p>
        </div>
        <div className={styles.verifyPanelActions}>
          <Button variant="default" disabled={disabled} onClick={() => onPlan("activate")}>{t("Preview activation")}</Button>
          <Button variant="default" disabled={disabled} onClick={() => onPlan("rollback")}>{t("Preview rollback")}</Button>
        </div>
      </div>
      {plan && (
        <>
          {plan.items.length === 0 && <p className="view-subtitle" role="status">{t("No configuration files to change.")}</p>}
          <ul className="mono-file-list restore-file-scroll">
            {plan.items.map(item => (
              <li key={item.path}>
                <span className="mono item-preview-path">{item.path}</span>
                <p className="view-subtitle">{t({
                  create: "Will activate",
                  unchanged: "Already present",
                  conflict_skipped: "Conflict. Existing file kept.",
                  remove: "Will remove the activated copy",
                  already_missing: "Activated copy already missing",
                  edited_skipped: "File edited since activation. Kept.",
                }[item.status])}</p>
                {item.preview && <details className={stage.detail}><summary className={stage.disclosure}><IconChevronRight size={14} className={stage.disclosureIcon} />{t("View configuration")}</summary><pre className="item-preview-text">{item.preview}</pre></details>}
              </li>
            ))}
          </ul>
          {changeable && <Button disabled={disabled} onClick={() => onPlan(plan.action, plan.plan_id)}>
            {plan.action === "activate" ? t("Confirm activation") : t("Confirm rollback")}
          </Button>}
        </>
      )}
    </section>
  );
}

export function LinkedCheckout({ checkout }: { checkout: NonNullable<RestoreReport["linked_checkout"]> }) {
  const { t } = useLanguage();
  return (
    <section className={["verify-panel", styles.linkedCheckout].join(" ")} aria-label={t("Linked Git checkout")}>
      <div className={styles.verifyPanelHead}>
        <div>
          <h3>{t("Linked Git checkout")}</h3>
          <p className="view-subtitle item-preview-path">{checkout.path}</p>
          <p className="view-subtitle">{t("Matching commit {0} on {1}", checkout.head, checkout.branch)}</p>
        </div>
      </div>
      <p className="view-subtitle item-preview-path">{t("Incoming project files and changes are saved in {0}.", checkout.snapshot_directory)}</p>
      <VerificationList label={t("Local changes kept in the checkout")} values={checkout.changes} />
    </section>
  );
}
