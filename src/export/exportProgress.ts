import type { ExportPreviewProgress } from "../tauri/protocol";

// Only the task row subscribes. Progress ticks must not rebuild the export selection.
export function createExportProgress() {
  let current: ExportPreviewProgress | undefined;
  const listeners = new Set<() => void>();
  return {
    getSnapshot: () => current,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    update(event?: ExportPreviewProgress) {
      current = event;
      listeners.forEach(listener => listener());
    },
  };
}
