import { Button, CopyButton, Group, Modal, Stack, Text, TextInput } from "@mantine/core";
import { IconCheck, IconCopy, IconKey, IconLock } from "./icons";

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
  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title={
        <span className="modal-title">
          <IconLock size={16} />
          <span>加密接收设置</span>
        </span>
      }
      centered
      size="md"
      radius="lg"
      transitionProps={{ duration: 120 }}
    >
      <Stack gap="md">
        <Text size="sm" c="dimmed" lh={1.55}>
          需要接收加密迁移包时，在本机生成一对接收密钥：私钥留在当前设备用于解密，公钥发送给导出设备用于加密打包。
        </Text>

        <Group>
          <Button
            variant="default"
            leftSection={<IconKey size={15} />}
            disabled={disabled}
            onClick={onGenerate}
          >
            生成接收密钥
          </Button>
        </Group>

        {generatedRecipient && (
          <Stack gap="sm" className="key-result-box">
            {identityPath && (
              <div className="key-saved-path">
                <span className="key-saved-label">本机私钥已保存</span>
                <code className="mono">{identityPath}</code>
              </div>
            )}

            <TextInput
              label="接收设备公钥"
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
                      {copied ? "已复制" : "复制"}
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
