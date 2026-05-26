import type { RepositoryProfile, ToolDefinition } from "@agent/contracts";

export type ToolPolicyDecision = {
  allowed: boolean;
  requiresApproval: boolean;
  reason: string;
};

export type CommandRiskClassification = {
  risk: "low" | "high";
  reason: string;
};

export function classifyCommandRisk(command: string): CommandRiskClassification {
  const normalized = command.toLowerCase();

  if (
    /\bgit\s+push\b/.test(normalized) ||
    /\bnpm\s+publish\b/.test(normalized) ||
    /\bpnpm\s+publish\b/.test(normalized) ||
    /\byarn\s+publish\b/.test(normalized) ||
    /\bbun\s+publish\b/.test(normalized) ||
    /\brm\s+-rf\b/.test(normalized) ||
    /\bdel\s+\/f\b/.test(normalized) ||
    /\brd\s+\/s\b/.test(normalized) ||
    /\bformat\s+[a-z]:/.test(normalized) ||
    /\bgit\s+reset\s+--hard\b/.test(normalized)
  ) {
    return {
      risk: "high",
      reason: "High-risk command detected by policy engine.",
    };
  }

  return {
    risk: "low",
    reason: "Command classified as low risk.",
  };
}

export function evaluateToolPolicy(
  profile: RepositoryProfile,
  tool: ToolDefinition,
): ToolPolicyDecision {
  switch (tool.sideEffect) {
    case "read":
      return {
        allowed: profile.toolPolicy.allowReadTools,
        requiresApproval: false,
        reason: profile.toolPolicy.allowReadTools
          ? "Read tools are enabled."
          : "Read tools are disabled by repository policy.",
      };
    case "local-write":
      return {
        allowed: profile.toolPolicy.allowLocalWriteTools,
        requiresApproval: false,
        reason: profile.toolPolicy.allowLocalWriteTools
          ? "Local write tools are enabled."
          : "Local write tools are disabled by repository policy.",
      };
    case "local-exec":
      return {
        allowed: profile.toolPolicy.allowCommandExec,
        requiresApproval: false,
        reason: profile.toolPolicy.allowCommandExec
          ? "Command execution is enabled."
          : "Command execution is disabled by repository policy.",
      };
    case "git-state":
      return {
        allowed: profile.toolPolicy.allowLocalWriteTools,
        requiresApproval: false,
        reason: "Git state changes follow local-write policy.",
      };
    case "external-write":
      return {
        allowed: true,
        requiresApproval: profile.toolPolicy.requireApprovalForGithubWrite || tool.requiresApproval,
        reason: "External writes are approval-gated by default.",
      };
    case "control-plane":
      return {
        allowed: true,
        requiresApproval: false,
        reason: "Control-plane tools are always handled by the platform.",
      };
    default:
      return {
        allowed: false,
        requiresApproval: true,
        reason: "Unknown tool class.",
      };
  }
}

export function requiresProtectedPathApproval(
  profile: RepositoryProfile,
  changedPaths: string[],
): boolean {
  return changedPaths.some((path) =>
    profile.protectedPaths.some((protectedPath) =>
      path.startsWith(protectedPath.replace("/**", "")),
    ),
  );
}
