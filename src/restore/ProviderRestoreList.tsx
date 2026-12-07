import { Button } from "@mantine/core";
import { useLanguage } from "../i18n/i18n";
import { agentName } from "../shared/agents";
import { IconChevronRight } from "../shared/icons";
import * as stage from "../shared/MigrationStage.css";
import * as styles from "./RestoreView.css";
import type { RestoreReport } from "../tauri/protocol";

export function ProviderRestoreList({ providers, disabled, onOpen }: {
  providers: NonNullable<RestoreReport["providers"]>;
  disabled?: boolean;
  onOpen?: (destination: string) => void;
}) {
  const { t } = useLanguage();
  if (onOpen) {
    return (
      <div className={styles.setupRows}>
        {providers.map(provider => {
          const name = agentName(provider.agent);
          return (
            <div className={styles.setupRow} key={provider.agent}>
              <div className={styles.setupText}>
                <strong>{name} · {t("Files restored: {0}", provider.selected_files.length)}</strong>
                <span className={[styles.path, "mono"].join(" ")}>{provider.destination}</span>
                {provider.agent === "codex" && provider.native_candidates?.length ? (
                  <span className={stage.metadata}>{t("Awaiting verification: {0}", provider.native_candidates.length)}</span>
                ) : null}
                {provider.agent === "claude-code" && provider.claude_sessions?.some(session => session.resume_command) && (
                  <span className={stage.metadata}>{t("Resume commands available")}</span>
                )}
                {provider.archive_only?.length ? (
                  <span className={stage.metadata}>{t("Archived originals: {0}", provider.archive_only.length)}</span>
                ) : null}
              </div>
              <Button size="xs" variant="default" disabled={disabled} onClick={() => onOpen(provider.destination)}>
                {t("View {0} restore", name)}
              </Button>
            </div>
          );
        })}
      </div>
    );
  }

  return providers.map(provider => {
    const name = agentName(provider.agent);
    return (
      <details className={stage.detail} key={provider.agent}>
        <summary className={stage.disclosure}>
          <IconChevronRight size={14} className={stage.disclosureIcon} />
          {name} · {t("Files: {0}", provider.selected_files.length)}
        </summary>
        <p className="mono item-preview-path">{provider.destination}</p>
        {provider.archive_only?.length ? (
          <p className={stage.metadata}>{t("Archived originals: {0}", provider.archive_only.length)}</p>
        ) : null}
        <ul className="mono-file-list restore-file-scroll" aria-label={name}>
          {provider.selected_files.map(file => <li key={file} className="mono">{file}</li>)}
        </ul>
      </details>
    );
  });
}
