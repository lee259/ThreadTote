import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useLanguage } from "../i18n/i18n";
import type { Work } from "../shared/migrationFlow";
import { desktop } from "../tauri/native";
import type { Agent, ExportPreview, ExportPreviewProgress, Inventory, Selection } from "../tauri/protocol";
import type { ExportViewProps, ScopeEditorState } from "./ExportView.types";
import {
  allItems, associatedWorkspaces, CATEGORIES, isValidRecipient,
  type CategoryKey, type ExportSelectionState, parseExtraProjectFiles,
} from "./selection";
import { dependencyKey } from "./PluginsScopePanel";

export const exportAgents: Agent[] = ["codex", "claude-code"];

const emptySelection: ExportSelectionState = {
  sessions: [], artifacts: [], skills: [], guidance: [], memories: [], configuration: [],
};
const emptyInventory: Inventory = { ...emptySelection, session_projects: [] };
const emptyScopeEditor: ScopeEditorState = {
  filter: "all", query: "", section: "workspaces",
};

const emptyDraft = {
  excluded: emptySelection,
  includeWorkspaces: true,
  excludedWorkspaces: [] as string[],
  manualWorkspaces: [] as string[],
  knowledge: [] as string[],
  query: "",
  extras: undefined as { project: string; text: string } | undefined,
  excludedDependencies: [] as string[],
};
type Draft = typeof emptyDraft;

type ExportPlan = { selections: Selection[]; plan: ExportPreview; recipient?: string };
type Phase = { kind: "select" } | { kind: "preview"; preview: ExportPlan } | { kind: "saved"; path: string; bytes?: number };

