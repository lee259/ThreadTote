import { useLanguage } from "../i18n/i18n";
import { agentName } from "../shared/agents";
import { WorkbenchTask } from "../shared/WorkbenchTask";
import type { AutoSyncProgress } from "../tauri/protocol";

export function RemoteSyncProgress({ progress, cancelling, confirmed }: {
  progress?: AutoSyncProgress | null;
  cancelling?: boolean;
  confirmed?: number;
}) {
  const { t } = useLanguage();
  let label = t("Syncing…");
  switch (progress?.stage) {
    case "connecting": label = t("Connecting to sync destination…"); break;
    case "git_fetching": label = t("Fetching the latest Git snapshot…"); break;
    case "git_download": label = t("Downloading missing content…"); break;
    case "git_writing": label = t("Uploading Git objects…"); break;
    case "git_receiving": label = t("Receiving Git objects…"); break;
    case "git_resolving": label = t("Resolving Git deltas…"); break;
    case "git_checkout": label = t("Updating the local Git cache…"); break;
    case "scanning": label = t("Scanning local files…"); break;
    case "pushing": label = t("Checking local files for changes…"); break;
    case "uploading": label = progress.batch_index
      ? t("Pushing batch {0} to Git…", progress.batch_index)
      : t("Pushing changes to Git remote…"); break;
    case "pushed": label = t("Git push confirmed"); break;
    case "pulling": label = t("Pulling changes from other devices…"); break;
  }
  const gitStep = progress?.stage.startsWith("git_");
  const count = !cancelling && (gitStep || progress?.stage === "pushing") && progress?.total && progress.completed != null
    ? { done: progress.completed, total: progress.total }
    : undefined;
  const file = progress?.stage === "pushing" ? progress.current_file : undefined;
  const checked = count && (gitStep ? `${count.done}/${count.total}` : t("Checked {0} of {1}", count.done, count.total));
  const pushed = confirmed !== undefined && (confirmed > 0 || progress?.stage === "uploading") ? t("{0} files confirmed pushed this run", confirmed) : undefined;
  return <WorkbenchTask
    label={cancelling ? t("Cancelling sync…") : label}
    running
    percent={count ? count.done / count.total * 100 : undefined}
    meta={[checked, !cancelling && progress?.transfer, pushed].filter(Boolean).join(" · ")}
    detail={file && !cancelling
      ? <><span>{progress?.current_agent && agentName(progress.current_agent)} </span><code>{file}</code></>
      : progress?.stage === "git_writing" ? t("Git reports packed objects and transfer speed. Files are confirmed when the push succeeds.")
      : gitStep && !cancelling ? t("Git progress measures the current step. Session and file counts are checked after download.")
      : t("No file details for this step.")}
  />;
}
