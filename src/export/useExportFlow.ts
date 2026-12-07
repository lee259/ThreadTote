import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useLanguage } from "../i18n/i18n";
import type { Work } from "../shared/migrationFlow";
import { desktop } from "../tauri/native";
import type { Agent, ExportPreview, Inventory, Selection } from "../tauri/protocol";
import type { ExportViewProps } from "./ExportView.types";
import {
  allItems, associatedWorkspaces, CATEGORIES, isValidRecipient,
  type CategoryKey, type ExportSelectionState, parseExtraProjectFiles,
} from "./selection";

export const exportAgents: Agent[] = ["codex", "claude-code"];

const emptySelection: ExportSelectionState = {
  sessions: [], artifacts: [], skills: [], guidance: [], memories: [], configuration: [],
};
const emptyInventory: Inventory = { ...emptySelection, session_projects: [] };

const emptyDraft = {
  excluded: emptySelection,
  includeWorkspaces: true,
  excludedWorkspaces: [] as string[],
  manualWorkspaces: [] as string[],
  knowledge: [] as string[],
  query: "",
  extras: undefined as { project: string; text: string } | undefined,
  includeDependencies: false,
};
type Draft = typeof emptyDraft;

type ExportPlan = { selections: Selection[]; plan: ExportPreview; recipient?: string };
type Phase = { kind: "select" } | { kind: "preview"; preview: ExportPlan } | { kind: "saved"; path: string };

function scopeFor(inventory: Inventory, draft: Draft) {
  const selected = allItems(inventory);
  for (const [key] of CATEGORIES) {
    const excluded = new Set(draft.excluded[key]);
    selected[key] = selected[key].filter(item => !excluded.has(item));
  }
  const automatic = draft.includeWorkspaces
    ? associatedWorkspaces(inventory, selected.sessions).filter(path => !draft.excludedWorkspaces.includes(path))
    : [];
  const projects = Array.from(new Set([...draft.manualWorkspaces, ...automatic]));
  const count = CATEGORIES.reduce((sum, [key]) => sum + selected[key].length, projects.length + draft.knowledge.length);
  return { selected, projects, count };
}