function allDependencyKeys(inventory: Inventory): string[] {
  return Array.from(new Set((inventory.dependencies?.entries ?? []).map(dependencyKey)));
}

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
  const excludedDependencies = new Set(draft.excludedDependencies);
  const selectedDependencies = allDependencyKeys(inventory).filter(key => !excludedDependencies.has(key));
  const count = CATEGORIES.reduce(
    (sum, [key]) => sum + selected[key].length,
    projects.length + draft.knowledge.length + selectedDependencies.length,
  );
  return { selected, projects, selectedDependencies, count };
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
  const [scopeEditor, setScopeEditor] = useState(emptyScopeEditor);
  const scopeScroll = useRef(0);
  const [inventories, setInventories] = useState<Partial<Record<Agent, Inventory>>>({});
  const [drafts, setDrafts] = useState<Partial<Record<Agent, Draft>>>({});
  const [encrypt, setEncrypt] = useState(false);
  const [recipient, setRecipient] = useState("");
  const [phase, setPhase] = useState<Phase>({ kind: "select" });
  const [scanning, setScanning] = useState(true);
  const [preparingPreview, setPreparingPreview] = useState(false);
  const [previewProviders, setPreviewProviders] = useState<Agent[]>([]);
  const [previewProgress, setPreviewProgress] = useState<ExportPreviewProgress>();
  const previewSeq = useRef(0);
  const cachedPreview = useRef<{ key: string; plan: ExportPlan } | undefined>(undefined);
  const exportHeading = useRef<HTMLHeadingElement>(null);
  const draft = drafts[agent] ?? emptyDraft;
  const inventory = inventories[agent] ?? emptyInventory;
  const { selected, projects, count } = scopeFor(inventory, draft);
  function scopesFor(draftsMap: Partial<Record<Agent, Draft>>) {
    return exportAgents.map(source => {
      const sourceDraft = draftsMap[source] ?? emptyDraft;
      const sourceInventory = inventories[source];
      return { source, inventory: sourceInventory, draft: sourceDraft, ...scopeFor(sourceInventory ?? emptyInventory, sourceDraft) };
    });
  }
  const scopes = scopesFor(drafts);
  const includedScopes = scopes.filter(scope => includedAgents.includes(scope.source));
  const bundleScopes = includedScopes.filter(scope => scope.count > 0);
  const bundleCount = bundleScopes.reduce((sum, scope) => sum + scope.count, 0);
  const bundleWorkspaceCount = bundleScopes.reduce((sum, scope) => sum + scope.projects.length, 0);
  const sizes = bundleScopes.flatMap(({ inventory, selected, projects }) => [
    ...selected.sessions.map(path => inventory?.session_sizes?.[path]),
    ...selected.memories.map(path => inventory?.memory_sizes?.[path]),
    ...projects.map(path => inventory?.workspace_object_sizes?.[path]),
  ]);
  const measuredSizes = sizes.filter(size => size !== undefined);
  const sourceBytes = measuredSizes.length
    ? measuredSizes.reduce((total, size) => total + size, 0) : undefined;
  const incompleteSourceSize = measuredSizes.length < sizes.length;
  const missingBundleWorkspaces = bundleScopes.reduce((total, scope) =>
    total + scope.selected.sessions.filter(path => {
      const location = scope.inventory?.session_locations?.[path];
      return !location?.within_codex_home && (!location?.git_root || !scope.projects.includes(location.git_root));
    }).length, 0);
  const canExport = bundleCount > 0 && includedScopes.every(scope => scope.inventory)
    && (!encrypt || isValidRecipient(recipient));
  const [project] = projects;
  const extras = draft.extras && draft.extras.project === project ? draft.extras.text : "";

  function scan(initial = false) {
    cachedPreview.current = undefined;
    return work(t("Scanning local data…"), async () => {
      setScanning(true);
      try {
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
      } finally {
        setScanning(false);
      }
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

  function includeProject(path: string, source = agent, refreshPreview = false) {
    const update = (old: Draft): Draft => ({
      ...old,
      manualWorkspaces: Array.from(new Set([...old.manualWorkspaces, path])),
      excludedWorkspaces: old.excludedWorkspaces.filter(item => item !== path),
    });
    if (!refreshPreview) {
      changeDraft(update, source);
      return;
    }
    const nextDrafts = { ...drafts, [source]: update(drafts[source] ?? emptyDraft) };
    setDrafts(nextDrafts);
    const seq = ++previewSeq.current;
    const activeProviders = scopesFor(nextDrafts)
      .filter(scope => includedAgents.includes(scope.source) && scope.count > 0)
      .map(scope => scope.source)
      .sort();
    setPreparingPreview(true);
    setPreviewProviders(activeProviders);
    setPreviewProgress(undefined);
    void work(t("Preparing the export preview…"), async () => {
      try {
        const preview = await prepare(nextDrafts, p => {
          if (previewSeq.current === seq) setPreviewProgress(p);
        });
        if (previewSeq.current === seq) setPhase({ kind: "preview", preview });
      } catch (error) {
        if (previewSeq.current === seq) {
          setPhase({ kind: "select" });
          throw error;
        }
      } finally {
        if (previewSeq.current === seq) {
          setPreparingPreview(false);
          setPreviewProgress(undefined);
        }
      }
    }, {
      onCancel: () => {
        previewSeq.current += 1;
        setPreparingPreview(false);
        setPreviewProgress(undefined);
        void desktop.cancelExportPreview?.().catch(() => {});
      },
    });
  }

  function removeProject(path: string, source = agent) {
    changeDraft(old => ({
      ...old,
      manualWorkspaces: old.manualWorkspaces.filter(item => item !== path),
      excludedWorkspaces: [...old.excludedWorkspaces, path],
      extras: path === old.extras?.project ? undefined : old.extras,
    }), source);
  }

  function toggleWorkspace(path: string, agents: Agent[], checked: boolean) {
    setDrafts(previous => {
      const next = { ...previous };
      for (const source of agents) {
        const old = previous[source] ?? emptyDraft;
        next[source] = checked ? {
          ...old,
          manualWorkspaces: [...new Set([...old.manualWorkspaces, path])],
          excludedWorkspaces: old.excludedWorkspaces.filter(item => item !== path),
        } : {
          ...old,
          manualWorkspaces: old.manualWorkspaces.filter(item => item !== path),
          excludedWorkspaces: [...new Set([...old.excludedWorkspaces, path])],
          extras: path === old.extras?.project ? undefined : old.extras,
        };
      }
      return next;
    });
    setPhase({ kind: "select" });
  }

  function toggleFile(key: CategoryKey, file: string, checked: boolean, source = agent) {
    changeDraft(old => ({
      ...old,
      excluded: {
        ...old.excluded,
        [key]: checked ? old.excluded[key].filter(item => item !== file) : [...new Set([...old.excluded[key], file])],
      },
    }), source);
  }

  function batchToggleFiles(items: ReadonlyArray<{ agent: Agent; category: CategoryKey; path: string }>, checked: boolean) {
    if (!items.length) return;
    setDrafts(previous => {
      const next = { ...previous };
      const byAgent = new Map<Agent, Map<CategoryKey, string[]>>();
      for (const item of items) {
        const categories = byAgent.get(item.agent) ?? new Map<CategoryKey, string[]>();
        const paths = categories.get(item.category) ?? [];
        paths.push(item.path);
        categories.set(item.category, paths);
        byAgent.set(item.agent, categories);
      }
      for (const [source, categories] of byAgent) {
        const old = previous[source] ?? emptyDraft;
        const excluded = { ...old.excluded };
        for (const [category, paths] of categories) {
          const drop = new Set(paths);
          excluded[category] = checked
            ? excluded[category].filter(item => !drop.has(item))
            : [...new Set([...excluded[category], ...paths])];
        }
        next[source] = { ...old, excluded };
      }
      return next;
    });
    setPhase({ kind: "select" });
  }

  function setCategory(key: CategoryKey, files: string[]) {
    const included = new Set(files);
    changeDraft(old => {
      const excluded = { ...old.excluded, [key]: allItems(inventory)[key].filter(item => !included.has(item)) };
      return { ...old, excluded };
    });
  }

  function buildSelections(draftsMap = drafts) {
    const nextBundleScopes = scopesFor(draftsMap).filter(scope => includedAgents.includes(scope.source) && scope.count > 0);
    const selections: Selection[] = nextBundleScopes.map(({ source, selected, projects, selectedDependencies, draft }) => {
      const [project, ...workspaces] = projects;
      const hasDependencies = selectedDependencies.length > 0;
      return {
        ...selected,
        guidance: selected.guidance.length > 0,
        project,
        ...(source === "claude-code" && { agent: source }),
        ...(hasDependencies && { includeDependencies: true, dependencies: selectedDependencies }),
        ...(workspaces.length && { workspaces }),
        ...(draft.knowledge.length && { knowledge: draft.knowledge }),
        projectFiles: project && draft.extras?.project === project ? parseExtraProjectFiles(draft.extras.text) : [],
      };
    });
    const approvedRecipient = encrypt ? recipient.trim() : undefined;
    const key = JSON.stringify({ selections, recipient: approvedRecipient });
    return { selections, approvedRecipient, key };
  }

  async function prepare(
    draftsMap = drafts,
    onProgress?: (progress: ExportPreviewProgress) => void,
  ): Promise<ExportPlan> {
    const { selections, approvedRecipient, key } = buildSelections(draftsMap);
    const plan = selections.length === 1
      ? await desktop.previewExport(selections[0]!, approvedRecipient, onProgress)
      : await desktop.previewExportSet(selections, approvedRecipient, onProgress);
    const result = { selections, recipient: approvedRecipient, plan };
    cachedPreview.current = { key, plan: result };
    return result;
  }

  async function save(plan: ExportPlan) {
    try {
      const result = plan.selections.length === 1
        ? await desktop.saveExport(plan.selections[0]!, plan.plan.plan_id, plan.recipient)
        : await desktop.saveExportSet(plan.selections, plan.plan.plan_id, plan.recipient);
      if (result) setPhase({ kind: "saved", path: result.bundle, bytes: result.bundle_bytes ?? undefined });
    } catch (error) {
      cachedPreview.current = undefined;
      setPhase({ kind: "select" });
      throw error;
    }
  }

  const viewProps: ExportViewProps = {
    canExport,
    bundleCount,
    includedAgents,
    agentScopes: scopes.map(({ source, inventory, draft: sourceDraft, selected, projects, selectedDependencies, count }) => ({
      agent: source,
      inventory,
      selected,
      projects,
      count,
      includeWorkspaces: sourceDraft.includeWorkspaces,
      includeDependencies: selectedDependencies.length > 0,
      selectedDependencies,
      knowledge: sourceDraft.knowledge,
      extras: sourceDraft.extras && sourceDraft.extras.project === projects[0] ? sourceDraft.extras.text : "",
    })),
    sourceBytes,
    bundleWorkspaceCount,
    incompleteSourceSize,
    scopeEditor,
    scopeScroll,
    onScopeEditorChange: setScopeEditor,
    missingBundleWorkspaces,
    onToggleAgent: toggleAgent,
    encrypt,
    recipient,
    exportPreview: phase.kind === "preview" ? phase.preview : undefined,
    savedPath: phase.kind === "saved" ? phase.path : undefined,
    savedBytes: phase.kind === "saved" ? phase.bytes : undefined,
    exportHeading,
    disabled,
    scanning,
    preparingPreview,
    previewProviders,
    previewProgress,
    onToggleFile: toggleFile,
    onBatchToggleFiles: batchToggleFiles,
    onClearAgents: agents => {
      setDrafts(previous => {
        const next = { ...previous };
        for (const source of agents) {
          const old = previous[source] ?? emptyDraft;
          const sourceInventory = inventories[source] ?? emptyInventory;
          next[source] = {
            ...emptyDraft,
            excluded: allItems(sourceInventory),
            excludedDependencies: allDependencyKeys(sourceInventory),
            query: old.query,
            includeWorkspaces: old.includeWorkspaces,
          };
        }
        return next;
      });
      setPhase({ kind: "select" });
    },
    onSelectAllAgents: agents => {
      setDrafts(previous => {
        const next = { ...previous };
        for (const source of agents) {
          const old = previous[source] ?? emptyDraft;
          next[source] = {
            ...old,
            excluded: emptySelection,
            excludedWorkspaces: [],
            excludedDependencies: [],
          };
        }
        return next;
      });
      setPhase({ kind: "select" });
    },
    onPickProject: (source = agent) => void work(t("Waiting for a project…"), async () => {
      const path = await desktop.pick("project");
      if (path) includeProject(path, source);
    }, { isPicker: true }),
    onIncludeProject: includeProject,
    onRemoveProject: removeProject,
    onToggleWorkspace: toggleWorkspace,
    onPickKnowledge: (source = agent) => void work(t("Waiting for a location…"), async () => {
      const path = await desktop.pick("knowledge");
      if (path) changeDraft(old => ({ ...old, knowledge: Array.from(new Set([...old.knowledge, path])) }), source);
    }, { isPicker: true }),
    onRemoveKnowledge: (path, source = agent) => changeDraft(old => ({ ...old, knowledge: old.knowledge.filter(item => item !== path) }), source),
    onExtrasChange: (text, source = agent) => {
      const targetProject = scopes.find(scope => scope.source === source)?.projects[0];
      if (targetProject) changeDraft(old => ({ ...old, extras: { project: targetProject, text } }), source);
    },
    onEncryptChange: value => { setEncrypt(value); setPhase({ kind: "select" }); },
    onDependenciesChange: (includeDependencies, source = agent) => {
      const allKeys = allDependencyKeys(inventories[source] ?? emptyInventory);
      changeDraft(old => ({
        ...old,
        excludedDependencies: includeDependencies ? [] : allKeys,
      }), source);
    },
    onToggleDependency: (key, checked, source) => changeDraft(old => ({
      ...old,
      excludedDependencies: checked
        ? old.excludedDependencies.filter(item => item !== key)
        : Array.from(new Set([...old.excludedDependencies, key])),
    }), source),
    onBatchToggleDependencies: (keys, checked, source) => changeDraft(old => {
      const target = new Set(keys);
      return {
        ...old,
        excludedDependencies: checked
          ? old.excludedDependencies.filter(item => !target.has(item))
          : Array.from(new Set([...old.excludedDependencies, ...keys])),
      };
    }, source),
    onWorkspacesChange: (includeWorkspaces, source = agent) => changeDraft(old => ({ ...old, includeWorkspaces }), source),
    onRecipientChange: value => { setRecipient(value); setPhase({ kind: "select" }); },
    onScan: () => void scan(),
    onPreviewItem: (category, name, source = agent) => source === "codex"
      ? desktop.previewItem(category, name)
      : desktop.previewItem(category, name, source),
    onPreview: () => {
      if (!canExport) return;
      const { key } = buildSelections(drafts);
      if (cachedPreview.current && cachedPreview.current.key === key) {
        setPhase({ kind: "preview", preview: cachedPreview.current.plan });
        return;
      }
      const seq = ++previewSeq.current;
      const activeProviders = scopesFor(drafts)
        .filter(scope => includedAgents.includes(scope.source) && scope.count > 0)
        .map(scope => scope.source)
        .sort();
      setPreparingPreview(true);
      setPreviewProviders(activeProviders);
      setPreviewProgress(undefined);
      void work(t("Preparing the export preview…"), async () => {
        try {
          const preview = await prepare(drafts, p => {
            if (previewSeq.current === seq) setPreviewProgress(p);
          });
          if (previewSeq.current === seq) setPhase({ kind: "preview", preview });
        } finally {
          if (previewSeq.current === seq) {
            setPreparingPreview(false);
            setPreviewProgress(undefined);
          }
        }
      }, {
        onCancel: () => {
          previewSeq.current += 1;
          setPreparingPreview(false);
          setPreviewProgress(undefined);
          void desktop.cancelExportPreview?.().catch(() => {});
        },
      });
    },
    onBackToSelect: () => setPhase({ kind: "select" }),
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

  return viewProps;
}
