import { useEffect, useState } from "react";
import { desktop } from "../tauri/native";
import type { UpdateDownloadProgress, UpdateStatus } from "../tauri/protocol";

type UpdateState =
  | { phase: "checking" }
  | { phase: "ready"; status?: UpdateStatus; error?: string }
  | { phase: "updating"; progress?: UpdateDownloadProgress }
  | { phase: "restarting" }
  | { phase: "restart_required"; error: string };

async function checkForUpdate(): Promise<Extract<UpdateState, { phase: "ready" }>> {
  try {
    return { phase: "ready", status: await desktop.checkUpdate() };
  } catch (error) {
    return { phase: "ready", error: String(error) };
  }
}

export function useDesktopUpdate() {
  const [state, setState] = useState<UpdateState>({ phase: "checking" });

  useEffect(() => {
    let active = true;
    void checkForUpdate().then(result => {
      if (active) setState({ phase: "ready", status: result.status });
    });
    return () => {
      active = false;
    };
  }, []);

  async function check() {
    setState({ phase: "checking" });
    setState(await checkForUpdate());
  }

  async function restart() {
    setState({ phase: "restarting" });
    try {
      await desktop.restartAfterUpdate();
    } catch (error) {
      setState({ phase: "restart_required", error: String(error) });
    }
  }

  async function install(version: string) {
    let acceptingProgress = true;
    setState({ phase: "updating" });
    try {
      await desktop.installUpdate(version, progress => {
        if (!acceptingProgress) return;
        setState(current => current.phase === "updating" ? { ...current, progress } : current);
      });
    } catch (error) {
      setState({ phase: "ready", status: { status: "available", version }, error: String(error) });
      return;
    } finally {
      acceptingProgress = false;
    }
    await restart();
  }

  return { state, check, install, restart };
}
