import { useRef, useState } from "react";
import type { ItemPreviewState, PreviewItem } from "../export/ItemPreviewModal";
import type { Agent, Desktop } from "../tauri/protocol";

export function useSyncItemPreview(readPreview: Desktop["previewItem"]) {
  const [itemPreview, setItemPreview] = useState<ItemPreviewState>();
  const latestRequest = useRef(0);

  async function openItemPreview(item: PreviewItem, source?: Agent) {
    const request = ++latestRequest.current;
    setItemPreview({ item, agent: source });
    try {
      const result = await readPreview(item.category, item.path, source);
      if (request === latestRequest.current) setItemPreview({ item, agent: source, result });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (request === latestRequest.current) setItemPreview({ item, agent: source, error: message });
    }
  }

  async function loadMoreItemPreview(nextLimit: number) {
    const active = itemPreview;
    if (!active?.result || active.loadingMore) return;
    const request = ++latestRequest.current;
    setItemPreview({ ...active, error: undefined, loadingMore: true });
    try {
      const result = await readPreview(active.item.category, active.item.path, active.agent, nextLimit);
      if (request === latestRequest.current) {
        setItemPreview({ ...active, result, error: undefined, loadingMore: false });
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (request === latestRequest.current) {
        setItemPreview({ ...active, error: message, loadingMore: false });
      }
    }
  }

  function closeItemPreview() {
    latestRequest.current++;
    setItemPreview(undefined);
  }

  return { itemPreview, openItemPreview, loadMoreItemPreview, closeItemPreview };
}
