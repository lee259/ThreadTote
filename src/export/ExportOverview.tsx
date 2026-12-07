import { Button, Checkbox } from "@mantine/core";
import type { ReactNode, RefObject } from "react";
import { agentName } from "../shared/agents";
import { useLanguage } from "../i18n/i18n";
import { IconArrowRight, IconChevronRight, IconPackage, IconRefresh } from "../shared/icons";
import type { Agent } from "../tauri/protocol";
import type { ExportSelectionState } from "./selection";
import * as stageStyles from "../shared/MigrationStage.css";
import * as styles from "./ExportOverview.css";

type Scope = { selected: ExportSelectionState; projects: string[]; count: number };
export type ExportSummary = { current: Scope; total: Scope };

export function ExportOverview({
  summary, agent, disabled, canExport, bundleCount, bundleAgents, needsKey, includeWorkspaces, includeDependencies, missingWorkspaces,
  encryption, savedPath, heading, onDetails, onWorkspacesChange, onDependenciesChange,
  onScan, onCreate, onRestore, onBack,
}: {
  summary?: ExportSummary;
  agent: Agent;
  disabled: boolean;
  canExport: boolean;
  bundleCount: number;
  bundleAgents: Agent[];
  needsKey: boolean;
  includeWorkspaces: boolean;
  includeDependencies: boolean;
  missingWorkspaces: number;
  encryption: ReactNode;
  savedPath?: string;
  heading: RefObject<HTMLHeadingElement | null>;
  onDetails: () => void;
  onWorkspacesChange: (checked: boolean) => void;
  onDependenciesChange: (checked: boolean) => void;
  onScan: () => void;
  onCreate: () => void;
  onRestore: () => void;
  onBack: () => void;
}) {
  const { t } = useLanguage();
  const name = agentName(agent);

  return (
    <section className="view-shell" aria-label={t("Move out")}>
      <header className="view-head">
        <div className="view-head-copy"><h1>{t("Move out")}</h1></div>
        {!savedPath && <Button size="xs" variant="default" disabled={disabled} leftSection={<IconRefresh size={14} />} onClick={onScan}>{t("Rescan")}</Button>}
      </header>
      <div className={stageStyles.body}>
        <div className={stageStyles.stage}>
          {savedPath ? (
            <>
              <div className={stageStyles.content}>
                <h2 className={stageStyles.heading} tabIndex={-1} ref={heading}>{t("Your bundle is ready")}</h2>
                <p className={stageStyles.metadata}>{t("Take this file to the other computer and open it in ThreadTote.")}</p>
                <p className={[styles.savedPath, "mono"].join(" ")}>{savedPath}</p>
              </div>
              <footer className={stageStyles.footer}>
                <Button disabled={disabled} onClick={onBack}>{t("Back to local inventory")}</Button>
                <Button variant="subtle" disabled={disabled} onClick={onRestore}>{t("Move in on this computer")}</Button>
              </footer>
            </>
          ) : (
            <>
              <div className={stageStyles.content}>
                <div className={styles.card}>
                  <div className={styles.cardHeader}>
                    <h2 className={stageStyles.heading} tabIndex={-1} ref={heading}>{name}</h2>
                    <Button size="compact-xs" variant="subtle" className={styles.detailsAction}
                      disabled={disabled || !summary} aria-label={t("View {0} details", name)}
                      onClick={onDetails}>{t("Details")}</Button>
                  </div>
                  {summary ? <InventoryCounts summary={summary} /> : (
                    <p className={stageStyles.metadata}>{disabled ? t("Scanning local data…") : t("Inventory unavailable. Rescan to try again.")}</p>
                  )}
                </div>
                {missingWorkspaces > 0 && (
                  <details className={stageStyles.detail}>
                    <summary className={stageStyles.disclosure}><IconChevronRight size={14} className={stageStyles.disclosureIcon} /><span>{t("Session and workspace notes")}</span></summary>
                    <p className={stageStyles.metadata}>{t("{0} selected sessions have no bundled Git workspace. You may need to reconnect the original project after restoring.", missingWorkspaces)}</p>
                  </details>
                )}
                <details className={stageStyles.detail}>
                  <summary className={stageStyles.disclosure}><IconChevronRight size={14} className={stageStyles.disclosureIcon} /><span>{t("Bundle options")}{needsKey && ` · ${t("Recipient public key required")}`}</span></summary>
                  <div className={styles.options}>
                    <Checkbox label={t("Include associated workspaces")} checked={includeWorkspaces} disabled={disabled} onChange={event => onWorkspacesChange(event.currentTarget.checked)} />
                    <p className={stageStyles.metadata}>{t("Git workspaces include repository history and tracked changes. Review your selected content for sensitive information before sharing the bundle.")}</p>
                    {agent === "codex" && <Checkbox label={t("Include Codex reconnect checklist")} checked={includeDependencies} disabled={disabled} onChange={event => onDependenciesChange(event.currentTarget.checked)} />}
                    {encryption}
                  </div>
                </details>
              </div>
              <footer className={stageStyles.footer}>
                <div className={styles.primaryGroup}>
                  <Button leftSection={<IconPackage size={15} />} disabled={disabled || !canExport} onClick={onCreate}>{t("Create bundle")}</Button>
                  <span className={stageStyles.metadata} aria-live="polite">{bundleCount
                    ? t("{0} items · {1}", bundleCount, bundleAgents.map(agentName).join(" · "))
                    : t("Select at least one item to create a bundle.")}</span>
                </div>
                <Button size="compact-sm" variant="subtle" rightSection={<IconArrowRight size={14} />} disabled={disabled} onClick={onRestore}>{t("Move in on this computer")}</Button>
              </footer>
            </>
          )}
        </div>
      </div>
    </section>
  );
}

function InventoryCounts({ summary: { current, total } }: { summary: ExportSummary }) {
  const { t } = useLanguage();
  const tally = (selected: number, total: number) => <>
    {selected}{selected !== total && <span className={styles.countTotal}> / {total}</span>}
  </>;
  const configuration = (scope: Scope) => scope.selected.configuration.length + scope.selected.guidance.length;

  return (
    <>
      <dl className={styles.metrics}>
        <div className={styles.metric}>
          <dt>{t("Conversations")}</dt>
          <dd className={styles.metricValue}>{tally(current.selected.sessions.length, total.selected.sessions.length)}</dd>
        </div>
        <div className={styles.metric}>
          <dt>{t("Workspaces")}</dt>
          <dd className={styles.metricValue}>{tally(current.projects.length, total.projects.length + current.projects.filter(path => !total.projects.includes(path)).length)}</dd>
        </div>
      </dl>
      <dl className={styles.inventory}>
        <div className={styles.inventoryRow}><dt>{t("Agent skills")}</dt><dd className={styles.inventoryValue}>{tally(current.selected.skills.length, total.selected.skills.length)}</dd></div>
        <div className={styles.inventoryRow}><dt>{t("Configuration and rules")}</dt><dd className={styles.inventoryValue}>{tally(configuration(current), configuration(total))}</dd></div>
        <div className={styles.inventoryRow}><dt>{t("Memories")}</dt><dd className={styles.inventoryValue}>{tally(current.selected.memories.length, total.selected.memories.length)}</dd></div>
        {total.selected.artifacts.length > 0 && (
          <div className={styles.inventoryRow}><dt>{t("Files & outputs")}</dt><dd className={styles.inventoryValue}>{tally(current.selected.artifacts.length, total.selected.artifacts.length)}</dd></div>
        )}
      </dl>
    </>
  );
}
