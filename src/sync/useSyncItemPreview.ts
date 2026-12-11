import { useState } from "react";
import type { ItemPreviewState, PreviewItem } from "../export/ItemPreviewModal";
import type { Agent, Desktop } from "../tauri/protocol";

export function useSyncItemPreview(readPreview: Desktop["previewItem"]) {
  const [itemPreview, setItemPreview] = useState<ItemPreviewState>();

  async function openItemPreview(item: PreviewItem, source?: Agent) {
    setItemPreview({ item, agent: source });
    try {
      const result = await readPreview(item.category, item.path, source);
      setItemPreview(curr => curr?.item === item ? { item, agent: source, result } : curr);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setItemPreview(curr => curr?.item === item ? { item, agent: source, error: message } : curr);
    }
  }

  async function loadMoreItemPreview(nextLimit: number) {
    const active = itemPreview;
    if (!active || active.loadingMore) return;
    setItemPreview(curr => curr?.item === active.item ? { ...curr, loadingMore: true } : curr);
    try {
      const result = await readPreview(active.item.category, active.item.path, active.agent, nextLimit);
      setItemPreview(curr => curr?.item === active.item
        ? { item: active.item, agent: active.agent, result, loadingMore: false }
        : curr);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setItemPreview(curr => curr?.item === active.item ? { ...curr, error: message, loadingMore: false } : curr);
    }
  }

  return { itemPreview, openItemPreview, loadMoreItemPreview, closeItemPreview: () => setItemPreview(undefined) };
}
