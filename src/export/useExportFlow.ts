import { useEffect, useRef, useState } from "react";
import { useLanguage } from "../i18n/i18n";
import { desktop } from "../tauri/native";
import type { ExportPreview, Inventory, Selection } from "../tauri/protocol";
import type { ExportViewProps } from "./ExportView";
import { type CategoryKey, type ExportSelectionState, parseExtraProjectFiles } from "./selection";

const emptySelection: ExportSelectionState = {
  sessions: [],
  artifacts: [],
  skills: [],
  guidance: [],
  memories: [],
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
  const [inventory, setInventory] = useState<Inventory>(emptyInventory);
  const [selected, setSelected] = useState<ExportSelectionState>(emptySelection);
  const [query, setQuery] = useState("");
  const [project, setProject] = useState<string>();
  const [extras, setExtras] = useState("");
  const [encrypt, setEncrypt] = useState(false);
  const [recipient, setRecipient] = useState("");
  const [exportPreview, setExportPreview] = useState<{
    selection: Selection;
    plan: ExportPreview;
    recipient?: string;
  }>();
  const exportHeading = useRef<HTMLHeadingElement>(null);

  function scan() {
    return work(t("Scanning local data…"), async () => {
      const items = await desktop.inventory();
      setInventory(items);
      setSelected(old => ({
        skills: old.skills.filter(item => items.skills.includes(item)),
        sessions: old.sessions.filter(item => items.sessions.includes(item)),
        artifacts: old.artifacts.filter(item => items.artifacts.includes(item)),
        guidance: old.guidance.filter(item => items.guidance.includes(item)),
        memories: old.memories.filter(item => items.memories.includes(item)),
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

  function chooseProject(path?: string) {
    setProject(path);
    setExtras("");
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
    Number(Boolean(project));

  const viewProps: ExportViewProps = {
    inventory,
    selected,
    query,
    project,
    extras,
    encrypt,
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
      chooseProject();
    },
    onPickProject: () =>
      void work(
        t("Waiting for a project…"),
        async () => {
          const path = await desktop.pick("project");
          if (path) chooseProject(path);
        },
        { isPicker: true },
      ),
    onIncludeProject: chooseProject,
    onRemoveProject: () => chooseProject(),
    onExtrasChange: value => {
      setExtras(value);
      setExportPreview(undefined);
    },
    onEncryptChange: setEncrypt,
    onRecipientChange: setRecipient,
    onScan: () => void scan(),
    onPreviewItem: desktop.previewItem,
    onPreview: () => void preview(),
    onBackToSelect: () => setExportPreview(undefined),
    onSave: () => void save(),
  };

  return { selectedCount, viewProps };
}
