import type { GatewayMessage, GatewayRequest, GatewayResponse, GatewayToolCall } from "@agent/contracts";

function toOpenAiMessages(messages: GatewayMessage[]): Array<Record<string, unknown>> {
  return messages.map((message) => {
    if (message.role === "tool") {
      return {
        role: "tool",
        tool_call_id: message.toolCallId,
        content: message.content,
      };
    }

    return {
      role: message.role,
      content: message.content,
    };
  });
}

function normalizeOpenAiToolCalls(rawToolCalls: unknown): GatewayToolCall[] | undefined {
  if (!Array.isArray(rawToolCalls)) {
    return undefined;
  }

  return rawToolCalls
    .map((toolCall) => {
      const call = toolCall as {
        id?: string;
        function?: { name?: string; arguments?: string };
      };

      if (!call.id || !call.function?.name || typeof call.function.arguments !== "string") {
        return undefined;
      }

      return {
        id: call.id,
        name: call.function.name,
        argumentsJson: call.function.arguments,
      };
    })
    .filter((item): item is GatewayToolCall => Boolean(item));
}

export class OpenAiAdapter {
  constructor(private readonly apiKey: string) {}

  async generate(request: GatewayRequest): Promise<GatewayResponse> {
    const tools = request.tools?.map((tool) => ({
      type: "function",
      function: {
        name: tool.name,
        description: tool.description,
        parameters: tool.inputSchema,
      },
    }));

    const response = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: request.model,
        messages: toOpenAiMessages(request.messages),
        tools,
        tool_choice:
          typeof request.toolChoice === "string"
            ? request.toolChoice
            : { type: "function", function: { name: request.toolChoice.name } },
        temperature: request.temperature,
        max_tokens: request.maxOutputTokens,
        response_format:
          request.responseMode.type === "json"
            ? { type: "json_object" }
            : undefined,
      }),
    });

    if (!response.ok) {
      throw new Error(`OpenAI request failed with ${response.status}`);
    }

    const json = (await response.json()) as {
      id?: string;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
      choices?: Array<{
        finish_reason?: string;
        message?: {
          content?: string | null;
          tool_calls?: unknown;
        };
      }>;
    };

    const choice = json.choices?.[0];
    const toolCalls = normalizeOpenAiToolCalls(choice?.message?.tool_calls);

    return {
      provider: "openai",
      model: request.model,
      text: choice?.message?.content ?? undefined,
      toolCalls,
      stopReason: toolCalls?.length
        ? "tool_call"
        : choice?.finish_reason === "length"
          ? "max_tokens"
          : "completed",
      usage: {
        inputTokens: json.usage?.prompt_tokens ?? 0,
        outputTokens: json.usage?.completion_tokens ?? 0,
      },
      providerRequestId: json.id,
    };
  }
}