export function useExportFlow({
  disabled, work, onEmpty,
}: {
  disabled: boolean;
  work: Work;
  onEmpty: () => void;
}) {
  const { t } = useLanguage();
  const [agent, setAgent] = useState<Agent>("codex");
  const [includedAgents, setIncludedAgents] = useState<Agent[]>(exportAgents);
  const [inventories, setInventories] = useState<Partial<Record<Agent, Inventory>>>({});
  const [drafts, setDrafts] = useState<Partial<Record<Agent, Draft>>>({});
  const [encrypt, setEncrypt] = useState(false);
  const [recipient, setRecipient] = useState("");
  const [phase, setPhase] = useState<Phase>({ kind: "select" });
  const exportHeading = useRef<HTMLHeadingElement>(null);
  const draft = drafts[agent] ?? emptyDraft;
  const inventory = inventories[agent] ?? emptyInventory;
  const { selected, projects, count } = scopeFor(inventory, draft);
  const includedScopes = exportAgents.filter(source => includedAgents.includes(source)).map(source => {
    const draft = drafts[source] ?? emptyDraft;
    const inventory = inventories[source];
    return { source, inventory, draft, ...scopeFor(inventory ?? emptyInventory, draft) };
  });
  const bundleScopes = includedScopes.filter(scope => scope.count > 0);
  const bundleCount = bundleScopes.reduce((sum, scope) => sum + scope.count, 0);
  const canExport = bundleCount > 0 && includedScopes.every(scope => scope.inventory)
    && (!encrypt || isValidRecipient(recipient));
  const [project] = projects;
  const extras = draft.extras && draft.extras.project === project ? draft.extras.text : "";

  function scan(initial = false) {
    return work(t("Scanning local data…"), async () => {
      const results = await Promise.allSettled(exportAgents.map(source =>
        source === "codex" ? desktop.inventory() : desktop.inventory(source),
      ));
      const next: Partial<Record<Agent, Inventory>> = {};
      results.forEach((result, index) => {
        if (result.status === "fulfilled") next[exportAgents[index]!] = result.value;
      });
      setInventories(next);
      setPhase({ kind: "select" });
      if (initial) {
        const available = exportAgents.find(source => scopeFor(next[source] ?? emptyInventory, emptyDraft).count > 0);
        if (available) setAgent(available);
        else if (exportAgents.every(source => next[source])) onEmpty();
      }
      const failure = results.find(result => result.status === "rejected");
      if (failure) throw failure.reason;
    });
  }

  const scanAtStartup = useEffectEvent(() => void scan(true));
  useEffect(() => { scanAtStartup(); }, []);
  useEffect(() => {
    if (phase.kind !== "select") exportHeading.current?.focus({ preventScroll: true });
  }, [phase]);

  function changeDraft(update: (old: Draft) => Draft, source = agent) {
    setDrafts(old => ({ ...old, [source]: update(old[source] ?? emptyDraft) }));
    setPhase({ kind: "select" });
  }

  function includeProject(path: string, source = agent) {
    changeDraft(old => ({
      ...old,
      manualWorkspaces: Array.from(new Set([...old.manualWorkspaces, path])),
      excludedWorkspaces: old.excludedWorkspaces.filter(item => item !== path),
    }), source);
  }

  function removeProject(path: string) {
    changeDraft(old => ({
      ...old,
      manualWorkspaces: old.manualWorkspaces.filter(item => item !== path),
      excludedWorkspaces: [...old.excludedWorkspaces, path],
      extras: path === old.extras?.project ? undefined : old.extras,
    }));
  }

  function setCategory(key: CategoryKey, files: string[]) {
    const included = new Set(files);
    changeDraft(old => {
      const excluded = { ...old.excluded, [key]: allItems(inventory)[key].filter(item => !included.has(item)) };
      return { ...old, excluded };
    });
  }

  async function prepare(): Promise<ExportPlan> {
    const selections: Selection[] = bundleScopes.map(({ source, selected, projects, draft }) => {
      const [project, ...workspaces] = projects;
      return {
        ...selected,
        guidance: selected.guidance.length > 0,
        project,
        ...(source === "claude-code" && { agent: source }),
        ...(draft.includeDependencies && { includeDependencies: true }),
        ...(workspaces.length && { workspaces }),
        ...(draft.knowledge.length && { knowledge: draft.knowledge }),
        projectFiles: project && draft.extras?.project === project ? parseExtraProjectFiles(draft.extras.text) : [],
      };
    });
    const approvedRecipient = encrypt ? recipient.trim() : undefined;
    const plan = selections.length === 1
      ? await desktop.previewExport(selections[0]!, approvedRecipient)
      : await desktop.previewExportSet(selections, approvedRecipient);
    return { selections, recipient: approvedRecipient, plan };
  }

  async function save(plan: ExportPlan) {
    try {
      const result = plan.selections.length === 1
        ? await desktop.saveExport(plan.selections[0]!, plan.plan.plan_id, plan.recipient)
        : await desktop.saveExportSet(plan.selections, plan.plan.plan_id, plan.recipient);
      if (result) setPhase({ kind: "saved", path: result.bundle });
    } catch (error) {
      setPhase({ kind: "select" });
      throw error;
    }
  }

  const viewProps: ExportViewProps & { onAgentChange: (agent: Agent) => void } = {
    agent,
    canExport,
    bundleCount,
    bundleAgents: bundleScopes.map(scope => scope.source),
    onAgentChange: source => {
      setAgent(source);
      setPhase({ kind: "select" });
    },
    inventory,
    summary: inventories[agent] && {
      current: { selected, projects, count },
      total: scopeFor(inventory, emptyDraft),
    },
    selected,
    query: draft.query,
    project,
    projects,
    knowledge: draft.knowledge,
    extras,
    encrypt,
    includeDependencies: draft.includeDependencies,
    includeWorkspaces: draft.includeWorkspaces,
    recipient,
    exportPreview: phase.kind === "preview" ? phase.preview : undefined,
    savedPath: phase.kind === "saved" ? phase.path : undefined,
    exportHeading,
    disabled,
    onQueryChange: query => changeDraft(old => ({ ...old, query })),
    onToggleFile: (key, file, checked) => setCategory(key, checked
      ? [...selected[key], file]
      : selected[key].filter(item => item !== file)),
    onBatchSetFiles: setCategory,
    onClearAll: () => changeDraft(old => ({
      ...emptyDraft, excluded: allItems(inventory), query: old.query,
      includeWorkspaces: old.includeWorkspaces,
    })),
    onPickProject: () => void work(t("Waiting for a project…"), async () => {
      const path = await desktop.pick("project");
      if (path) includeProject(path);
    }, { isPicker: true }),
    onIncludeProject: includeProject,
    onRemoveProject: removeProject,
    onPickKnowledge: () => void work(t("Waiting for a location…"), async () => {
      const path = await desktop.pick("knowledge");
      if (path) changeDraft(old => ({ ...old, knowledge: Array.from(new Set([...old.knowledge, path])) }));
    }, { isPicker: true }),
    onRemoveKnowledge: path => changeDraft(old => ({ ...old, knowledge: old.knowledge.filter(item => item !== path) })),
    onExtrasChange: text => { if (project) changeDraft(old => ({ ...old, extras: { project, text } })); },
    onEncryptChange: value => { setEncrypt(value); setPhase({ kind: "select" }); },
    onDependenciesChange: includeDependencies => changeDraft(old => ({ ...old, includeDependencies })),
    onWorkspacesChange: includeWorkspaces => changeDraft(old => ({ ...old, includeWorkspaces })),
    onRecipientChange: value => { setRecipient(value); setPhase({ kind: "select" }); },
    onScan: () => void scan(),
    onPreviewItem: (category, name) => agent === "codex"
      ? desktop.previewItem(category, name)
      : desktop.previewItem(category, name, agent),
    onPreview: () => {
      if (canExport) void work(t("Preparing the export preview…"), async () => {
        setPhase({ kind: "preview", preview: await prepare() });
      });
    },
    onBackToSelect: () => setPhase({ kind: "select" }),
    onCreate: () => {
      if (canExport) void work(t("Preparing the export preview…"), async () => {
        const preview = await prepare();
        const providers = preview.plan.providers ?? [preview.plan];
        if (providers.some(provider => provider.session_plan?.some(session => session.status === "archive_only"))) {
          setPhase({ kind: "preview", preview });
          return;
        }
        await save(preview);
      });
    },
    onSave: () => {
      if (phase.kind === "preview") void work(t("Exporting the bundle…"), () => save(phase.preview));
    },
  };

  function toggleAgent(source: Agent) {
    setIncludedAgents(current => current.includes(source)
      ? current.filter(agent => agent !== source)
      : [...current, source]);
    setPhase({ kind: "select" });
  }

  return { viewProps, includedAgents, toggleAgent };
}
