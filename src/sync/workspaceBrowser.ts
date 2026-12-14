import { desktop } from "../tauri/native";
import type { WorkspaceList } from "../tauri/protocol";

const FRESH_MS = 30_000;

// Owned by one sync workbench and destination, never shared between devices.
// A view may unmount while discovery is running. Keep the promise and the last
// successful result here, but never cache a confirmation or a write plan.
export class WorkspaceBrowser {
  listing?: WorkspaceList;
  query = "";
  expanded?: string;
  missingOnly = false;
  limit = 8;
  linked = false;
  openTrees = new Set<string>();
  showTemporary = false;
  order: string[] = [];
  private anchor?: { id: string; top: number };
  private pane?: HTMLElement;

  // Preserve the row being read, even if a refresh inserts content above it.
  private remember = () => {
    const pane = this.pane;
    if (!pane || !pane.clientHeight) return;
    this.scrollTop = pane.scrollTop;
    const bounds = pane.getBoundingClientRect();
    const rows = Array.from(pane.querySelectorAll<HTMLElement>("[data-workspace-id]"));
    const visible = rows.filter(row => row.getBoundingClientRect().bottom > bounds.top && row.getBoundingClientRect().top < bounds.bottom);
    const row = visible.find(r => r.dataset.workspaceId === this.expanded) ?? visible[0];
    this.anchor = row && this.scrollTop > 0 ? { id: row.dataset.workspaceId!, top: row.getBoundingClientRect().top - bounds.top } : undefined;
  };

  restoreAnchor() {
    const pane = this.pane;
    if (!pane || !this.anchor || !pane.clientHeight) return;
    const row = Array.from(pane.querySelectorAll<HTMLElement>("[data-workspace-id]")).find(r => r.dataset.workspaceId === this.anchor?.id);
    if (row) pane.scrollTop += row.getBoundingClientRect().top - pane.getBoundingClientRect().top - this.anchor.top;
  }

  forgetAnchor() { this.anchor = undefined; }
  private scrollTop = 0;
  private checkedAt = 0;
  private revision = -1;
  private pending?: Promise<WorkspaceList>;

  readonly restoreScroll = (element: HTMLElement | null) => {
    if (!element) return;
    this.pane = element;
    element.scrollTop = this.scrollTop;
    this.restoreAnchor();
    element.addEventListener("scroll", this.remember, { passive: true });
    return () => {
      this.remember();
      element.removeEventListener("scroll", this.remember);
      this.pane = undefined;
    };
  };

  fresh(revision: number) {
    return this.revision === revision && Boolean(this.listing && this.checkedAt && Date.now() - this.checkedAt < FRESH_MS);
  }

  read(revision: number, force = false, folder?: string): Promise<WorkspaceList> {
    if (!force && this.revision === revision) {
      if (this.pending) return this.pending;
      if (this.listing && this.fresh(revision)) {
        return Promise.resolve(this.listing);
      }
    }
    this.revision = revision;
    this.checkedAt = 0;
    const request = folder ? desktop.listSyncWorkspaces(folder) : desktop.listSyncWorkspaces();
    const pending: Promise<WorkspaceList> = request.then(result => {
      if (this.pending !== pending) return this.pending ?? this.listing ?? result;
      if (result.remote_error && this.listing) {
        // The native command still returns local projects when the network fails.
        this.listing = { ...result, remote: this.listing.remote, legacy: this.listing.legacy };
      } else {
        this.listing = result;
      }
      if (!result.remote_error) this.checkedAt = Date.now();
      return this.listing;
    }).finally(() => {
      if (this.pending === pending) this.pending = undefined;
    });
    this.pending = pending;
    return pending;
  }
}
