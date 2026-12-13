import * as styles from "./KeyModal.css";
import { useLanguage } from "../i18n/i18n";
import { Button, CopyButton, Group, Stack, Text, TextInput } from "@mantine/core";
import { DesktopModal } from "../shared/DesktopModal";
import { IconCheck, IconCopy, IconKey, IconLock } from "../shared/icons";

export interface KeyModalProps {
  opened: boolean;
  error?: string;
  onClose: () => void;
  generatedRecipient: string;
  identityPath: string;
  disabled: boolean;
  onGenerate: () => void;
}

export function KeyModal({
  opened,
  error,
  onClose,
  generatedRecipient,
  identityPath,
  disabled,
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
            disabled={disabled}
            onClick={onGenerate}
          >{t("Generate receiving keys")}</Button>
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

            <TextInput
              label={t("Recipient’s public key")}
              readOnly
              value={generatedRecipient}
              classNames={{ input: "mono" }}
              rightSectionWidth={88}
              rightSection={
                <CopyButton value={generatedRecipient}>
                  {({ copied, copy }) => (
                    <Button
                      variant={copied ? "light" : "subtle"}
                      color={copied ? "teal" : "blue"}
                      leftSection={copied ? <IconCheck size={13} /> : <IconCopy size={13} />}
                      onClick={copy}
                    >
                      {copied ? t("Copied") : t("Copy")}
                    </Button>
                  )}
                </CopyButton>
              }
            />
          </Stack>
        )}
      </Stack>
    </DesktopModal>
  );
}
