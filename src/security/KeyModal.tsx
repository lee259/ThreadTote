import { CopyAction } from "../shared/CopyAction";
import * as styles from "./KeyModal.css";
import { useLanguage } from "../i18n/i18n";
import { Button, Group, Stack, Text, TextInput } from "@mantine/core";
import { DesktopModal } from "../shared/DesktopModal";
import { IconKey, IconLock } from "../shared/icons";

export interface KeyModalProps {
  opened: boolean;
  error?: string;
  onClose: () => void;
  generatedRecipient: string;
  identityPath: string;
  disabled: boolean;
  generating?: boolean;
  onGenerate: () => void;
}

export function KeyModal({
  opened,
  error,
  onClose,
  generatedRecipient,
  identityPath,
  disabled,
  generating,
  onGenerate,
}: KeyModalProps) {
  const { t } = useLanguage();
  return (
    <DesktopModal
      opened={opened}
      onClose={onClose}
      closeOnEscape={!disabled}
      closeOnClickOutside={!disabled}
      closeButtonProps={{ "aria-label": t("Close encryption keys"), disabled }}
      title={
        <span className="modal-title">
          <IconLock size={16} />
          <span>{t("Encryption keys")}</span>
        </span>
      }
      size="md"
    >
      <Stack gap="md">
        <Text size="sm" c="dimmed" lh={1.55}>{t("Generate a key pair on the receiving device. Keep the private key here and send the public key to the source device.")}</Text>

        <Group>
          <Button
            variant="default"
            leftSection={<IconKey size={15} />}
            loading={generating}
            disabled={disabled}
            onClick={onGenerate}
          >{generating ? t("Generating receiving keys…") : t("Generate receiving keys")}</Button>
        </Group>

        {error && <Text role="alert" className={styles.error}>{error}</Text>}
        {generatedRecipient && (
          <Stack gap="sm" className={styles.resultBox}>
            {identityPath && (
              <div className={styles.savedPath}>
                <span className={styles.savedLabel}>{t("Private key saved")}</span>
                <code className="mono">{identityPath}</code>
              </div>
            )}

            <Group gap={8} align="flex-end" wrap="nowrap">
              <TextInput
                style={{ flex: 1, minWidth: 0 }}
                label={t("Recipient’s public key")}
                readOnly
                value={generatedRecipient}
                classNames={{ input: "mono" }}
              />
              <CopyAction value={generatedRecipient} label={t("Copy")} variant="default" />
            </Group>
          </Stack>
        )}
      </Stack>
    </DesktopModal>
  );
}
