import { Button, Checkbox, Divider, Group, SegmentedControl, Stack, Text, TextInput } from "@mantine/core";
import { useEffect, useState } from "react";
import { useLanguage } from "../i18n/i18n";
import { DesktopModal } from "../shared/DesktopModal";
import { formatSize, pathName } from "../shared/format";
import { desktop } from "../tauri/native";
import type { PeerProject, SyncProject, WorkspaceList, WorkspacePreview } from "../tauri/protocol";

function ProjectInfo({ project }: { project: SyncProject }) {
  const { t } = useLanguage();
  return <Stack gap={2}>
    <Text size="sm" fw={600}>{pathName(project.source)} · {t("{0} sessions", project.sessions)}</Text>
    <Text size="xs" c="dimmed">{project.source}</Text>
    <code>{project.origin || t("No portable Git remote")}</code>
    <Text size="xs">{project.branch || t("Detached HEAD")} · <code title={project.head}>{project.head.slice(0, 12)}</code></Text>
  </Stack>;
}

type Review = { root: string; include: string[]; preview: WorkspacePreview };
type Target = { item: PeerProject; action: "link" | "clone"; path: string; changes: boolean; useLocal: boolean };

export function WorkspaceSyncModal({ onClose, onPull, disabled }: {
  onClose: () => void;
  onPull: () => void;
  disabled: boolean;
}) {
  const { t, errorText } = useLanguage();
  const [scope, setScope] = useState("remote");
  const [listing, setListing] = useState<WorkspaceList>();
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [review, setReview] = useState<Review>();
  const [target, setTarget] = useState<Target>();
  const [linked, setLinked] = useState(false);
  const blocked = disabled || busy;
  const message = (err: unknown) => errorText(err instanceof Error ? err.message : String(err));

  useEffect(() => {
    let active = true;
    void desktop.listSyncWorkspaces().then(items => {
      if (active) setListing(items);
    }).catch(err => {
      if (active) setError(message(err));
    }).finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, []);

  async function run(operation: () => Promise<void>) {
    if (blocked) return;
    setBusy(true);
    setError("");
    setNotice("");
    try { await operation(); }
    catch (err) { setError(message(err)); }
    finally { setBusy(false); }
  }

  function preview(root: string, include: string[]) {
    void run(async () => {
      setReview({ root, include, preview: await desktop.previewWorkspaceChanges(root, include) });
    });
  }

  function choose(item: PeerProject, action: Target["action"]) {
    setError("");
    setNotice("");
    setTarget({ item, action, path: action === "link" ? item.matched ?? "" : "", changes: false, useLocal: !item.origin });
  }

  function back() {
    setReview(undefined);
    setTarget(undefined);
    setError("");
  }

  const project = target?.item;
  return <DesktopModal opened centered size="lg" title={t("Git workspaces")} onClose={onClose}
    closeButtonProps={{ "aria-label": t("Close"), disabled: busy && Boolean(target || review) }} closeOnClickOutside={false} closeOnEscape={!busy || !(target || review)}>
    <Stack gap="sm" style={{ overflowWrap: "anywhere" }}>
      {busy && <Text size="sm" role="status">{t("Working with Git workspaces…")}</Text>}
      {error && <Text size="sm" c="red" role="alert">{error}</Text>}
      {notice && <Text size="sm" role="status">{notice}</Text>}
      {linked && !target && !review && <Button disabled={blocked} onClick={onPull}>{t("Pull files and refresh session links")}</Button>}
      {target && project ? <>
        <ProjectInfo project={project} />
        <Text size="sm">{target.action === "link"
          ? t("Link the existing checkout without changing its branch or files.")
          : t("Verify the source before cloning. Only a new directory will be created at the recorded commit.")}</Text>
        {target.action === "clone" && project.matched && project.origin &&
          <Checkbox checked={target.useLocal} disabled={blocked}
            label={t("Copy the matched repository instead of downloading it again")}
            onChange={event => setTarget({ ...target, useLocal: event.currentTarget.checked })} />}
        {target.useLocal && target.action === "clone" && <code>{project.matched}</code>}
        <TextInput size="xs" label={target.action === "link" ? t("Existing repository") : t("New checkout folder")}
          disabled={blocked} value={target.path} onChange={event => setTarget({ ...target, path: event.currentTarget.value })} />
        <Button size="xs" variant="default" disabled={blocked} onClick={() => void run(async () => {
          const folder = await desktop.pick("project");
          if (!folder) return;
          const base = pathName(project.source).replace(/[^a-zA-Z0-9._-]/g, "-").replace(/^\.+/, "") || "project";
          const separator = folder.includes("\\") ? "\\" : "/";
          setTarget({ ...target, path: target.action === "link" ? folder : [folder, base].join(separator) });
        })}>{target.action === "link" ? t("Choose repository") : t("Choose parent folder")}</Button>
        {target.action === "clone" && Boolean(project.changes) &&
          <Checkbox checked={target.changes} disabled={blocked} label={t("Restore shared changes in this new checkout ({0})", formatSize(project.changes!))}
            onChange={event => setTarget({ ...target, changes: event.currentTarget.checked })} />}
        <Group justify="space-between">
          <Button variant="default" disabled={busy} onClick={back}>{t("Back")}</Button>
          <Button disabled={blocked || !target.path.trim()} onClick={() => void run(async () => {
            const result = await desktop.restoreSyncWorkspace({ action: target.action, device: project.device, token: project.token,
              path: target.path.trim(), changes: target.changes, from: target.useLocal ? project.matched ?? undefined : undefined });
            back();
            setLinked(true);
            setNotice(t("Workspace linked at {0}. Pull to update session paths.", result.path));
            setListing(await desktop.listSyncWorkspaces());
          })}>{target.action === "link" ? t("Confirm link") : t("Clone and link")}</Button>
        </Group>
      </> : review ? <>
        <code>{review.root} · {review.preview.head.slice(0, 12)}</code>
        <Text size="sm">{t("Tracked changes include staged and unstaged edits. Select any additional files below. Review them for secrets before sharing.")}</Text>
        <Text size="xs" fw={600}>{t("Tracked files ({0})", review.preview.files.length)}</Text>
        {review.preview.files.map(name => <code key={name}>{name}</code>)}
        {review.preview.untracked.length > 0 && <Text size="xs" fw={600}>{t("Untracked files (optional)")}</Text>}
        {review.preview.untracked.map(name => <Checkbox key={name} disabled={blocked} label={name} checked={review.include.includes(name)}
          onChange={event => preview(review.root, event.currentTarget.checked ? [...review.include, name] : review.include.filter(path => path !== name))} />)}
        <Text size="xs" c={review.preview.encrypted ? "dimmed" : "orange"}>{formatSize(review.preview.bytes)} · {review.preview.encrypted
          ? t("Encrypted with your sync key") : t("Unencrypted. Anyone with access to the sync destination can read these changes.")}</Text>
        <Group justify="space-between">
          <Button variant="default" disabled={busy} onClick={back}>{t("Back")}</Button>
          <Button disabled={blocked || !review.preview.files.length && !review.include.length} onClick={() => void run(async () => {
            await desktop.shareWorkspaceChanges(review.root, review.include, review.preview.plan);
            back();
            setNotice(t("Changes shared once. Later edits require a new preview."));
          })}>{t("Share selected changes")}</Button>
        </Group>
      </> : <>
        <SegmentedControl size="xs" value={scope} disabled={busy} onChange={setScope} data={[
          { value: "remote", label: t("Other devices ({0})", listing?.remote.length ?? 0) },
          { value: "local", label: t("This device ({0})", listing?.local.length ?? 0) },
        ]} />
        <Group gap={6}>
          <Button size="compact-xs" variant="subtle" disabled={blocked} onClick={() => void run(async () => {
            setListing(await desktop.listSyncWorkspaces());
          })}>{t("Refresh")}</Button>
          {scope === "remote" && <Button size="compact-xs" variant="default" disabled={blocked} onClick={() => void run(async () => {
            const path = await desktop.pick("project");
            if (path) setListing(await desktop.listSyncWorkspaces(path));
          })}>{t("Find repositories in a folder")}</Button>}
        </Group>
        {scope === "remote" ? <>
          {listing?.remote_error && <Text size="sm" c="red" role="alert">{errorText(listing.remote_error)}</Text>}
          {listing && !listing.remote_error && (!listing.remote.length || listing.legacy.length > 0) &&
            <Text size="sm" c="dimmed">{t("Missing a workspace? Update ThreadTote on the source device and sync its sessions again.")}</Text>}
          {listing?.remote.map(item => <Stack key={item.token} gap={6}>
            <Divider />
            <Text size="xs" c="dimmed">{item.device}</Text>
            <ProjectInfo project={item} />
            {item.matched && <Text size="sm">{t("Matched checkout: {0}", item.matched)}</Text>}
            {item.local_head && item.local_head !== item.head &&
              <Text size="xs" c="orange">{t("The local commit differs. Linking preserves your checkout.")}</Text>}
            {item.changes && <Text size="xs">{t("Shared changes: {0}", formatSize(item.changes))}</Text>}
            <Group gap="xs">
              <Button size="compact-xs" disabled={blocked} variant="default" onClick={() => choose(item, "link")}>
                {item.matched ? t("Use matched checkout") : t("Link existing repository")}</Button>
              {(item.origin || item.matched) && <Button size="compact-xs" disabled={blocked} variant="light" onClick={() => choose(item, "clone")}>{t("Clone into a new folder")}</Button>}
            </Group>
          </Stack>)}
        </> : <>
          {listing && <Checkbox label={t("Share Git remotes, branches, commits and workspace paths on the next sync")}
            disabled={blocked} checked={listing.enabled} onChange={event => {
              const enabled = event.currentTarget.checked;
              void run(async () => {
                await desktop.configureWorkspaces(enabled);
                setListing({ ...listing, enabled });
                setNotice(t("Saved. Run Sync now to update the shared workspace list."));
              });
            }} />}
          <Text size="sm" c="dimmed">{t("Sync sessions first to share repository details. Code changes are shared only after a separate confirmation.")}</Text>
          {listing?.local.map(item => <Stack key={item.source} gap={6}>
            <Divider />
            <ProjectInfo project={item} />
            <Button size="compact-xs" variant="default" disabled={blocked || !listing.enabled} onClick={() => preview(item.source, [])}>{t("Preview changes")}</Button>
          </Stack>)}
        </>}
      </>}
    </Stack>
  </DesktopModal>;
}
