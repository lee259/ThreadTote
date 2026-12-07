import claudeCodeLogo from "../assets/providers/claude-code.svg";
import codexLogo from "../assets/providers/codex.svg";
import type { Agent } from "../tauri/protocol";

export function agentName(agent: Agent) {
  return agent === "codex" ? "Codex" : "Claude Code";
}

export const agentLogos: Record<Agent, string> = {
  codex: codexLogo,
  "claude-code": claudeCodeLogo,
};
