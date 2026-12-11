import { useRef, useState } from "react";
import type { ItemPreviewState, PreviewItem } from "../export/ItemPreviewModal";
import type { Agent, Desktop } from "../tauri/protocol";

export function useSyncItemPreview(readPreview: Desktop["previewItem"]) {
  const [itemPreview, setItemPreview] = useState<ItemPreviewState>();
  const currentPreview = useRef<ItemPreviewState>(undefined);

  function showPreview(preview?: ItemPreviewState) {
    currentPreview.current = preview;
    setItemPreview(preview);
  }

  async function openItemPreview(item: PreviewItem, source?: Agent) {
    const pending = { item, agent: source };
    showPreview(pending);
    try {
      const result = await readPreview(item.category, item.path, source);
      if (currentPreview.current === pending) showPreview({ ...pending, result });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (currentPreview.current === pending) showPreview({ ...pending, error: message });
    }
  }

  async function loadMoreItemPreview(nextLimit: number) {
    const active = itemPreview;
    if (!active?.result || active.loadingMore || currentPreview.current !== active) return;
    const pending = { ...active, error: undefined, loadingMore: true };
    showPreview(pending);
    try {
      const result = await readPreview(active.item.category, active.item.path, active.agent, nextLimit);
      if (currentPreview.current === pending) showPreview({ ...pending, result, loadingMore: false });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (currentPreview.current === pending) showPreview({ ...pending, error: message, loadingMore: false });
    }
  }

  return { itemPreview, openItemPreview, loadMoreItemPreview, closeItemPreview: () => showPreview() };
}
