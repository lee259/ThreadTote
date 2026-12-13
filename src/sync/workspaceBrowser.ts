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
  private scrollTop = 0;
  private checkedAt = 0;
  private revision = -1;
  private pending?: Promise<WorkspaceList>;

  readonly restoreScroll = (element: HTMLElement | null) => {
    if (!element) return;
    element.scrollTop = this.scrollTop;
    return () => { this.scrollTop = element.scrollTop; };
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
