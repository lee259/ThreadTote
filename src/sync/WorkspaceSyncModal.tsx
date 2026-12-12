import { Button, Checkbox, CloseButton, Group, SegmentedControl, Stack, Text, TextInput } from "@mantine/core";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useLanguage } from "../i18n/i18n";
import { IconGitBranch, IconMonitor, IconSearch } from "../shared/icons";
import { pill } from "../shared/appearance.css";
import * as styles from "./WorkspaceSyncModal.css";
import { DesktopModal } from "../shared/DesktopModal";
import { formatSize, pathName } from "../shared/format";
import { desktop } from "../tauri/native";
import type { PeerProject, SyncProject, WorkspaceList, WorkspacePreview } from "../tauri/protocol";

function ProjectInfo({ project }: { project: SyncProject }) {
  const { t } = useLanguage();
  return <Stack gap={2}>
    <Group gap={8}>
      <Text size="sm" fw={600}>{pathName(project.source)} · {t("{0} sessions", project.sessions)}</Text>
      <span className={`${pill({ tone: "neutral" })} ${styles.branch}`}><IconGitBranch size={12} /><span className={styles.branchName} title={project.branch || undefined}>{project.branch || t("Detached HEAD")}</span></span>
      <code className={styles.commit} title={project.head}>{project.head.slice(0, 12)}</code>
    </Group>
    <code className={styles.source}>{project.source}</code>
    <code>{project.origin || t("No portable Git remote")}</code>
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
  const search = useRef<HTMLInputElement>(null);
  const locationInput = useRef<HTMLInputElement>(null);
  const reviewHeading = useRef<HTMLElement>(null);
  const previousStep = useRef("list");
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState("remote");
  const [listing, setListing] = useState<WorkspaceList>();
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [review, setReview] = useState<Review>();
  const [target, setTarget] = useState<Target>();
  const [linked, setLinked] = useState(false);
  const blocked = disabled || busy;
  const step = target ? "destination" : review ? "review" : "list";
  useLayoutEffect(() => {
    if (step === previousStep.current) return;
    previousStep.current = step;
    if (step === "destination") locationInput.current?.focus();
    else if (step === "review") reviewHeading.current?.focus();
    else search.current?.focus();
  }, [step]);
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

  function clearSearch() {
    setQuery("");
    search.current?.focus();
  }

  const project = target?.item;
  const matches = (item: SyncProject) => [item.source, item.origin, item.branch, item.head, "device" in item && item.device]
    .filter(Boolean).join(" ").toLowerCase().includes(query.trim().toLowerCase());
  const remote = listing?.remote.filter(matches);
  const local = listing?.local.filter(matches);
  const title = review ? t("Review workspace changes") : target
    ? t(target.action === "link" ? "Confirm workspace link" : "Clone and link") : t("Git workspaces");
  return <DesktopModal opened centered size="lg" title={title} onClose={onClose}
    closeButtonProps={{ "aria-label": t("Close"), disabled: busy && Boolean(target || review) }} closeOnClickOutside={false} closeOnEscape={!query && !target && !review}
    onKeyDown={event => {
      if (event.nativeEvent.isComposing || event.key !== "Escape" || !(target || review || query)) return;
      event.stopPropagation();
      event.preventDefault();
      if (target || review) {
        if (!busy) back();
      } else clearSearch();
    }}>
    <Stack gap="sm" style={{ overflowWrap: "anywhere", fontSize: 13 }}>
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
        <TextInput ref={locationInput} size="xs" label={target.action === "link" ? t("Existing repository") : t("New checkout folder")}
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
        {!target.path.trim() && <Text size="xs" c="dimmed">{t(target.action === "link" ? "Choose an existing repository to continue." : "Choose a new destination folder to continue.")}</Text>}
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
        <code ref={reviewHeading} tabIndex={-1}>{review.root} · {review.preview.head.slice(0, 12)}</code>
        <Text size="sm">{t("Tracked changes include staged and unstaged edits. Select any additional files below. Review them for secrets before sharing.")}</Text>
        <Text size="xs" fw={600}>{t("Tracked files ({0})", review.preview.files.length)}</Text>
        {!review.preview.files.length && !review.include.length && <Text size="sm" c="dimmed">
          {t(review.preview.untracked.length ? "Select an untracked file to include it." : "No changes to share.")}
        </Text>}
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
        <SegmentedControl size="xs" value={scope} disabled={busy} onChange={value => { setScope(value); setQuery(""); setError(""); }} data={[
          { value: "remote", label: t("Other devices ({0})", listing?.remote.length ?? 0) },
          { value: "local", label: t("This device ({0})", listing?.local.length ?? 0) },
        ]} />
        <Group gap={6}>
          <TextInput ref={search} size="xs" leftSection={<IconSearch size={14} />}
            rightSection={query && <CloseButton size="sm" aria-label={t("Clear search")} onClick={clearSearch} />}
            style={{ flex: "1 1 158px" }} placeholder={t("Search repositories")} aria-label={t("Search repositories")}
            value={query} onChange={event => setQuery(event.currentTarget.value)} />
          <Button size="compact-xs" variant="subtle" disabled={blocked} onClick={() => void run(async () => {
            setListing(await desktop.listSyncWorkspaces());
          })}>{t("Refresh")}</Button>
          {scope === "remote" && <Button size="compact-xs" variant="default" disabled={blocked} onClick={() => void run(async () => {
            const path = await desktop.pick("project");
            if (path) setListing(await desktop.listSyncWorkspaces(path));
          })}>{t("Find repositories in a folder")}</Button>}
        </Group>
        {query && !(scope === "remote" ? remote : local)?.length && <Text size="sm" c="dimmed">{t("No matching repositories")}</Text>}
        {scope === "remote" ? <>
          {listing?.remote_error && <Text size="sm" c="red" role="alert">{errorText(listing.remote_error)}</Text>}
          {listing && !listing.remote_error && (!listing.remote.length || listing.legacy.length > 0) &&
            <Text size="sm" c="dimmed">{t("Missing a workspace? Update ThreadTote on the source device and sync its sessions again.")}</Text>}
          {remote?.map(item => <Stack key={item.token} gap={7} className={styles.project}>
            <span className={styles.device}><IconMonitor size={13} />{item.device}</span>
            <ProjectInfo project={item} />
            {item.matched && <span className={styles.match}>{t("Matched checkout: {0}", item.matched)}</span>}
            {item.local_head && item.local_head !== item.head &&
              <Text size="xs" c="orange">{t("The local commit differs. Linking preserves your checkout.")}</Text>}
            {Boolean(item.changes) && <Text size="xs">{t("Shared changes: {0}", formatSize(item.changes!))}</Text>}
            <Group gap="xs">
              <Button size="compact-xs" disabled={blocked} variant={item.matched ? "light" : "default"} onClick={() => choose(item, "link")}>
                {item.matched ? t("Use matched checkout") : t("Link existing repository")}</Button>
              {(item.origin || item.matched) && <Button size="compact-xs" disabled={blocked} variant={item.matched ? "subtle" : "light"} onClick={() => choose(item, "clone")}>{t("Clone into a new folder")}</Button>}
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
          {listing && !listing.local.length && <Text size="sm" c="dimmed">{t("No local Git workspaces were found for the synced sessions.")}</Text>}
          {local?.map(item => <Stack key={item.source} gap={7} className={styles.project}>
            <ProjectInfo project={item} />
            <Button size="compact-xs" variant="default" disabled={blocked || !listing?.enabled} onClick={() => preview(item.source, [])}>{t("Preview changes")}</Button>
          </Stack>)}
        </>}
      </>}
    </Stack>
  </DesktopModal>;
}
