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
  const requestId = useRef(0);
  const inFlightRef = useRef(false);

  phaseRef.current = state.phase;

  async function runCheck(mode: "startup" | "silent" | "manual") {
    if (phaseRef.current !== "ready" && phaseRef.current !== "checking") return;
    if (mode === "silent" && inFlightRef.current) return;
    const id = ++requestId.current;
    inFlightRef.current = true;
    lastCheckedAtRef.current = Date.now();
    if (mode === "manual") setState({ phase: "checking" });

    const result = await checkForUpdate();
    // The macOS menu can start a second check before the startup check finishes.
    // Only the latest request may change the offer or clear the in-flight flag.
    if (id !== requestId.current) return;
    inFlightRef.current = false;
    if (mode === "silent" && !result.status) return;
    if (result.status?.status === "available") {
      const version = result.status.version;
      setDismissedVersion(prev => mode === "manual" || prev !== version ? null : prev);
    }
    setState(current => current.phase === "checking" || current.phase === "ready"
      ? mode === "manual" ? result : { phase: "ready", status: result.status }
      : current);
  }

  const runSilentCheck = useEffectEvent((force: boolean) => {
    if (!force && Date.now() - lastCheckedAtRef.current < RESUME_CHECK_COOLDOWN_MS) return;
    return runCheck("silent");
  });
  const startupCheck = useEffectEvent(() => runCheck("startup"));

  useEffect(() => {
    void startupCheck();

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
      requestId.current += 1;
      window.clearInterval(interval);
      window.removeEventListener("online", handleOnline);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, []);

  function check() {
    return runCheck("manual");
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
    requestId.current += 1;
    inFlightRef.current = false;
    phaseRef.current = "updating";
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
