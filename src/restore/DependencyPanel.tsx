import * as styles from "./RestoreView.css";
import { Button, CopyButton } from "@mantine/core";
import { useLanguage } from "../i18n/i18n";
import { agentName } from "../shared/agents";
import { IconCheck, IconCopy } from "../shared/icons";
import type { Agent, Dependency, DependencyChecklist, ReconnectionCheck } from "../tauri/protocol";

const STATUS = {
  disabled_at_source: "Disabled on source",
  disabled_at_destination: "Disabled on destination",
  installed: "Plugin files found",
  configured: "Configuration found",
  review_hook: "Review and trust this hook in Codex",
  needs_setup: "Needs setup",
} as const;

function setupCommand(entry: Dependency, isClaude: boolean): string | undefined {
  if (entry.kind === "plugin") {
    const id = entry.marketplace ? `${entry.name}@${entry.marketplace}` : entry.name;
    if (isClaude) {
      const repo = entry.marketplace_source?.replace(/^https:\/\/github\.com\//, "").replace(/\.git$/, "");
      return repo
        ? `claude plugin marketplace add ${repo} && claude plugin install ${id}`
        : `claude plugin install ${id}`;
    }
    return `codex plugin install ${id}`;
  }
  if (entry.kind === "mcp") {
    return isClaude
      ? `claude mcp add ${entry.name}`
      : `codex mcp add ${entry.name}`;
  }
  if (entry.kind === "hook") {
    return "/hooks";
  }
  return undefined;
}

export function DependencyPanel({ agent, checklist, check, onCheck, disabled }: {
  agent?: Agent;
  checklist: DependencyChecklist;
  check?: ReconnectionCheck;
  onCheck?: () => void;
  disabled: boolean;
}) {
  const { t } = useLanguage();
  const isClaude = agent === "claude-code";
  const label = isClaude ? t("{0} reconnect checklist", agentName("claude-code")) : t("Codex reconnect checklist");
  const entries = check?.items ?? checklist.entries.map(entry => ({ entry, status: "" }));
  const unreadable = [...new Set([...checklist.unreadable, ...(check?.unreadable ?? [])])];
  return (
    <section className="verify-panel" aria-label={label}>
      <div className={styles.verifyPanelHead}>
        <div>
          <h3>{label}</h3>
          <p className="view-subtitle">
            {isClaude
              ? t("Use the isolated Claude Code profile to reinstall plugins, reconnect MCP, and review hooks.")
              : t("Use the isolated Codex home to reinstall plugins, reconnect MCP, and review hooks.")}
          </p>
        </div>
        {onCheck && <Button size="xs" variant="default" disabled={disabled} onClick={onCheck}>{t("Check destination configuration")}</Button>}
      </div>
      {entries.length ? <ul className="mono-file-list restore-file-scroll">
        {entries.map(({ entry, status }) => {
          const command = entry.enabled ? setupCommand(entry, isClaude) : undefined;
          const showCommand = Boolean(command && onCheck && (!status || status === "needs_setup" || status === "review_hook"));
          return (
            <li key={`${entry.kind}/${entry.workspace}/${entry.name}/${entry.marketplace}`}>
              <div className="restore-resume-item">
                <strong>{entry.kind === "plugin" ? t("Plugin") : entry.kind === "hook" ? t("Hook") : "MCP"} · {entry.name}
                  {entry.marketplace && `@${entry.marketplace}`}{entry.version && ` · ${entry.version}`}</strong>
                {showCommand && command && (
                  <CopyButton value={command}>
                    {({ copied, copy }) => (
                      <Button
                        size="compact-xs"
                        variant="subtle"
                        color="gray"
                        leftSection={copied ? <IconCheck size={12} /> : <IconCopy size={12} />}
                        onClick={copy}
                      >
                        {copied ? t("Copied") : t("Copy command")}
                      </Button>
                    )}
                  </CopyButton>
                )}
              </div>
              <div className="view-subtitle">
                {entry.workspace == null
                  ? (isClaude ? t("Claude Code user configuration") : t("Codex user configuration"))
                  : t("Workspace {0}", entry.workspace + 1)}
                {entry.transport && ` · ${entry.transport}`}
                {" · "}{status in STATUS ? t(STATUS[status as keyof typeof STATUS]) : t(entry.kind === "hook" ? "Declared on source" : entry.enabled ? "Enabled on source" : "Disabled on source")}
              </div>
              {entry.marketplace_source && (
                <div className="view-subtitle item-preview-path">{t("Marketplace source: {0}", entry.marketplace_source)}</div>
              )}
              {!!entry.environment.length && <div className="view-subtitle item-preview-path">{t("Environment variables: {0}", entry.environment.join(", "))}</div>}
              {showCommand && command && (
                <code className="mono view-subtitle item-preview-path">{command}</code>
              )}
              {onCheck && entry.enabled && (!status || status === "needs_setup") && <div className="view-subtitle">{t({
                plugin: isClaude
                  ? "Install it from the indicated marketplace in Claude Code."
                  : "Install it from the indicated marketplace in Codex.",
                mcp: "Add the server from a trusted configuration and sign in if required.",
                hook: "Restore the trusted script and review this event with /hooks before enabling it.",
              }[entry.kind])}</div>}
            </li>
          );
        })}
      </ul> : <p className="view-subtitle">{t("No dependencies found in the selected configuration.")}</p>}
      {!!unreadable.length && <p className="view-subtitle item-preview-path">{t("Could not read: {0}", unreadable.join(", "))}</p>}
    </section>
  );
}
