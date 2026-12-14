import { BatchRestore, type BatchReview } from "./BatchRestore";
import { parentPaths, usePins, workspaceTree } from "../shared/workspaceTree";
import { ActionIcon, Button, Checkbox, CloseButton, Group, Stack, Text, TextInput } from "@mantine/core";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useLanguage } from "../i18n/i18n";
import { IconPin, IconGitBranch, IconMonitor, IconSearch, IconFolder, IconMessage, IconSettings, IconChevronDown, IconChevronRight } from "../shared/icons";
import { pill } from "../shared/appearance.css";
import * as styles from "./SyncProjects.css";
import { ScanStatus } from "../shared/ScanStatus";
import { CopyAction } from "../shared/CopyAction";
import { DesktopModal } from "../shared/DesktopModal";
import { formatSize, pathName } from "../shared/format";
import { desktop } from "../tauri/native";
import type { WorkspaceBrowser } from "./workspaceBrowser";
import type { AgentScopeSummary } from "../export/ExportView.types";
import { CATEGORIES } from "../export/selection";
import { checkoutKey, groupProjects, type ProjectGroup } from "./projectGroups";
import type { PendingView } from "./SyncActivity";
import type { Agent, AutoSyncStatusItem, IncomingStatus, PeerProject, SyncProject, WorkspacePreview } from "../tauri/protocol";

function ProjectInfo({ project }: { project: SyncProject }) {
  const { t } = useLanguage();
  return <Stack gap={2}>
    <Group gap={8}>
      <Text size="sm" fw={600}>{pathName(project.source)} · {project.sessions === 1 ? t("1 session") : t("{0} sessions", project.sessions)}</Text>
      <span className={`${pill({ tone: "neutral" })} ${styles.branch}`}><IconGitBranch size={12} /><span className={styles.branchName} title={project.branch || undefined}>{project.branch || t("Detached HEAD")}</span></span>
      <code className={styles.commit} title={project.head}>{project.head.slice(0, 12)}</code>
    </Group>
    <code className={styles.source}>{project.source}</code>
    <code>{project.origin || t("No portable Git remote")}</code>
  </Stack>;
}

type Review = { root: string; include: string[]; preview: WorkspacePreview };
type Target = { item: PeerProject; action: "link" | "clone"; path: string; changes: boolean; useLocal: boolean };

