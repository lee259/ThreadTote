import { ActionIcon, Button, Progress } from "@mantine/core";
import { formatSize } from "../shared/format";
import { useLanguage } from "../i18n/i18n";
import { desktop } from "../tauri/native";
import { IconRefresh } from "../shared/icons";
import type { Work } from "../shared/migrationFlow";
import type { useDesktopUpdate } from "./useDesktopUpdate";
import * as styles from "./UpdateControls.css";

export function UpdateControls({ disabled, unsaved, work, update }: {
  unsaved: boolean;
  disabled: boolean;
  work: Work;
  update: ReturnType<typeof useDesktopUpdate>;
}) {
  const { t, errorText } = useLanguage();
  const { state, check, install, restart } = update;
  const status = state.phase === "ready" ? state.status : undefined;
  const offer = status?.status === "available" ? status : undefined;
  const checkLabel = t("Check for updates");

  if (state.phase === "restarting") {
    return (
      <div className={styles.row}>
        <div className={styles.info}>
          <h2 id="settings-updates" className={styles.title}>{t("Updates")}</h2>
          <p className={styles.message} role="status">{t("Restarting ThreadTote…")}</p>
        </div>
      </div>
    );
  }

  if (state.phase === "updating") {
    const { progress } = state;
    const download = progress?.phase === "downloading" ? progress : undefined;
    const percent = download?.percent ?? null;
    const size = download?.received == null ? undefined : [
      formatSize(download.received),
      download.total ? formatSize(download.total) : undefined,
    ].filter(Boolean).join(" / ");
    const label = progress?.phase === "installing"
      ? t("Verifying and installing…")
      : progress ? t("Downloading…") : t("Preparing download…");

    return (
      <div className={styles.progressPanel}>
        <div className={styles.progressLabel}>
          <h2 id="settings-updates" className={styles.title}>{t("Updates")}</h2>
          <span className={styles.progressMeta}>
            <span role="status">{label}</span>
            {size && <span>{size}</span>}
            {percent !== null && <span aria-hidden="true">{percent}%</span>}
          </span>
        </div>
        <Progress.Root
          size={6}
          role="progressbar"
          aria-label={label}
          aria-valuenow={percent ?? undefined}
          aria-valuetext={size ? [percent === null ? null : `${percent}%`, size].filter(Boolean).join(" · ") : undefined}
          classNames={{ root: styles.track, section: percent === null ? styles.indeterminate : styles.fill }}
        >
          <Progress.Section
            key={percent === null ? "indeterminate" : "determinate"}
            value={percent ?? 32}
            withAria={false}
          />
        </Progress.Root>
      </div>
    );
  }

  const message = state.phase === "restart_required"
    ? t("Update installed. Restart to finish.")
    : offer
      ? t("New version {0}", offer.version)
      : status?.status === "unconfigured"
        ? t("In-app updates are not configured for this build.")
        : status?.status === "unsupported"
          ? t("In-app updates are available on Apple Silicon Macs and Windows x64.")
          : status?.status === "current" && t("ThreadTote {0} is up to date.", status.current_version);
  const error = "error" in state ? state.error : undefined;
  const networkError = error === "Could not reach the update server. Check your connection and retry."
    || error === "Update download failed. Check your connection and retry.";

  return (
    <div className={styles.row}>
      <div className={styles.info}>
        <h2 id="settings-updates" className={styles.title}>{t("Updates")}</h2>
        {message && <p className={offer ? styles.availableMessage : styles.message} role="status">{message}</p>}
        {unsaved && (offer || state.phase === "restart_required") && <p className={styles.message}>{t("Save or discard your edits before installing or restarting.")}</p>}
        {(offer || state.phase === "restart_required") && disabled && !unsaved && <p className={styles.message}>{t("Update available after the current task finishes.")}</p>}
        {error && <p className={styles.error} role="alert">{errorText(error)}
          {networkError && <>{" "}<a href="https://github.com/lee259/ThreadTote/releases/latest"
            onClick={event => {
              event.preventDefault();
              void Promise.resolve(desktop.openExternalUrl(event.currentTarget.href)).catch(() => {});
            }}>{t("Download manually")}</a></>}
        </p>}
      </div>
      <div className={styles.actions}>
        {state.phase === "restart_required" ? (
          <Button
            variant="filled"
            disabled={disabled || unsaved}
            onClick={() => void work(t("Restarting ThreadTote…"), restart)}
          >
            {t("Restart ThreadTote")}
          </Button>
        ) : offer ? (
          <>
            <Button
              variant="filled"
              aria-label={t("Install update")}
              disabled={disabled || unsaved}
              onClick={() => void work(t("Updating ThreadTote…"), () => install(offer.version))}
            >
              {error ? t("Retry update") : t("Update")}
            </Button>
            <ActionIcon
              variant="subtle"
              color="gray"
              aria-label={checkLabel}
              title={checkLabel}
              disabled={disabled}
              onClick={() => void check()}
            >
              <IconRefresh size={13} />
            </ActionIcon>
          </>
        ) : (
          <Button
            variant="default"
            leftSection={<IconRefresh size={13} />}
            disabled={disabled || state.phase === "checking" ||
              status?.status === "unsupported" || status?.status === "unconfigured"}
            onClick={() => void check()}
          >
            {state.phase === "checking" ? t("Checking for updates…") : checkLabel}
          </Button>
        )}
      </div>
    </div>
  );
}
