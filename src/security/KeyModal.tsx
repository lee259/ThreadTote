import * as styles from "./KeyModal.css";
import { useLanguage } from "../i18n/i18n";
import { Button, CopyButton, Group, Modal, Stack, Text, TextInput } from "@mantine/core";
import { useReducedMotion } from "@mantine/hooks";
import { IconCheck, IconCopy, IconKey, IconLock } from "../shared/icons";

export interface KeyModalProps {
  opened: boolean;
  onClose: () => void;
  generatedRecipient: string;
  identityPath: string;
  disabled: boolean;
  onGenerate: () => void;
}

export function KeyModal({
  opened,
  onClose,
  generatedRecipient,
  identityPath,
  disabled,
  onGenerate,
}: KeyModalProps) {
  const { t } = useLanguage();
  const transitionDuration = useReducedMotion() ? 0 : 120;
  return (
    <Modal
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
      centered
      size="md"
      radius={12}
      transitionProps={{ duration: transitionDuration }}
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
                      size="xs"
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
    </Modal>
  );
}
