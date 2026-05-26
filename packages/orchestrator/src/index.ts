import type { ExecutionPlan, RepositoryProfile, StageName } from "@agent/contracts";

const optionalStageOrder: StageName[] = [
  "security",
  "performance",
  "documentation",
];

export type OrchestrationAction =
  | {
      type: "continue";
      nextStage?: StageName;
    }
  | {
      type: "reroute";
      nextStage: StageName;
      reason: string;
    }
  | {
      type: "request-human";
      resumeStage: StageName;
      handoffType: string;
      reason: string;
      questions: string[];
    };

export function buildExecutionPipeline(
  profile: RepositoryProfile,
  latestPlan?: ExecutionPlan,
): StageName[] {
  const optionalStages = new Set<StageName>([
    ...profile.optionalAgents,
    ...(latestPlan?.recommendedOptionalAgents ?? []),
  ]);
  const coreWithoutPr = ["clarification", "research", "planning", "implementation", "testing", "review"] as const;
  const orderedOptionalStages = optionalStageOrder.filter((stage) =>
    optionalStages.has(stage),
  );

  return [...coreWithoutPr, ...orderedOptionalStages, "pr"];
}

export function decideOrchestrationAction(input: {
  stage: StageName;
  decision: Record<string, unknown>;
  pipeline: StageName[];
}): OrchestrationAction {
  const { stage, decision, pipeline } = input;

  switch (stage) {
    case "clarification": {
      const taskReadiness = String(decision.taskReadiness ?? "ready");
      const clarifyingQuestions = Array.isArray(decision.clarifyingQuestions)
        ? decision.clarifyingQuestions.map((question) => String(question))
        : [];

      if (taskReadiness === "needs-clarification") {
        return {
          type: "request-human",
          resumeStage: "clarification",
          handoffType: "clarification",
          reason: "Clarification stage reported missing requirements.",
          questions:
            clarifyingQuestions.length > 0
              ? clarifyingQuestions
              : ["Please clarify the missing task details before execution continues."],
        };
      }

      break;
    }
    case "testing": {
      const result = String(decision.result ?? "pass");
      const failedChecks = Array.isArray(decision.failedChecks)
        ? decision.failedChecks.map((check) => String(check))
        : [];

      if (result === "fail") {
        return {
          type: "reroute",
          nextStage: "implementation",
          reason:
            failedChecks.length > 0
              ? `Testing failed: ${failedChecks.join(" | ")}`
              : "Testing failed and requires implementation rework.",
        };
      }

      break;
    }
    case "review": {
      const reviewDecision = String(decision.reviewDecision ?? "approve");
      const findings = Array.isArray(decision.findings)
        ? decision.findings.map((finding) => String(finding))
        : [];
      const requiresHumanReview = Boolean(decision.requiresHumanReview);

      if (reviewDecision === "rework") {
        return {
          type: "reroute",
          nextStage: "implementation",
          reason:
            findings.length > 0
              ? `Review requested rework: ${findings.join(" | ")}`
              : "Review stage requested implementation rework.",
        };
      }

      if (reviewDecision === "escalate" || requiresHumanReview) {
        return {
          type: "request-human",
          resumeStage: "review",
          handoffType: "review",
          reason:
            findings.length > 0
              ? `Review escalated findings: ${findings.join(" | ")}`
              : "Review stage requested human review before continuing.",
          questions:
            findings.length > 0
              ? findings
              : ["Please review the candidate change and confirm whether the task should continue."],
        };
      }

      break;
    }
    case "security": {
      const securityDecision = String(decision.securityDecision ?? "pass");
      const findings = Array.isArray(decision.findings)
        ? decision.findings.map((finding) => String(finding))
        : [];

      if (Boolean(decision.blocking) || securityDecision === "escalate") {
        return {
          type: "request-human",
          resumeStage: "security",
          handoffType: "security-review",
          reason:
            findings.length > 0
              ? `Security findings require review: ${findings.join(" | ")}`
              : "Security stage escalated the candidate for human review.",
          questions:
            findings.length > 0
              ? findings
              : ["Please review the security findings and confirm whether the task should proceed."],
        };
      }

      break;
    }
    case "performance": {
      const performanceDecision = String(decision.performanceDecision ?? "pass");
      const regressions = Array.isArray(decision.regressions)
        ? decision.regressions.map((finding) => String(finding))
        : [];

      if (Boolean(decision.blocking) || performanceDecision === "escalate") {
        return {
          type: "request-human",
          resumeStage: "performance",
          handoffType: "performance-review",
          reason:
            regressions.length > 0
              ? `Performance regressions detected: ${regressions.join(" | ")}`
              : "Performance stage escalated the candidate for human review.",
          questions:
            regressions.length > 0
              ? regressions
              : ["Please review the performance findings and confirm whether the task should proceed."],
        };
      }

      break;
    }
    case "documentation": {
      const documentationDecision = String(
        decision.documentationDecision ?? "updated",
      );
      const missingDocs = Array.isArray(decision.missingDocs)
        ? decision.missingDocs.map((doc) => String(doc))
        : [];

      if (documentationDecision === "missing") {
        return {
          type: "request-human",
          resumeStage: "documentation",
          handoffType: "documentation-review",
          reason:
            missingDocs.length > 0
              ? `Documentation remains missing: ${missingDocs.join(" | ")}`
              : "Documentation stage reported missing docs work.",
          questions:
            missingDocs.length > 0
              ? missingDocs
              : ["Please confirm what documentation updates are required before the task proceeds."],
        };
      }

      break;
    }
    default:
      break;
  }

  return {
    type: "continue",
    nextStage: getNextStage(stage, pipeline),
  };
}

function getNextStage(stage: StageName, pipeline: StageName[]): StageName | undefined {
  const index = pipeline.indexOf(stage);
  return index >= 0 ? pipeline[index + 1] : undefined;
}
