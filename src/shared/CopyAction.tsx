import { ActionIcon, Button } from "@mantine/core";
import { useEffect, useRef, useState } from "react";
import { useLanguage } from "../i18n/i18n";
import { IconAlertTriangle, IconCheck, IconCopy } from "./icons";

interface Props {
  value: string;
  label: string;
  ariaLabel?: string;
  variant?: "default" | "subtle" | "light";
  compact?: boolean;
}

// Only announce success after the clipboard acknowledges this exact value.
export function CopyAction({ value, label, ariaLabel, variant = "subtle", compact }: Props) {
  const { t } = useLanguage();
  const [status, setStatus] = useState<"idle" | "copying" | "done" | "error">("idle");
  const operation = useRef(0);
  useEffect(() => {
    setStatus("idle");
    return () => { operation.current++; };
  }, [value]);
  useEffect(() => {
    if (status !== "done" && status !== "error") return;
    const timer = window.setTimeout(() => setStatus("idle"), 2000);
    return () => window.clearTimeout(timer);
  }, [status]);
  async function copy() {
    if (status === "copying") return;
    const id = ++operation.current;
    setStatus("copying");
    try {
      await navigator.clipboard.writeText(value);
      if (operation.current === id) setStatus("done");
    } catch {
      if (operation.current === id) setStatus("error");
    }
  }
  const done = status === "done";
  const failed = status === "error";
  const Icon = done ? IconCheck : failed ? IconAlertTriangle : IconCopy;
  const text = done ? t("Copied") : failed ? t("Copy failed") : label;
  const name = done || failed ? text : ariaLabel ?? label;
  const color = done ? "teal" : failed ? "red" : variant === "subtle" ? "gray" : undefined;
  return compact
    ? <ActionIcon variant={variant} aria-label={name} title={name} aria-live="polite"
        color={color} loading={status === "copying"} onClick={copy}><Icon size={14} /></ActionIcon>
    : <Button variant={variant} color={color} aria-label={name} aria-live="polite" leftSection={<Icon size={13} />}
        loading={status === "copying"} onClick={copy}>{text}</Button>;
}
