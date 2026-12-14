import { Modal, type ModalProps } from "@mantine/core";
import { useReducedMotion } from "@mantine/hooks";

type DesktopModalProps = Omit<ModalProps, "closeButtonProps" | "transitionProps"> & {
  closeButtonProps: NonNullable<ModalProps["closeButtonProps"]> & { "aria-label": string };
};

export function DesktopModal({ onKeyDown, ...props }: DesktopModalProps) {
  const reducedMotion = useReducedMotion();
  return (
    <Modal
      centered
      radius="var(--radius-lg)"
      {...props}
      onKeyDown={event => {
        if (event.key === "Escape" && event.nativeEvent.isComposing) {
          event.stopPropagation();
          event.nativeEvent.stopPropagation();
          return;
        }
        onKeyDown?.(event);
      }}
      transitionProps={{ duration: reducedMotion ? 0 : 120 }}
    />
  );
}
