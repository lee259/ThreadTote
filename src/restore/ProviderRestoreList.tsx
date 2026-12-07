import { Button } from "@mantine/core";
import { useLanguage } from "../i18n/i18n";
import { agentName } from "../shared/agents";
import { IconChevronRight } from "../shared/icons";
import * as stage from "../shared/MigrationStage.css";
import type { RestoreReport } from "../tauri/protocol";

export function ProviderRestoreList({ providers, disabled, onOpen }: {
  providers: NonNullable<RestoreReport["providers"]>;
  disabled?: boolean;
  onOpen?: (destination: string) => void;
}) {
  const { t } = useLanguage();
  return providers.map(provider => {
    const name = agentName(provider.agent);
    return (
      <details className={stage.detail} key={provider.agent}>
        <summary className={stage.disclosure}>
          <IconChevronRight size={14} className={stage.disclosureIcon} />
          {name} · {t(onOpen ? "Files restored: {0}" : "Files: {0}", provider.selected_files.length)}
        </summary>
        <p className="mono item-preview-path">{provider.destination}</p>
        {!onOpen && provider.archive_only?.length ? (
          <p className={stage.metadata}>{t("Archived originals: {0}", provider.archive_only.length)}</p>
        ) : null}
        {onOpen ? (
          <Button size="xs" variant="default" disabled={disabled} onClick={() => onOpen(provider.destination)}>
            {t("View {0} restore", name)}
          </Button>
        ) : (
          <ul className="mono-file-list restore-file-scroll" aria-label={name}>
            {provider.selected_files.map(file => <li key={file} className="mono">{file}</li>)}
          </ul>
        )}
      </details>
    );
  });
}
