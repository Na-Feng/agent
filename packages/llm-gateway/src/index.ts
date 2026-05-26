import { z } from "zod";
import type { GatewayRequest, GatewayResponse } from "@agent/contracts";
import { AnthropicAdapter } from "./adapters/anthropic-adapter.js";
import { OpenAiAdapter } from "./adapters/openai-adapter.js";
export { safeJsonStringify } from "./validation/structured-output.js";

export interface LlmGateway {
  generate(request: GatewayRequest): Promise<GatewayResponse>;
}

const mockHandoffRequestedTaskIds = new Set<string>();
const mockTestingFailedTaskIds = new Set<string>();
const mockHighRiskCommandRequestedTaskIds = new Set<string>();

class MockGateway implements LlmGateway {
  async generate(request: GatewayRequest): Promise<GatewayResponse> {
    const stage = request.metadata?.stageName ?? "planning";
    const hasToolObservation = request.messages.some((message) => message.role === "tool");
    const toolCalls = !hasToolObservation ? buildMockToolCalls(request) : undefined;
    const defaultText = buildMockResponse(request, stage, hasToolObservation);

    if (toolCalls?.length) {
      return {
        provider: request.provider,
        model: request.model,
        toolCalls,
        stopReason: "tool_call",
        usage: {
          inputTokens: 0,
          outputTokens: 0,
        },
      };
    }

    return {
      provider: request.provider,
      model: request.model,
      text:
        request.responseMode.type === "json"
          ? JSON.stringify(defaultText)
          : `Mock response for ${stage}`,
      stopReason: "completed",
      usage: {
        inputTokens: 0,
        outputTokens: 0,
      },
    };
  }
}

function buildMockToolCalls(request: GatewayRequest) {
  const stage = request.metadata?.stageName ?? "planning";
  const toolNames = new Set(request.tools?.map((tool) => tool.name) ?? []);
  const taskId = request.metadata?.taskId ?? "";
  const fullPrompt = request.messages.map((message) => message.content).join("\n");

  switch (stage) {
    case "clarification":
      if (
        toolNames.has("control.requestHumanHandoff") &&
        fullPrompt.includes("HANDOFF_TEST") &&
        !fullPrompt.includes("REVIEW_HANDOFF_TEST") &&
        !mockHandoffRequestedTaskIds.has(taskId)
      ) {
        mockHandoffRequestedTaskIds.add(taskId);
        return [
          {
            id: "mock-tool-handoff",
            name: "control.requestHumanHandoff",
            argumentsJson: JSON.stringify({
              handoffType: "clarification",
              reason: "Mock gateway requires human confirmation before continuing.",
              questions: ["Please confirm the task should continue after this handoff test."],
            }),
          },
        ];
      }
      return [];
    case "review":
      if (
        toolNames.has("control.requestHumanHandoff") &&
        fullPrompt.includes("REVIEW_HANDOFF_TEST") &&
        !mockHandoffRequestedTaskIds.has(taskId)
      ) {
        mockHandoffRequestedTaskIds.add(taskId);
        return [
          {
            id: "mock-tool-review-handoff",
            name: "control.requestHumanHandoff",
            argumentsJson: JSON.stringify({
              handoffType: "review",
              reason: "Mock gateway requires human sign-off during review.",
              questions: ["Please confirm the change should proceed after review."],
            }),
          },
        ];
      }
      return toolNames.has("git.diff")
        ? [
            {
              id: "mock-tool-diff",
              name: "git.diff",
              argumentsJson: JSON.stringify({ baseRef: "HEAD" }),
            },
          ]
        : [];
    case "research":
      return toolNames.has("workspace.list")
        ? [
            {
              id: "mock-tool-list",
              name: "workspace.list",
              argumentsJson: JSON.stringify({ path: "." }),
            },
          ]
        : [];
    case "implementation": {
      if (
        toolNames.has("command.exec") &&
        fullPrompt.includes("COMMAND_RISK_TEST") &&
        !mockHighRiskCommandRequestedTaskIds.has(taskId)
      ) {
        mockHighRiskCommandRequestedTaskIds.add(taskId);
        return [
          {
            id: "mock-tool-command-risk",
            name: "command.exec",
            argumentsJson: JSON.stringify({
              command: "git push --dry-run origin main",
            }),
          },
        ];
      }

      const calls = [];
      if (toolNames.has("git.checkoutBranch")) {
        calls.push({
          id: "mock-tool-branch",
          name: "git.checkoutBranch",
          argumentsJson: JSON.stringify({
            branchName: "agent/mock-implementation",
            fromRef: "HEAD",
          }),
        });
      }
      if (toolNames.has("workspace.writeFile")) {
        calls.push({
          id: "mock-tool-write",
          name: "workspace.writeFile",
          argumentsJson: JSON.stringify({
            path: fullPrompt.includes("PROTECTED_PATH_TEST")
              ? ".github/workflows/agent-check.yml"
              : "AGENT_CHANGESET.md",
            content: "# Agent Changeset\n\nGenerated by the mock gateway.\n",
          }),
        });
      }
      return calls;
    }
    case "testing":
      return toolNames.has("command.exec")
        ? [
            {
              id: "mock-tool-test",
              name: "command.exec",
              argumentsJson: JSON.stringify({
                command: 'node -e "console.log(\\"mock-check\\")"',
              }),
            },
          ]
        : [];
    default:
      return [];
  }
}

