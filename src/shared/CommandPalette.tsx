import { useEffect, useMemo, useRef, useState } from "react";
import { useLanguage } from "../i18n/i18n";
import { DesktopModal } from "./DesktopModal";
import {
  IconExport,
  IconRefresh,
  IconRestore,
  IconSearch,
  IconSettings,
  IconSync,
} from "./icons";

export interface PaletteCommand {
  id: string;
  label: string;
  hint?: string;
  shortcut?: string;
  icon: "sync" | "export" | "import" | "settings" | "refresh";
  disabled?: boolean;
  run: () => void;
}

const icons = {
  sync: IconSync,
  export: IconExport,
  import: IconRestore,
  settings: IconSettings,
  refresh: IconRefresh,
};

export function CommandPalette({
  opened,
  onClose,
  commands,
}: {
  opened: boolean;
  onClose: () => void;
  commands: PaletteCommand[];
}) {
  const { t } = useLanguage();
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const optionRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const enabled = commands.filter(item => !item.disabled);
    if (!q) return enabled;
    return enabled.filter(item =>
      `${item.label} ${item.hint ?? ""}`.toLowerCase().includes(q),
    );
  }, [commands, query]);

  useEffect(() => {
    if (!opened) {
      setQuery("");
      setIndex(0);
      return;
    }
    const timer = window.setTimeout(() => inputRef.current?.focus(), 10);
    return () => window.clearTimeout(timer);
  }, [opened]);

  useEffect(() => {
    setIndex(0);
  }, [query]);

  function execute(cmd: PaletteCommand | undefined) {
    if (!cmd || cmd.disabled) return;
    onClose();
    cmd.run();
  }

  return (
    <DesktopModal
      opened={opened}
      onClose={onClose}
      size="md"
      withCloseButton={false}
      padding={0}
      closeButtonProps={{ "aria-label": t("Close") }}
      classNames={{ body: "palette-modal-body" }}
    >
      <div
        className="command-palette"
        onKeyDown={event => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            if (!visible.length) return;
            const delta = event.key === "ArrowDown" ? 1 : -1;
            const next = (index + delta + visible.length) % visible.length;
            setIndex(next);
            const targetOption = optionRefs.current[next];
            targetOption?.scrollIntoView?.({ block: "nearest" });
            if (event.target instanceof HTMLButtonElement) {
              targetOption?.focus();
            }
          } else if (event.key === "Enter") {
            if (event.target instanceof HTMLButtonElement) return;
            event.preventDefault();
            execute(visible[index]);
          }
        }}
      >
        <div className="command-palette-input-row">
          <IconSearch size={15} />
          <input
            ref={inputRef}
            className="command-palette-input"
            value={query}
            placeholder={t("Jump to a view or action…")}
            aria-label={t("Command palette")}
            onChange={event => setQuery(event.currentTarget.value)}
          />
          <kbd className="command-kbd">Esc</kbd>
        </div>
        <div className="command-palette-list" role="listbox" aria-label={t("Commands")}>
          {visible.length === 0 ? (
            <div className="command-palette-empty">{t("No matching commands")}</div>
          ) : (
            visible.map((cmd, idx) => {
              const Icon = icons[cmd.icon];
              const active = idx === index;
              return (
                <button
                  key={cmd.id}
                  ref={el => { optionRefs.current[idx] = el; }}
                  type="button"
                  role="option"
                  aria-selected={active}
                  data-active={active || undefined}
                  className="command-palette-item"
                  onFocus={() => setIndex(idx)}
                  onMouseEnter={() => setIndex(idx)}
                  onClick={() => execute(cmd)}
                >
                  <Icon size={15} />
                  <span className="command-palette-label">
                    <strong>{cmd.label}</strong>
                    {cmd.hint && <small>{cmd.hint}</small>}
                  </span>
                  {cmd.shortcut && <kbd className="command-kbd">{cmd.shortcut}</kbd>}
                </button>
              );
            })
          )}
        </div>
      </div>
    </DesktopModal>
  );
}