export function SyncProjects({ browser, revision, onChanged, onPull, disabled, scopes, agents, items, incoming,
  onOpen, onBrowse, onConfigure, enabled, ready, stale, sharedOrigins }: {
  sharedOrigins?: Record<string, boolean>;
  scopes: AgentScopeSummary[];
  agents: Agent[];
  items: AutoSyncStatusItem[];
  incoming?: IncomingStatus;
  onOpen: (view: PendingView) => void;
  onBrowse: (group: ProjectGroup) => void;
  onConfigure: () => void;
  enabled: boolean;
  ready: boolean;
  stale: boolean;
  browser: WorkspaceBrowser;
  revision: number;
  onChanged: (change: "link" | "share") => void;
  onPull: () => void;
  disabled: boolean;
}) {
  const { t, errorText } = useLanguage();
  const search = useRef<HTMLInputElement>(null);
  const previousStep = useRef("list");
  const opener = useRef<HTMLButtonElement | null>(null);
  const rememberAction = () => {
    if (document.activeElement instanceof HTMLButtonElement) opener.current = document.activeElement;
  };
  const activeRow = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState(browser.query);
  const [expanded, setExpanded] = useState(browser.expanded);
  const [missingOnly, setMissingOnly] = useState(browser.missingOnly);
  const { pins, toggle, pinVersion } = usePins();
  const [trees, setTrees] = useState(browser.openTrees);
  const [temporary, setTemporary] = useState(browser.showTemporary);
  const [limit, setLimit] = useState(browser.limit);
  const [checked, setChecked] = useState<{ root: string; revision: number; count: number }>();
  const [listing, setListing] = useState(browser.listing);
  const [operation, setOperation] = useState<string | null>(null);
  const busy = operation !== null;
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [batch, setBatch] = useState<BatchReview>();
  const [review, setReview] = useState<Review>();
  const [target, setTarget] = useState<Target>();
  const [linked, setLinked] = useState(browser.linked);
  const [discoveryError, setDiscoveryError] = useState("");
  const [loading, setLoading] = useState(false);
  useLayoutEffect(() => {
    browser.query = query;
    browser.expanded = expanded;
    browser.missingOnly = missingOnly;
    browser.limit = limit;
    browser.openTrees = trees;
    browser.showTemporary = temporary;
  }, [browser, query, expanded, missingOnly, limit, trees, temporary]);
  const blocked = disabled || busy || !!batch;
  const step = target ? "destination" : review ? "review" : "list";
  useLayoutEffect(() => {
    if (step === previousStep.current) return;
    previousStep.current = step;
    if (step === "list") {
      const button = opener.current;
      (button?.isConnected && !button.disabled ? button : search.current)?.focus({ preventScroll: true });
      opener.current = null;
    }
  }, [step]);
  const message = (err: unknown) => errorText(err instanceof Error ? err.message : String(err));

  useEffect(() => { setLinked(browser.linked); }, [browser, revision]);

  async function run(label: string, action: () => Promise<void>) {
    if (blocked) return;
    setOperation(label);
    setError("");
    setNotice("");
    try { await action(); }
    catch (err) { setError(message(err)); }
    finally { setOperation(null); }
  }

  function preview(root: string, include: string[]) {
    if (!review) rememberAction();
    void run("Checking workspace changes…", async () => {
      const preview = await desktop.previewWorkspaceChanges(root, include);
      setReview({ root, include, preview });
      setChecked({ root, revision, count: preview.files.length + preview.untracked.length });
    });
  }

  function choose(item: PeerProject, action: Target["action"]) {
    setError("");
    setNotice("");
    rememberAction();
    setTarget({ item, action, path: action === "link" ? item.matched ?? "" : "", changes: false, useLocal: !item.origin });
  }

  function back() {
    setReview(undefined);
    setTarget(undefined);
    setError("");
  }

  function clearSearch() {
    browser.forgetAnchor();
    setQuery("");
    search.current?.focus();
  }

  const project = target?.item;
  const groups = useMemo(() => groupProjects(scopes, agents, items, incoming), [scopes, agents, items, incoming]);
  const published = useMemo(() => sharedOrigins && new Map(Object.entries(sharedOrigins)
    .map(([source, available]) => [checkoutKey(source), available])), [sharedOrigins]);
  const matches = useMemo(() => new Map(listing?.remote.filter(p => p.matched).map(p => [p.token, p])), [listing]);
  const pending = groups.projects.filter(group => group.peers.some(item => !item.matched));
  const selected = groups.projects.find(group => group.id === expanded);
  useLayoutEffect(() => {
    const row = activeRow.current;
    if (!row) return;
    const pane = row.closest("section");
    if (pane && row.getBoundingClientRect().bottom > pane.getBoundingClientRect().bottom) {
      row.scrollIntoView?.({ block: row.offsetHeight > pane.clientHeight ? "start" : "nearest" });
    }
  }, [expanded]);
  const needsLocal = Boolean(selected?.local);
  useEffect(() => {
    if (!needsLocal) { setLoading(false); return; }
    let active = true;
    if (!browser.fresh(revision)) {
      setDiscoveryError("");
      setLoading(true);
    }
    void browser.read(revision).then(items => {
      if (active) setListing(items);
    }).catch(err => {
      if (active) setDiscoveryError(message(err));
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [browser, revision, needsLocal]);

  const term = query.trim().toLowerCase();
  const visible = (missingOnly && pending.length ? pending : groups.projects).filter(group =>
    !term || [group.root, ...group.peers.flatMap(item => [item.device, item.source, item.origin, item.branch])]
      .some(value => value?.toLowerCase().includes(term)));
  const restorePeers = visible.flatMap(group => group.peers.filter(peer => !peer.matched));
  const parents = useMemo(() => parentPaths(scopes), [scopes]);
  const rootOf = (row: ProjectGroup) => row.local ? checkoutKey(row.root!) : row.id;
  const hierarchy = workspaceTree(visible, rootOf, parents, pins,
    row => row.keys.size > 0 || row.peers.some(peer => !peer.matched), row => row.activity);
  const searching = Boolean(term || missingOnly);
  const sorted = searching ? visible : hierarchy.main;
  const ranks = new Map(browser.order.map((id, rank) => [id, rank]));
  const ordered = !searching && ranks.size ? [...sorted].sort((a, b) =>
    (ranks.get(a.id) ?? Infinity) - (ranks.get(b.id) ?? Infinity)) : sorted;
  useLayoutEffect(() => {
    if (!searching && ready && !browser.order.length) browser.order = sorted.map(row => row.id);
    browser.restoreAnchor();
  }, [browser, groups, searching, ready, listing, expanded, pinVersion, limit]);
  function reorder() {
    browser.order = [];
    browser.forgetAnchor();
  }

  const shown = ordered.filter((row, i) => i < limit || row.id === expanded ||
    hierarchy.children.get(rootOf(row))?.some(child => child.id === expanded));
  const title = review ? t("Review workspace changes") : target
    ? t(target.action === "link" ? "Confirm workspace link" : "Clone and link") : t("Project details");
  const feedback = <>
    {operation && <ScanStatus key={operation} label={t(operation)} immediate />}
    {error && <Text size="sm" c="red" role="alert">{error}</Text>}
    {notice && <Text size="sm" role="status">{notice}</Text>}
  </>;

  function renderGroup(group: ProjectGroup, nested = false) {
    const projectName = group.root ? pathName(group.root) : t(group.id === "global" ? "Global environment" : "Other sessions and files");
    const open = expanded === group.id;
    const Icon = group.root ? IconFolder : group.id === "global" ? IconSettings : IconMessage;
    const Chevron = open ? IconChevronDown : IconChevronRight;
    const missing = group.peers.find(peer => !peer.matched);
    const root = group.root && checkoutKey(group.root);
    const here = group.local ? listing?.local.find(item => checkoutKey(item.source) === root) : undefined;
    const shared = root ? published?.get(root) : undefined;
    const association: ["warning" | "success" | "neutral", string] | null = !root ? null
      : missing ? ["warning", t(missing.origin ? "No local checkout found" : "Needs review")]
      : group.peers.length ? ["success", t("Repository matched")]
      : enabled && shared ? ["neutral", t("Origin shared")]
      : enabled && shared === false ? ["warning", t("Needs review")]
      : ["neutral", t("Local project")];
    const reason = missing ? matches.has(missing.token) ? t("Confirm match") : missing.origin ? t("No local checkout found") : t("Manual link needed")
      : group.peers.length ? t("Repository matched") : !enabled ? t("Sharing off") : shared ? t("Origin shared")
      : shared === false ? t("No shared origin") : t("Local project");
    const changes = group.incoming + group.outgoing;
    const skillFiles = group.id === "global" ? items.filter(item => item.category === "skills" && item.status !== "pending_removal").length : 0;
    const summary = [...group.categories].map(([key, count]) => {
      if (key === "skills" && skillFiles > count) return t("{0} skills ({1} files)", count, skillFiles);
      const label = CATEGORIES.find(([category]) => key === category)?.[1];
      return `${t(label ?? key)} ${count}`;
    }).join(" · ");
    const peerSessions = group.peers.reduce((count, peer) => count + peer.sessions, 0);
    const pinned = !!root && group.local && pins.has(root);
    return <div key={group.id} data-workspace-id={group.id} data-child={nested || undefined} ref={open ? activeRow : undefined} className={styles.group}>
      <div className={styles.row} data-open={open || undefined}>
      <button type="button" data-project={group.root ? projectName : undefined} className={styles.toggle} aria-expanded={open}
        onClick={() => { browser.forgetAnchor(); setExpanded(open ? undefined : group.id); setDiscoveryError(""); }}>
        <Chevron size={14} />{nested ? <IconGitBranch size={17} /> : <Icon size={17} />}
        <span className={styles.name}>
          <strong>{projectName}</strong>
          <span title={group.root}>{root ? (group.local ? root : group.peers.length ? group.peers[0]?.device + " · " + root : root)
            : group.id === "global" ? t("Skills, instructions and shared settings") : t("No project association required")}</span>
        </span>
        {association && <span title={reason} className={pill({ tone: association[0], fixed: true })}>{association[1]}</span>}
        {(changes > 0 || group.removals > 0) && <span className={styles.count}>{[
          changes ? t(changes === 1 ? "1 change" : "{0} changes", changes) : "",
          group.removals ? t("Removals {0}", group.removals) : "",
        ].filter(Boolean).join(" · ")}</span>}
      </button>
      {root && group.local && <ActionIcon variant="subtle" color={pinned ? "blue" : "gray"}
        aria-label={t(pinned ? "Unpin {0}" : "Pin {0}", projectName)} aria-pressed={pinned}
        title={t(pinned ? "Unpin project" : "Pin project")} onClick={() => {
          try {
            reorder();
            if (nested && !pinned) {
              const parent = parents.get(root);
              if (parent) setTrees(new Set(trees).add(parent));
            }
            toggle(root);
          } catch { setError(t("Could not save pinned projects.")); }
        }}><IconPin size={14} /></ActionIcon>}
      </div>
      {open && <Stack gap={12} className={styles.detail}>
        <div className={styles.detailToolbar}>
          <span className={styles.summaryBadge}>{summary || (peerSessions ? t("{0} linked sessions", peerSessions) : changes ? t("{0} files", changes) : t("No pending changes"))}</span>
          <Group gap={8}>
            {group.keys.size > 0 && <Button variant="default" onClick={() => onOpen({
              agent: "all", direction: "all", group: { title: projectName, keys: group.keys },
            })}>{t("View pending files")}</Button>}
            {(!group.root || group.local) && <Button variant="subtle" onClick={() => onBrowse(group)}>{t("Browse local files")}</Button>}
          </Group>
        </div>
        {group.root && <div className={styles.pathBox}>
          <div className={styles.pathBoxMain}>
            <span className={styles.pathLabel}>{reason}</span>
            <code className={styles.source}>{group.root}</code>
          </div>
          <CopyAction compact value={group.root} label={t("Copy path")} />
        </div>}
        {group.local && <div className={styles.notesBox}>
          <Text size="xs" c="dimmed">{!enabled ? t("Repository sharing is off. Sessions still sync.")
            : here && !here.origin ? t("No usable origin. Set an HTTP, HTTPS or SSH origin and sync again, or link a checkout at the same commit.")
            : here?.origin && shared !== true ? t("Sync now to share this repository address and revision. Code changes need separate approval.")
            : t("Sync shares project details. Code changes need separate approval.")}</Text>
          {loading && !here && <ScanStatus label={t("Finding Git workspaces…")} />}
          {discoveryError && <Text size="xs" c="red" role="alert">{discoveryError}</Text>}
          {listing && !here && !loading && !discoveryError && <Text size="xs" c="dimmed">{t("No local repository details are available. Refresh after opening a session in this project.")}</Text>}
          {here && <Group gap={8} mt={4}>
            <span className={styles.device}>{t("This device")}</span>
            <IconGitBranch size={14} /><code>{here.branch || t("Detached HEAD")} · {here.head.slice(0, 12)}</code>
            {here.origin && !group.peers.some(peer => peer.origin === here.origin) && <code className={styles.source}>{here.origin}</code>}
            {checked?.root === here.source && checked.revision === revision &&
              <Text size="xs" c="dimmed">{checked.count ? t("{0} files changed at last check", checked.count) : t("No changes to share.")}</Text>}
            <Button variant="default" disabled={blocked || !enabled} onClick={() => preview(here.source, [])}>{t("Preview code changes")}</Button>
          </Group>}
          {!enabled && <Button variant="subtle" onClick={onConfigure}>{t("Sync settings")}</Button>}
        </div>}
        {group.local && !incoming && <Text size="xs" c="dimmed">{t("Other devices have not been checked yet.")}</Text>}
        {group.local && incoming?.devices.filter(device => !group.peers.some(peer => peer.device === device)).map(device =>
          <span className={styles.peerRow} key={device}><IconMonitor size={13} />{t("{0} · No confirmed checkout information", device)}</span>)}
        {group.peers.map(peer => {
          const item = matches.get(peer.token) ?? peer;
          return <Stack key={item.token} gap={7} className={styles.project}>
            <Group gap={8}>
              <span className={styles.device}><IconMonitor size={13} />{item.device}</span>
              <IconGitBranch size={14} /><code>{item.branch || t("Detached HEAD")} · {item.head.slice(0, 12)}</code>
              <code className={styles.source}>{item.origin || t("No portable Git remote")}</code>
            </Group>
            {item.matched && <span className={styles.match}>{t("Matched checkout: {0}", item.matched)}</span>}
            {item.local_head && item.local_head === item.head && <Text size="xs" c="dimmed">{t("Same commit as this device")}</Text>}
            {item.local_head && item.local_head !== item.head &&
              <Text size="xs" c="orange">{t("The local commit differs. Linking preserves your checkout.")}</Text>}
            {!item.matched && <Text size="xs">{t(item.origin ? "Sessions sync without code. Link a folder or clone from the original repository to continue coding."
              : "No shared origin. Link a checkout at the same commit or sync again from the source device after setting its origin.")}</Text>}
            {Boolean(item.changes) && <Text size="xs">{t("Shared changes: {0}", formatSize(item.changes!))}</Text>}
            <Group gap={8}>
              <Button disabled={blocked || stale} variant="default" onClick={() => choose(item, "link")}>
                {item.matched ? t("Use matched checkout") : t("Link existing repository")}</Button>
              {(item.origin || item.matched) && <Button disabled={blocked || stale} variant="light" onClick={() => choose(item, "clone")}>{t("Clone into a new folder")}</Button>}
            </Group>
          </Stack>;
        })}
      </Stack>}
    </div>;
  }

  function family(group: ProjectGroup) {
    const root = rootOf(group);
    const children = hierarchy.children.get(root) ?? [];
    const pendingChildren = children.filter(child => child.keys.size > 0).length;
    const show = trees.has(root) || children.some(child => expanded === child.id);
    return <div key={group.id}>
      {renderGroup(group)}
      {children.length > 0 && <>
        <Button variant="subtle" color={pendingChildren ? "blue" : "gray"} aria-expanded={show} className={styles.treeLabel}
            onClick={() => {
              browser.forgetAnchor();
              if (children.some(child => expanded === child.id)) setExpanded(undefined);
              const next = new Set(trees);
              if (show) next.delete(root); else next.add(root);
              setTrees(next);
            }}>{t("Worktrees ({0})", children.length)}
            {pendingChildren > 0 && ` · ${t("{0} with changes", pendingChildren)}`}
            {show ? <IconChevronDown size={14} /> : <IconChevronRight size={14} />}</Button>
        {show && children.map(child => renderGroup(child, true))}
      </>}
    </div>;
  }

  return <>
    <Stack gap={8} className={styles.body} onKeyDown={event => {
      if (event.key === "Escape" && !event.nativeEvent.isComposing && query) {
        event.stopPropagation();
        event.preventDefault();
        clearSearch();
      }
    }}>
      {step === "list" && feedback}
      {linked && <Group gap={8}><Button disabled={blocked} onClick={onPull}>{t("Pull files and refresh session links")}</Button></Group>}
      {groups.projects.length > 0 && <Group justify="space-between" gap={8}>
        <Group gap={8}>
          <strong>{t("Projects ({0})", visible.length)}</strong>
          {restorePeers.some(peer => peer.origin) && <Button variant="light" disabled={blocked || stale || loading} onClick={() => void run("Choosing a folder…", async () => {
            const folder = await desktop.pick("projectsFolder");
            if (!folder) return;
            const peers = restorePeers;
            setOperation("Finding repositories…");
            const plan = await desktop.planProjects(folder, peers.map(peer => peer.token));
            setBatch({ plan, peers });
          })}>{term ? t("Restore matches ({0})", restorePeers.length) : t("Restore projects")}</Button>}
          {pending.length > 0 && <Button variant={missingOnly ? "light" : "subtle"} color="orange"
            aria-pressed={missingOnly} onClick={() => { setMissingOnly(!missingOnly); setLimit(8); }}>
            {t(missingOnly ? "All projects" : "Unlinked projects ({0})", pending.length)}
          </Button>}
        </Group>
        <TextInput data-list-search ref={search} size="xs" leftSection={<IconSearch size={14} />} rightSectionPointerEvents="auto"
          rightSection={query && <CloseButton size="sm" aria-label={t("Clear search")} onClick={clearSearch} />}
          placeholder={t("Search projects")} aria-label={t("Search projects")}
          value={query} onChange={event => { browser.forgetAnchor(); setQuery(event.currentTarget.value); setLimit(8); }} />
      </Group>}
      {missingOnly && pending.length > 0 && <Group gap={8} className={styles.prompt}>
        <Text size="sm">{t("Link or clone only the repositories you need. Your sessions still sync.")}</Text>
        <Button variant="subtle" disabled={blocked || loading || stale} onClick={() => void run("Choosing a folder…", async () => {
          const path = await desktop.pick("project");
          if (!path) return;
          setOperation("Finding repositories…");
          const result = await browser.read(revision, true, path);
          setListing(result);
          if (result.remote_error) setError(errorText(result.remote_error));
        })}>{t("Find repositories in a folder")}</Button>
      </Group>}
      <div>
        {shown.map(row => searching ? renderGroup(row) : family(row))}
        {ordered.length > shown.length && <div><Button variant="subtle" onClick={() => setLimit(value => value + 20)}>{t("Show more projects")}</Button></div>}
        {!searching && hierarchy.temporary.length > 0 && <>
          <Button variant="subtle" color="gray" aria-expanded={temporary} onClick={() => {
            browser.forgetAnchor(); setTemporary(!temporary);
          }}>{t("Temporary workspaces ({0})", hierarchy.temporary.length)} {temporary ? <IconChevronDown size={14} /> : <IconChevronRight size={14} />}</Button>
          {temporary && hierarchy.temporary.map(row => renderGroup(row, true))}
        </>}
        {!visible.length && term && <Text size="sm" c="dimmed">{t("No matching repositories")}</Text>}

        {!term && !(pending.length && missingOnly) && <>
          {(groups.other.categories.size > 0 || groups.other.keys.size > 0) && renderGroup(groups.other)}
          {renderGroup(groups.global)}
        </>}
      </div>
    </Stack>
    {batch && <BatchRestore review={batch} disabled={disabled || stale} onClose={(count, pull) => {
      setBatch(undefined);
      if (!count) return;
      if (pull) { onPull(); return; }
      browser.linked = true;
      setLinked(true);
      setNotice(t("{0} projects linked. Pull to update session paths.", count));
      onChanged("link");
    }} />}
    <DesktopModal opened={step !== "list"} size="lg" title={title} onClose={back}
      closeButtonProps={{ "aria-label": t("Close"), disabled: busy }} closeOnClickOutside={false} closeOnEscape={!busy}>
      <Stack gap="sm" className={styles.body}>
        {feedback}
        {target && project ? <>
          <ProjectInfo project={project} />
          <Text size="sm">{target.action === "link"
            ? t("Link the existing checkout without changing its branch or files.")
            : t("Verify the source before cloning. Only a new directory will be created at the recorded commit.")}</Text>
          {target.action === "clone" && project.matched && project.origin &&
            <Checkbox checked={target.useLocal} disabled={blocked}
              label={t("Copy the matched repository instead of downloading it again")}
              onChange={event => setTarget({ ...target, useLocal: event.currentTarget.checked })} />}
          {target.action === "clone" && !target.useLocal && project.origin?.startsWith("http://") &&
            <Text size="sm" c="orange">{t("HTTP is unencrypted. Verify the repository address and use a trusted network.")}</Text>}
          {target.useLocal && target.action === "clone" && <code>{project.matched}</code>}
          <Group align="end" gap={8}>
            <TextInput style={{ flex: "1 1 200px" }} data-autofocus size="xs" label={target.action === "link" ? t("Existing repository") : t("New checkout folder")}
              disabled={blocked} value={target.path} onChange={event => setTarget({ ...target, path: event.currentTarget.value })} />
            <Button variant="default" disabled={blocked} onClick={() => void run("Choosing a folder…", async () => {
              const folder = await desktop.pick("project");
              if (!folder) return;
              const base = pathName(project.source).replace(/[^a-zA-Z0-9._-]/g, "-").replace(/^\.+/, "") || "project";
              const separator = folder.includes("\\") ? "\\" : "/";
              setTarget({ ...target, path: target.action === "link" ? folder : [folder, base].join(separator) });
            })}>{target.action === "link" ? t("Choose repository") : t("Choose parent folder")}</Button>
          </Group>
          {target.action === "clone" && Boolean(project.changes) &&
            <Checkbox checked={target.changes} disabled={blocked} label={t("Restore shared changes in this new checkout ({0})", formatSize(project.changes!))}
              onChange={event => setTarget({ ...target, changes: event.currentTarget.checked })} />}
          {!target.path.trim() && <Text size="xs" c="dimmed">{t(target.action === "link" ? "Choose an existing repository to continue." : "Choose a new destination folder to continue.")}</Text>}
          <Group justify="flex-end" gap={8}>
            <Button variant="default" disabled={busy} onClick={back}>{t("Back")}</Button>
            <Button disabled={blocked || !target.path.trim()} onClick={() => void run(target.action === "link" ? "Linking workspace…" : "Cloning repository…", async () => {
              const result = await desktop.restoreSyncWorkspace({ action: target.action, device: project.device, token: project.token,
                path: target.path.trim(), changes: target.changes, from: target.useLocal ? project.matched ?? undefined : undefined });
              back();
              browser.linked = true;
              setLinked(true);
              onChanged("link");
              setNotice(t("Workspace linked at {0}. Pull to update session paths.", result.path));
            })}>{target.action === "link" ? t("Confirm link") : t("Clone and link")}</Button>
          </Group>
        </> : review ? <>
          <code data-autofocus tabIndex={-1}>{review.root} · {review.preview.head.slice(0, 12)}</code>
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
          <Group justify="flex-end" gap={8}>
            <Button variant="default" disabled={busy} onClick={back}>{t("Back")}</Button>
            <Button disabled={blocked || !review.preview.files.length && !review.include.length} onClick={() => void run("Sharing selected changes…", async () => {
              await desktop.shareWorkspaceChanges(review.root, review.include, review.preview.plan);
              back();
              onChanged("share");
              setNotice(t("Changes shared once. Later edits require a new preview."));
            })}>{t("Share selected changes")}</Button>
          </Group>
        </> : null}
      </Stack>
    </DesktopModal>
  </>;
}