function buildMockResponse(
  request: GatewayRequest,
  stage: string,
  usedTools: boolean,
): Record<string, unknown> {
  const taskId = request.metadata?.taskId ?? "";
  const fullPrompt = request.messages.map((message) => message.content).join("\n");

  switch (stage) {
    case "clarification":
      return {
        taskReadiness: usedTools ? "needs-clarification" : "ready",
        clarifyingQuestions: usedTools
          ? ["Please confirm the task should continue after this handoff test."]
          : [],
        normalizedAcceptanceCriteria: ["Task is ready for execution."],
        assumptions: [],
      };
    case "research":
      return {
        relevantFiles: ["TASK.md", "AGENT_CHANGESET.md"].filter((file, index) =>
          usedTools ? true : index === 0,
        ),
        architectureNotes: [
          usedTools
            ? "Workspace listing completed through the mock tool chain."
            : "Demo workspace may not contain source files yet.",
        ],
        risks: [],
        unknowns: [],
      };
    case "planning":
      return {
        changePlan: ["Create an execution-ready task scaffold.", "Prepare PR candidate artifacts."],
        testPlan: ["Verify the generated artifacts exist."],
        riskLevel: "low",
        recommendedOptionalAgents: [],
      };
    case "implementation":
      return {
        changedFiles: usedTools ? ["AGENT_CHANGESET.md"] : ["TASK.md"],
        commandsRun: [],
        openRisks: [],
        needsRetest: true,
      };
    case "testing":
      if (
        usedTools &&
        fullPrompt.includes("TEST_REWORK_TEST") &&
        !mockTestingFailedTaskIds.has(taskId)
      ) {
        mockTestingFailedTaskIds.add(taskId);
        return {
          result: "fail",
          checks: usedTools
            ? [{ name: 'node -e "console.log(\\"mock-check\\")"', status: "fail" }]
            : [],
          failedChecks: ["mock-check failed on the first validation pass"],
          evidenceArtifacts: [],
        };
      }
      return {
        result: "pass",
        checks: usedTools
          ? [{ name: 'node -e "console.log(\\"mock-check\\")"', status: "pass" }]
          : [],
        failedChecks: [],
        evidenceArtifacts: [],
      };
    case "review":
      return {
        reviewDecision: "approve",
        findings: [],
        riskLevel: "low",
        requiresHumanReview: false,
      };
    case "security":
      return {
        securityDecision: "pass",
        findings: [],
        blocking: false,
      };
    case "performance":
      return {
        performanceDecision: "pass",
        benchmarks: [],
        regressions: [],
        blocking: false,
      };
    case "documentation":
      return {
        documentationDecision: "updated",
        changedDocs: [],
        missingDocs: [],
      };
    default:
      return {
        branchName: "agent/mock-branch",
        prTitle: "Mock pull request candidate",
        prBody: "Generated by the mock gateway.",
        checklist: ["Replace mock provider with OpenAI or Anthropic credentials."],
        requiresPushApproval: true,
      };
  }
}

export class DefaultLlmGateway implements LlmGateway {
  constructor(
    private readonly openaiApiKey = process.env.OPENAI_API_KEY,
    private readonly anthropicApiKey = process.env.ANTHROPIC_API_KEY,
  ) {}

  async generate(request: GatewayRequest): Promise<GatewayResponse> {
    if (request.provider === "openai" && this.openaiApiKey) {
      return new OpenAiAdapter(this.openaiApiKey).generate(request);
    }

    if (request.provider === "anthropic" && this.anthropicApiKey) {
      return new AnthropicAdapter(this.anthropicApiKey).generate(request);
    }

    return new MockGateway().generate(request);
  }
}

export function getGatewayResponseJson<T>(
  response: GatewayResponse,
  schema: z.ZodType<T>,
): T {
  if (!response.text) {
    throw new Error("Expected text response for structured JSON output.");
  }

  return schema.parse(JSON.parse(response.text));
}

export function createLlmGateway(): LlmGateway {
  return new DefaultLlmGateway();
}
