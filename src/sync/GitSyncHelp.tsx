import { Button, Code, CopyButton, Group, Stack, Text, TextInput } from "@mantine/core";
import { useState } from "react";
import { useLanguage } from "../i18n/i18n";
import { DesktopModal } from "../shared/DesktopModal";

function issueFor(raw: string) {
  if (/file ?name too long|path too long|os error 206/i.test(raw)) return "path";
  if (/permission denied.*publickey/i.test(raw)) return "ssh";
  if (/failed to connect|couldn't connect|timed out|could not resolve (host|proxy)|connection reset/i.test(raw)) return "network";
  if (/not a git repository|cannot verify the local git sync folder|damaged default git cache/i.test(raw)) return "cache";
}

function CommandLine({ value }: { value: string }) {
  const { t } = useLanguage();
  return <Group gap="xs" wrap="nowrap">
    <Code style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere", userSelect: "text" }}>{value}</Code>
    <CopyButton value={value}>
      {({ copied, copy }) => <Button size="compact-xs" variant="light" onClick={copy}>
        {copied ? t("Copied") : t("Copy command")}
      </Button>}
    </CopyButton>
  </Group>;
}

// Only generate shell commands from plain GitHub owner/repo names. Never interpolate
// arbitrary URLs, credentials, branch names or parts of a Git error into a command.
function githubPath(repo: string) {
  return /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w-]+\/[\w.-]+)\/?$/i.exec(repo.trim())?.[1];
}

export function GitSyncHelp({ raw = "", repo, repairable = false }: {
  raw?: string;
  repo: string;
  repairable?: boolean;
}) {
  const { t } = useLanguage();
  const [opened, setOpened] = useState(false);
  const [port, setPort] = useState("");
  const issue = issueFor(raw) ?? (repairable ? "cache" : undefined);
  if (!issue) return null;

  const path = githubPath(repo);
  const https = path && /^https:/i.test(repo.trim()) ? `https://github.com/${path}` : undefined;
  const valid = /^[1-9]\d{0,4}$/.test(port) && Number(port) <= 65535;
  const proxy = `http://127.0.0.1:${port}`;
  return <>
    <Button size="compact-xs" variant="subtle" onClick={() => setOpened(true)}>{t("Troubleshoot")}</Button>
    <DesktopModal opened={opened} onClose={() => { setOpened(false); setPort(""); }}
      size="lg" centered title={t("Git sync troubleshooting")} closeButtonProps={{ "aria-label": t("Close") }}>
      <Stack gap="sm">
        {issue === "path" && <>
          <Text size="sm">{t("On Windows, ThreadTote already enables long paths for sync. If the same file still fails, check for an unusually long folder or file name. Keep original sessions in place.")}</Text>
          <Text size="sm">{t("For an older app or a terminal checkout, check your Git setting. No output means there is no global value.")}</Text>
          <CommandLine value="git config --global --get core.longpaths" />
          <Text size="sm">{t("Optional for older versions. This changes Git for every repository under your Windows account. Retry sync afterward.")}</Text>
          <CommandLine value="git config --global core.longpaths true" />
        </>}
        {issue === "network" && <>
          <Text size="sm">{t("Test the repository from a terminal. If the browser works but Git times out, check the proxy used by Git. A browser proxy may apply only to browser traffic.")}</Text>
          {https && <>
            <CommandLine value={`git ls-remote --heads ${https}`} />
            <TextInput size="xs" label={t("Local HTTP or mixed proxy port (optional)")} inputMode="numeric" maxLength={5}
              description={t("Use the port shown by your trusted local proxy. Check that the selected route uses a proxy server.")}
              value={port} onChange={event => setPort(event.currentTarget.value)}
              error={port && !valid ? t("Enter a port from 1 to 65535.") : undefined} />
            {valid && <>
              <Text size="sm">{t("Test once without saving. A branch hash confirms read access.")}</Text>
              <CommandLine value={`git -c http.https://github.com.proxy=${proxy} ls-remote --heads ${https}`} />
              <Text size="sm">{t("If the test succeeds, you can save the proxy for all GitHub HTTPS repositories in your account. This replaces the previous value. Test the connection again after saving.")}</Text>
              <CommandLine value={`git config --global http.https://github.com.proxy ${proxy}`} />
              <Text size="sm">{t("To remove this setting, run the following command. Restore any previous value separately.")}</Text>
              <CommandLine value="git config --global --unset http.https://github.com.proxy" />
            </>}
          </>}
        </>}
        {issue === "ssh" && <>
          <Text size="sm">{t("Check which account your SSH key identifies. That account needs access to this repository. Add only the public key to the account.")}</Text>
          {path && <CommandLine value="ssh -T git@github.com" />}
          <Text size="sm">{t("Alternatively, paste the HTTPS clone URL into Auto-sync settings, test the connection and save.")}</Text>
          {path && <Code style={{ overflowWrap: "anywhere" }}>{`https://github.com/${path}`}</Code>}
        </>}
        {(issue === "cache" || repairable) && <>
          <Text size="sm">{t("Test the connection first. In Sync, choose Repair and sync. ThreadTote verifies the new cache before backing up the old one. Keep the backup until you confirm your files arrived.")}</Text>
          {!repairable && <Text size="sm">{t("For a custom cache, quit ThreadTote from the tray. Only rename the folder if it is dedicated to sync. Keep it as a backup, reopen the app and retry.")}</Text>}
        </>}
        <Text size="xs" c="dimmed">{t("Copying a command does not run it. Review each command before running it in a terminal.")}</Text>
      </Stack>
    </DesktopModal>
  </>;
}
