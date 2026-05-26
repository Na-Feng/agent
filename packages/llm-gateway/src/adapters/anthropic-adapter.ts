import type { GatewayMessage, GatewayRequest, GatewayResponse, GatewayToolCall } from "@agent/contracts";

function splitAnthropicMessages(messages: GatewayMessage[]): {
  system: string;
  messages: Array<Record<string, unknown>>;
} {
  const systemParts: string[] = [];
  const filteredMessages: Array<Record<string, unknown>> = [];

  for (const message of messages) {
    if (message.role === "system") {
      systemParts.push(message.content);
      continue;
    }

    if (message.role === "tool") {
      filteredMessages.push({
        role: "user",
        content: [
          {
            type: "tool_result",
            tool_use_id: message.toolCallId,
            content: message.content,
          },
        ],
      });
      continue;
    }

    filteredMessages.push({
      role: message.role === "assistant" ? "assistant" : "user",
      content: message.content,
    });
  }

  return {
    system: systemParts.join("\n\n"),
    messages: filteredMessages,
  };
}

function normalizeAnthropicToolCalls(
  blocks: Array<Record<string, unknown>> | undefined,
): GatewayToolCall[] | undefined {
  if (!blocks) {
    return undefined;
  }

  return blocks
    .map((block) => {
      if (block.type !== "tool_use") {
        return undefined;
      }

      return {
        id: String(block.id),
        name: String(block.name),
        argumentsJson: JSON.stringify(block.input ?? {}),
      };
    })
    .filter((item): item is GatewayToolCall => Boolean(item));
}

export class AnthropicAdapter {
  constructor(private readonly apiKey: string) {}

  async generate(request: GatewayRequest): Promise<GatewayResponse> {
    const { system, messages } = splitAnthropicMessages(request.messages);
    const tools = request.tools?.map((tool) => ({
      name: tool.name,
      description: tool.description,
      input_schema: tool.inputSchema,
    }));

    const response = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "x-api-key": this.apiKey,
        "anthropic-version": "2023-06-01",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: request.model,
        system,
        messages,
        tools,
        max_tokens: request.maxOutputTokens ?? 2048,
        temperature: request.temperature,
      }),
    });

    if (!response.ok) {
      throw new Error(`Anthropic request failed with ${response.status}`);
    }

    const json = (await response.json()) as {
      id?: string;
      stop_reason?: string | null;
      usage?: { input_tokens?: number; output_tokens?: number };
      content?: Array<Record<string, unknown>>;
    };

    const toolCalls = normalizeAnthropicToolCalls(json.content);
    const text = json.content
      ?.filter((block) => block.type === "text")
      .map((block) => String(block.text ?? ""))
      .join("");

    return {
      provider: "anthropic",
      model: request.model,
      text: text || undefined,
      toolCalls,
      stopReason: toolCalls?.length
        ? "tool_call"
        : json.stop_reason === "max_tokens"
          ? "max_tokens"
          : "completed",
      usage: {
        inputTokens: json.usage?.input_tokens ?? 0,
        outputTokens: json.usage?.output_tokens ?? 0,
      },
      providerRequestId: json.id,
    };
  }
}
