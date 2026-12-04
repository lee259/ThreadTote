import { useEffect, useRef, useState } from "react";
import { useLanguage } from "../i18n/i18n";
import { desktop } from "../tauri/native";
import type { Agent, ExportPreview, Inventory, Selection } from "../tauri/protocol";
import type { ExportViewProps } from "./ExportView";
import { type CategoryKey, type ExportSelectionState, parseExtraProjectFiles } from "./selection";

const emptySelection: ExportSelectionState = {
  sessions: [],
  artifacts: [],
  skills: [],
  guidance: [],
  memories: [],
  configuration: [],
};
const emptyInventory: Inventory = { ...emptySelection, session_projects: [] };

export function useExportFlow({
  disabled,
  work,
  notify,
}: {
  disabled: boolean;
  work: (label: string, task: () => Promise<void>, options?: { isPicker?: boolean }) => Promise<void>;
  notify: (message: string) => void;
}) {
  const { t } = useLanguage();
  const [agent, setAgent] = useState<Agent>("codex");
  const [inventory, setInventory] = useState<Inventory>(emptyInventory);
  const [selected, setSelected] = useState<ExportSelectionState>(emptySelection);
  const [query, setQuery] = useState("");
  const [projects, setProjects] = useState<string[]>([]);
  const [knowledge, setKnowledge] = useState<string[]>([]);
  const [project, ...workspaces] = projects;
  const [extras, setExtras] = useState("");
  const [includeDependencies, setIncludeDependencies] = useState(false);
  const [encrypt, setEncrypt] = useState(false);
  const [recipient, setRecipient] = useState("");
  const [exportPreview, setExportPreview] = useState<{
    selection: Selection;
    plan: ExportPreview;
    recipient?: string;
  }>();
  const exportHeading = useRef<HTMLHeadingElement>(null);

  function scan(source = agent) {
    return work(t("Scanning local data…"), async () => {
      const items = await (source === "codex" ? desktop.inventory() : desktop.inventory(source));
      setInventory(items);
      if (source !== agent) {
        setAgent(source);
        setSelected(emptySelection);
        setProjects([]);
        setExtras("");
        setKnowledge([]);
        setIncludeDependencies(false);
        setQuery("");
      } else setSelected(old => ({
        skills: old.skills.filter(item => items.skills.includes(item)),
        sessions: old.sessions.filter(item => items.sessions.includes(item)),
        artifacts: old.artifacts.filter(item => items.artifacts.includes(item)),
        guidance: old.guidance.filter(item => items.guidance.includes(item)),
        memories: old.memories.filter(item => items.memories.includes(item)),
        configuration: old.configuration.filter(item => (items.configuration ?? []).includes(item)),
      }));
      setExportPreview(undefined);
    });
  }

  useEffect(() => {
    void scan();
  }, []);

  useEffect(() => {
    exportHeading.current?.focus({ preventScroll: true });
  }, [exportPreview]);

  function includeProject(path: string) {
    setProjects(old => old.includes(path) ? old : [...old, path]);
    setExportPreview(undefined);
  }

  function removeProject(path: string) {
    setProjects(old => old.filter(item => item !== path));
    if (path === project) setExtras("");
    setExportPreview(undefined);
  }

  function toggleFile(key: CategoryKey, file: string, checked: boolean) {
    setSelected(old => ({
      ...old,
      [key]: checked
        ? old[key].includes(file)
          ? old[key]
          : [...old[key], file]
        : old[key].filter(value => value !== file),
    }));
    setExportPreview(undefined);
  }

  function preview() {
    return work(t("Preparing the export preview…"), async () => {
      const selection: Selection = {
        ...selected,
        guidance: selected.guidance.length > 0,
        project,
        ...(agent === "claude-code" && { agent }),
        ...(includeDependencies && { includeDependencies }),
        ...(workspaces.length && { workspaces }),
        ...(knowledge.length && { knowledge }),
        projectFiles: project ? parseExtraProjectFiles(extras) : [],
      };
      const approvedRecipient = encrypt ? recipient.trim() : undefined;
      setExportPreview(undefined);
      setExportPreview({
        selection,
        recipient: approvedRecipient,
        plan: await desktop.previewExport(selection, approvedRecipient),
      });
    });
  }

  function save() {
    return work(t("Exporting the bundle…"), async () => {
      if (!exportPreview) return;
      try {
        const result = await desktop.saveExport(
          exportPreview.selection,
          exportPreview.plan.plan_id,
          exportPreview.recipient,
        );
        if (result) {
          setExportPreview(undefined);
          notify(t("Bundle saved\n{0}", result.bundle));
        }
      } catch (error) {
        setExportPreview(undefined);
        throw error;
      }
    });
  }

  const selectedCount =
    selected.skills.length +
    selected.sessions.length +
    selected.artifacts.length +
    selected.guidance.length +
    selected.memories.length +
    selected.configuration.length +
    projects.length + knowledge.length + Number(includeDependencies);

  const viewProps: ExportViewProps = {
    agent,
    onAgentChange: source => void scan(source),
    inventory,
    selected,
    query,
    project,
    projects,
    knowledge,
    extras,
    encrypt,
    includeDependencies,
    recipient,
    exportPreview,
    exportHeading,
    disabled,
    onQueryChange: setQuery,
    onToggleFile: toggleFile,
    onBatchSetFiles: (key, files) => {
      setSelected(old => ({ ...old, [key]: files }));
      setExportPreview(undefined);
    },
    onClearAll: () => {
      setSelected(emptySelection);
      setProjects([]);
      setKnowledge([]);
      setIncludeDependencies(false);
      setExtras("");
      setExportPreview(undefined);
    },
    onPickProject: () =>
      void work(
        t("Waiting for a project…"),
        async () => {
          const path = await desktop.pick("project");
          if (path) includeProject(path);
        },
        { isPicker: true },
      ),
    onIncludeProject: includeProject,
    onRemoveProject: removeProject,
    onPickKnowledge: () => void work(t("Waiting for a location…"), async () => {
      const path = await desktop.pick("knowledge");
      if (!path) return;
      setKnowledge(old => old.includes(path) ? old : [...old, path]);
      setExportPreview(undefined);
    }, { isPicker: true }),
    onRemoveKnowledge: path => {
      setKnowledge(old => old.filter(item => item !== path));
      setExportPreview(undefined);
    },
    onExtrasChange: value => {
      setExtras(value);
      setExportPreview(undefined);
    },
    onEncryptChange: setEncrypt,
    onDependenciesChange: checked => { setIncludeDependencies(checked); setExportPreview(undefined); },
    onRecipientChange: setRecipient,
    onScan: () => void scan(),
    onPreviewItem: (category, name) => agent === "codex"
      ? desktop.previewItem(category, name)
      : desktop.previewItem(category, name, agent),
    onPreview: () => void preview(),
    onBackToSelect: () => setExportPreview(undefined),
    onSave: () => void save(),
  };

  return { selectedCount, viewProps };
}
