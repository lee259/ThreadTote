import { Checkbox } from "@mantine/core";
import { useLanguage } from "../i18n/i18n";
import { agentName } from "../shared/agents";
import type { Agent, Dependency } from "../tauri/protocol";
import type { AgentScopeSummary } from "./ExportView.types";
import * as styles from "./WorkspaceScope.css";

export function dependencyKey(entry: Dependency): string {
  return entry.marketplace ? `${entry.kind}/${entry.name}@${entry.marketplace}` : `${entry.kind}/${entry.name}`;
}

export interface PluginRow {
  key: string;
  agent: Agent;
  entry: Dependency;
  included: boolean;
  agentActive: boolean;
}

export function buildPluginRows(
  scopes: AgentScopeSummary[],
  includedAgents: Agent[],
  query: string,
  kind?: Dependency["kind"],
): { rows: PluginRow[]; unreadable: string[] } {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const rows: PluginRow[] = [];
  const unreadable: string[] = [];

  for (const scope of scopes) {
    const agentActive = includedAgents.includes(scope.agent);
    const checklist = scope.inventory?.dependencies;
    if (!checklist) continue;
    const selectedSet = new Set(scope.selectedDependencies);
    for (const file of checklist.unreadable) {
      unreadable.push(`${agentName(scope.agent)}: ${file}`);
    }
    for (const entry of checklist.entries) {
      if (kind && entry.kind !== kind) continue;
      if (terms.length > 0) {
        const haystack = [
          agentName(scope.agent),
          entry.kind,
          entry.name,
          entry.marketplace ?? "",
          entry.marketplace_source ?? "",
          entry.version ?? "",
          entry.transport ?? "",
          ...entry.environment,
        ].join(" ").toLowerCase();
        if (!terms.every(term => haystack.includes(term))) continue;
      }
      const key = dependencyKey(entry);
      rows.push({
        key,
        agent: scope.agent,
        entry,
        included: agentActive && selectedSet.has(key),
        agentActive,
      });
    }
  }

  return { rows, unreadable };
}

export function PluginsScopePanel({
  rows,
  unreadable,
  filter,
  disabled,
  onToggleDependency,
}: {
  rows: PluginRow[];
  unreadable: string[];
  filter: "all" | Agent;
  disabled: boolean;
  onToggleDependency: (key: string, checked: boolean, agent: Agent) => void;
}) {
  const { t } = useLanguage();

  return (
    <>
      {unreadable.length > 0 && (
        <p className={styles.notice} role="status">
          {t("Could not read: {0}", unreadable.join(", "))}
        </p>
      )}
      {rows.length > 0 ? (
        <div className={styles.listCard}>
          <ul className={styles.items}>
            {rows.map(({ key, agent, entry, included, agentActive }) => {
              const title = `${entry.name}${entry.marketplace ? `@${entry.marketplace}` : ""}`;
              return (
                <li
                  key={`${agent}/${entry.workspace ?? "user"}/${key}`}
                  className={styles.itemRow}
                >
                  <Checkbox
                    size="xs"
                    classNames={styles.itemCheckbox}
                    checked={included}
                    disabled={disabled || !agentActive}
                    aria-label={title}
                    onChange={event => onToggleDependency(key, event.currentTarget.checked, agent)}
                    label={
                      <>
                        <span className={styles.itemTitle}>{title}</span>
                        <span className={styles.itemMeta}>
                          {filter === "all" && <span>{agentName(agent)}</span>}
                          {entry.version && <span className="tabular">{entry.version}</span>}
                          {entry.transport && <span>{entry.transport}</span>}
                          <span>
                            {t(entry.kind === "hook" ? "Declared on source" : entry.enabled ? "Enabled on source" : "Disabled on source")}
                          </span>
                          {entry.marketplace_source && (
                            <span className={`${styles.itemSubpath} mono`} title={entry.marketplace_source}>
                              {entry.marketplace_source}
                            </span>
                          )}
                          {entry.environment.length > 0 && (
                            <span className="mono">{entry.environment.join(", ")}</span>
                          )}
                        </span>
                      </>
                    }
                  />
                </li>
              );
            })}
          </ul>
        </div>
      ) : (
        <div className={styles.emptyState}>
          <span>{t("No plugins, MCP servers, or hooks found.")}</span>
        </div>
      )}
    </>
  );
}
