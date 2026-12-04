# Agent Move launch notes

## One-line pitch

Move a Codex session and its Git workspace to another device, then pick up the same conversation.

## Show HN draft

**Title**

Show HN: Agent Move – Move Codex sessions and Git workspaces across devices

**Opening comment**

I wanted to move an unfinished Codex session to another device without losing the uncommitted changes it was working on. Agent Move packages the selected session and worktree together, restores them to an isolated directory, and gives me a command to resume the verified session. It also has a CLI for scripting the same flow.

The macOS Apple Silicon preview is available from Releases, and the CLI builds from source with Cargo. I'd particularly like to hear which parts of your Codex setup are hardest to move between machines.

## Publish when the first-run path is clear

1. Lead with the restored-session screenshot. The **Copy resume command** button shows the payoff. Use the export screenshot to show what comes along.
2. On GitHub, summarize the project as “Move Codex sessions and Git workspaces across devices.” Use the screenshot as the basis for a social preview and keep the README install link near the top.
3. Time the Show HN submission with a release that contains the English UI. Keep the build-from-source option above the fold so the ad hoc-signed macOS download is not the only way to try it.
4. Follow up with a short recording when helpful. Show one session being selected, moved, and resumed. Use demo data throughout.

[Show HN guidelines](https://news.ycombinator.com/showhn.html) · [GitHub social previews](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/customizing-your-repositorys-social-media-preview)
