import { useEffect, useEffectEvent, useRef, useState } from "react";
import { desktop } from "../tauri/native";
import type { UpdateDownloadProgress, UpdateStatus } from "../tauri/protocol";

export const UPDATE_POLL_INTERVAL_MS = 4 * 60 * 60 * 1000;
export const RESUME_CHECK_COOLDOWN_MS = 30 * 60 * 1000;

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
  const [dismissedVersion, setDismissedVersion] = useState<string | null>(null);
  const phaseRef = useRef<UpdateState["phase"]>("checking");
  const lastCheckedAtRef = useRef(0);
  const inFlightRef = useRef(false);

  phaseRef.current = state.phase;

  const runSilentCheck = useEffectEvent(async (force: boolean) => {
    if (inFlightRef.current) return;
    if (phaseRef.current === "updating" || phaseRef.current === "restarting" || phaseRef.current === "restart_required") {
      return;
    }
    const now = Date.now();
    if (!force && now - lastCheckedAtRef.current < RESUME_CHECK_COOLDOWN_MS) {
      return;
    }
    inFlightRef.current = true;
    lastCheckedAtRef.current = now;
    try {
      const result = await checkForUpdate();
      if (!result.status) return;
      if (result.status.status === "available") {
        const version = result.status.version;
        setDismissedVersion(prev => (prev && prev !== version ? null : prev));
      }
      setState(current => {
        if (current.phase === "updating" || current.phase === "restarting" || current.phase === "restart_required") {
          return current;
        }
        return { phase: "ready", status: result.status };
      });
    } finally {
      inFlightRef.current = false;
    }
  });

  useEffect(() => {
    let active = true;
    inFlightRef.current = true;
    lastCheckedAtRef.current = Date.now();
    void checkForUpdate().then(result => {
      inFlightRef.current = false;
      if (active) setState({ phase: "ready", status: result.status });
    });

    const interval = window.setInterval(() => {
      void runSilentCheck(true);
    }, UPDATE_POLL_INTERVAL_MS);

    function handleOnline() {
      void runSilentCheck(false);
    }

    function handleVisibility() {
      if (!document.hidden) {
        void runSilentCheck(false);
      }
    }

    window.addEventListener("online", handleOnline);
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      active = false;
      window.clearInterval(interval);
      window.removeEventListener("online", handleOnline);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, []);

  async function check() {
    inFlightRef.current = true;
    lastCheckedAtRef.current = Date.now();
    setState({ phase: "checking" });
    try {
      const result = await checkForUpdate();
      if (result.status?.status === "available") {
        setDismissedVersion(null);
      }
      setState(result);
    } finally {
      inFlightRef.current = false;
    }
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

  function dismiss(version: string) {
    setDismissedVersion(version);
  }

  return { state, dismissedVersion, check, install, restart, dismiss };
}
