import type {
  GatewayMessage,
  GatewayRequest,
  GatewayResponse,
  GatewayTool,
  GatewayToolCall,
  ModelProvider,
  StageName,
} from "@agent/contracts";
import { safeJsonStringify, type LlmGateway } from "@agent/llm-gateway";
import { z } from "zod";

export type ToolExecutionResult = {
  summary: string;
  artifactIds?: string[];
  metadata?: Record<string, unknown>;
};

export type ReactLoopInterruption = {
  kind: "approval";
  summary: string;
  decision: Record<string, unknown>;
};

export class ReactLoopInterruptionError extends Error {
  readonly interruption: ReactLoopInterruption;

  constructor(interruption: ReactLoopInterruption) {
    super(interruption.summary);
    this.name = "ReactLoopInterruptionError";
    this.interruption = interruption;
  }
}

export type ToolExecutor = (
  toolCall: GatewayToolCall,
) => Promise<ToolExecutionResult>;

type RunReactLoopInput<T> = {
  gateway: LlmGateway;
  provider: ModelProvider;
  model: string;
  systemPrompt: string;
  userPrompt: string;
  tools?: GatewayTool[];
  maxSteps: number;
  schema: z.ZodType<T>;
  toolExecutor?: ToolExecutor;
  metadata: {
    taskId: string;
    agentName: string;
    stageName: StageName;
  };
};

export type ReactLoopResult<T> = {
  data?: T;
  interruption?: ReactLoopInterruption;
  toolCalls: GatewayToolCall[];
  toolArtifactIds: string[];
  rawResponses: GatewayResponse[];
};

export async function runReactLoop<T>({
  gateway,
  provider,
  model,
  systemPrompt,
  userPrompt,
  tools = [],
  maxSteps,
  schema,
  toolExecutor,
  metadata,
}: RunReactLoopInput<T>): Promise<ReactLoopResult<T>> {
  const messages: GatewayMessage[] = [
    { role: "system", content: systemPrompt },
    { role: "user", content: userPrompt },
  ];
  const toolCalls: GatewayToolCall[] = [];
  const toolArtifactIds: string[] = [];
  const rawResponses: GatewayResponse[] = [];

  for (let step = 0; step < maxSteps; step += 1) {
    const response = await gateway.generate({
      provider,
      model,
      messages,
      tools,
      toolChoice: tools.length ? "auto" : "none",
      responseMode: {
        type: "json",
        schemaName: "stage-decision",
        jsonSchema: {},
      },
      maxInputTokens: 24000,
      maxOutputTokens: 4000,
      stream: false,
      metadata,
    });
    rawResponses.push(response);

    if (response.toolCalls?.length && toolExecutor) {
      messages.push({
        role: "assistant",
        content: safeJsonStringify(response.toolCalls),
      });

      for (const toolCall of response.toolCalls) {
        toolCalls.push(toolCall);
        let toolResult: ToolExecutionResult;
        try {
          toolResult = await toolExecutor(toolCall);
        } catch (error) {
          if (error instanceof ReactLoopInterruptionError) {
            return {
              interruption: error.interruption,
              toolCalls,
              toolArtifactIds,
              rawResponses,
            };
          }
          throw error;
        }
        toolArtifactIds.push(...(toolResult.artifactIds ?? []));
        messages.push({
          role: "tool",
          toolCallId: toolCall.id,
          toolName: toolCall.name,
          content: safeJsonStringify(toolResult),
        });
      }

      continue;
    }

    if (!response.text) {
      throw new Error("Model response did not contain text.");
    }

    return {
      data: schema.parse(JSON.parse(response.text)),
      toolCalls,
      toolArtifactIds,
      rawResponses,
    };
  }

  throw new Error("ReAct step budget exhausted.");
}
