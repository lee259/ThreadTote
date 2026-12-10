import { ActionIcon } from "@mantine/core";
import { useLanguage } from "../i18n/i18n";
import { IconClose } from "../shared/icons";
import type { useDesktopUpdate } from "./useDesktopUpdate";
import * as styles from "./UpdateControls.css";

interface UpdateBannerProps {
  disabled: boolean;
  update: ReturnType<typeof useDesktopUpdate>;
  onOpenSettings: () => void;
  onRestart: () => void;
}

export function UpdateBanner({ disabled, update, onOpenSettings, onRestart }: UpdateBannerProps) {
  const { t } = useLanguage();
  const { state, dismissedVersion, dismiss } = update;

  if (state.phase === "restart_required") {
    return (
      <div className={styles.banner}>
        <button
          type="button"
          className={styles.bannerAction}
          disabled={disabled}
          onClick={onRestart}
        >
          <span className={styles.bannerDot} aria-hidden="true" />
          <span className={styles.bannerText}>{t("Restart to finish update")}</span>
        </button>
      </div>
    );
  }

  const offer = state.phase === "ready" && state.status?.status === "available" ? state.status : undefined;
  if (!offer || dismissedVersion === offer.version) {
    return null;
  }

  return (
    <div className={styles.banner}>
      <button
        type="button"
        className={styles.bannerAction}
        disabled={disabled}
        onClick={onOpenSettings}
      >
        <span className={styles.bannerDot} aria-hidden="true" />
        <span className={styles.bannerText}>{t("Update available: v{0}", offer.version)}</span>
      </button>
      <ActionIcon
        size="xs"
        variant="subtle"
        color="gray"
        aria-label={t("Dismiss update notice")}
        title={t("Dismiss update notice")}
        disabled={disabled}
        onClick={() => dismiss(offer.version)}
      >
        <IconClose size={12} />
      </ActionIcon>
    </div>
  );
}
