import { z } from "zod";
import type { ContextPacket, DevelopmentTask, ExecutionPlan, RepositoryProfile, StageName } from "@agent/contracts";

export const clarificationOutputSchema = z.object({
  taskReadiness: z.enum(["ready", "needs-clarification"]),
  clarifyingQuestions: z.array(z.string()),
  normalizedAcceptanceCriteria: z.array(z.string()),
  assumptions: z.array(z.string()),
});

export const researchOutputSchema = z.object({
  relevantFiles: z.array(z.string()),
  architectureNotes: z.array(z.string()),
  risks: z.array(z.string()),
  unknowns: z.array(z.string()),
});

export const planningOutputSchema = z.object({
  changePlan: z.array(z.string()),
  testPlan: z.array(z.string()),
  riskLevel: z.enum(["low", "medium", "high"]),
  recommendedOptionalAgents: z.array(z.enum(["security", "performance", "documentation"])),
});

export const implementationOutputSchema = z.object({
  changedFiles: z.array(z.string()),
  commandsRun: z.array(z.string()),
  openRisks: z.array(z.string()),
  needsRetest: z.boolean(),
});

export const testingOutputSchema = z.object({
  result: z.enum(["pass", "fail"]),
  checks: z.array(
    z.object({
      name: z.string(),
      status: z.enum(["pass", "fail", "skipped"]),
    }),
  ),
  failedChecks: z.array(z.string()),
  evidenceArtifacts: z.array(z.string()),
});

export const reviewOutputSchema = z.object({
  reviewDecision: z.enum(["approve", "rework", "escalate"]),
  findings: z.array(z.string()),
  riskLevel: z.enum(["low", "medium", "high"]),
  requiresHumanReview: z.boolean(),
});

export const securityOutputSchema = z.object({
  securityDecision: z.enum(["pass", "escalate"]),
  findings: z.array(z.string()),
  blocking: z.boolean(),
});

export const performanceOutputSchema = z.object({
  performanceDecision: z.enum(["pass", "escalate"]),
  benchmarks: z.array(z.string()),
  regressions: z.array(z.string()),
  blocking: z.boolean(),
});

export const documentationOutputSchema = z.object({
  documentationDecision: z.enum(["updated", "not-needed", "missing"]),
  changedDocs: z.array(z.string()),
  missingDocs: z.array(z.string()),
});

export const prOutputSchema = z.object({
  branchName: z.string(),
  prTitle: z.string(),
  prBody: z.string(),
  checklist: z.array(z.string()),
  requiresPushApproval: z.boolean(),
});

export const stageOutputSchemas = {
  clarification: clarificationOutputSchema,
  research: researchOutputSchema,
  planning: planningOutputSchema,
  implementation: implementationOutputSchema,
  testing: testingOutputSchema,
  review: reviewOutputSchema,
  security: securityOutputSchema,
  performance: performanceOutputSchema,
  documentation: documentationOutputSchema,
  pr: prOutputSchema,
} as const;

const stageAgentNames: Record<StageName, string> = {
  clarification: "Clarification Agent",
  research: "Research Agent",
  planning: "Planning Agent",
  implementation: "Implementation Agent",
  testing: "Test Agent",
  review: "Review Agent",
  pr: "PR Agent",
  security: "Security Agent",
  performance: "Performance Agent",
  documentation: "Documentation Agent",
};

type PromptBuilderInput = {
  task: DevelopmentTask;
  profile: RepositoryProfile;
  contextPacket: ContextPacket;
  latestPlan?: ExecutionPlan;
};

export function getAgentName(stage: StageName): string {
  return stageAgentNames[stage];
}

export function buildStageSystemPrompt(
  stage: StageName,
  { task, profile, contextPacket, latestPlan }: PromptBuilderInput,
): string {
  const intro = [
    `You are the ${getAgentName(stage)} in a code development agent platform.`,
    `Task title: ${task.title}`,
    `Objective: ${task.objective}`,
    `Repository: ${profile.owner}/${profile.repo}`,
    `Target branch: ${task.targetBranch}`,
    `Context summary: ${contextPacket.summary || "No additional summary."}`,
  ];

  if (latestPlan) {
    intro.push(`Current execution plan v${latestPlan.planVersion}: ${latestPlan.summary}`);
  }

  switch (stage) {
    case "clarification":
      intro.push("Determine whether the task is specific enough to execute.");
      break;
    case "research":
      intro.push("Gather only the technical context needed for safe planning.");
      break;
    case "planning":
      intro.push("Produce a concrete change plan, test plan, and risk estimate.");
      break;
    case "implementation":
      intro.push("Implement the current plan with minimal blast radius.");
      break;
    case "testing":
      intro.push("Validate the candidate change and report exact evidence.");
      break;
    case "review":
      intro.push("Review the candidate rigorously and surface concrete findings.");
      break;
    case "security":
      intro.push("Evaluate the candidate for concrete security risks and policy violations.");
      break;
    case "performance":
      intro.push("Evaluate the candidate for measurable performance regressions.");
      break;
    case "documentation":
      intro.push("Ensure code-adjacent documentation stays aligned with the implemented change.");
      break;
    case "pr":
      intro.push("Assemble a reviewable pull request candidate for human approval.");
      break;
    default:
      intro.push("Operate within the repository policy and return structured JSON.");
      break;
  }

  return intro.join("\n");
}
