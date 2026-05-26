# LLM Gateway Design

This document defines how the platform integrates large language models. The goal is to let agents call one internal interface while the platform supports multiple provider protocols behind a stable gateway.

## Supported providers

Version 1 explicitly supports:

- `OpenAI`
- `Anthropic`

The platform should treat these as provider adapters behind one internal contract. Agents, the ReAct runtime, and the tool registry should not depend on provider-specific SDK shapes.

## Goals

- expose one provider-agnostic model interface to the worker runtime
- support both OpenAI and Anthropic protocols
- normalize tool calling, streaming, usage accounting, and stop reasons
- support structured JSON output for stage decisions
- keep API keys and provider-specific behavior out of the browser and agent prompts

## Non-goals for v1

- direct browser-to-provider model calls
- arbitrary provider plugins from end users
- provider-specific prompt branching inside agent definitions
- cross-provider automatic failover for every request

## Placement in the architecture

The `llm-gateway` sits below `agent-runtime` and above provider SDK adapters.

```text
Orchestrator / Specialist Agent
        |
agent-runtime
        |
react-runtime
        |
llm-gateway
   |          |
openai     anthropic
adapter     adapter
```

Responsibilities split:

- `agent-runtime`: build prompts, request model output, validate final JSON
- `react-runtime`: decide whether the model should continue, call a tool, or terminate
- `llm-gateway`: translate one internal request into provider-native API calls
- `provider adapter`: handle OpenAI- or Anthropic-specific request/response formats

## Internal gateway contract

Every model call goes through one normalized interface.

```ts
type ModelProvider = "openai" | "anthropic";

type GatewayTool = {
  name: string;
  description: string;
  inputSchema: object;
  requiresApproval: boolean;
};

type GatewayMessage = {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  toolCallId?: string;
  toolName?: string;
};

type GatewayResponseMode =
  | { type: "text" }
  | { type: "json"; schemaName: string; jsonSchema: object };

type GatewayRequest = {
  provider: ModelProvider;
  model: string;
  messages: GatewayMessage[];
  tools?: GatewayTool[];
  toolChoice?: "auto" | "none" | { name: string };
  responseMode: GatewayResponseMode;
  temperature?: number;
  maxInputTokens?: number;
  maxOutputTokens?: number;
  stream?: boolean;
  metadata?: {
    taskId: string;
    stageName: string;
    agentName: string;
  };
};

type GatewayToolCall = {
  id: string;
  name: string;
  argumentsJson: string;
};

type GatewayResponse = {
  provider: ModelProvider;
  model: string;
  text?: string;
  toolCalls?: GatewayToolCall[];
  stopReason:
    | "completed"
    | "tool_call"
    | "max_tokens"
    | "refusal"
    | "error";
  usage: {
    inputTokens: number;
    outputTokens: number;
  };
  providerRequestId?: string;
  rawArtifactId?: string;
};
```

## Why a gateway instead of direct SDK calls

OpenAI and Anthropic differ in:

- request body shape
- system prompt placement
- tool declaration format
- tool call response format
- streaming event format
- usage accounting fields
- stop reason names
- structured output guarantees

Without a gateway, those differences leak into every agent stage and every runtime module.

## Provider capability model

The gateway should classify models by capability instead of assuming all models can do everything.

```ts
type ModelCapabilityProfile = {
  provider: ModelProvider;
  model: string;
  supportsToolCalling: boolean;
  supportsStreaming: boolean;
  supportsStructuredOutput: boolean;
  supportsJsonSchemaEnforcement: boolean;
  maxContextWindow?: number;
};
```

If a stage requires a capability the chosen model does not support, the gateway should reject the request before contacting the provider.

## OpenAI adapter

The OpenAI adapter is responsible for:

- translating normalized messages into OpenAI-native message format
- compiling gateway tools into OpenAI tool definitions
- requesting tool calls when `toolChoice` is enabled
- requesting structured output when the gateway asks for JSON mode
- normalizing OpenAI usage and stop reasons into gateway values
- converting streaming deltas into normalized gateway events

OpenAI-specific handling notes:

- use provider-native structured output when available
- otherwise fall back to prompt-plus-validate behavior
- normalize any function/tool call payload back into `GatewayToolCall`

## Anthropic adapter

The Anthropic adapter is responsible for:

- translating normalized messages into Anthropic-native message format
- compiling gateway tools into Anthropic tool-use definitions
- mapping Anthropic tool-use responses back into `GatewayToolCall`
- normalizing Anthropic usage and stop reasons into gateway values
- converting streaming events into normalized gateway events

Anthropic-specific handling notes:

- prefer provider-native tool-use flows when tool calling is required
- structured JSON output should still be validated by the gateway even if the provider returns well-formed JSON text
- system-level instructions and tool result messages may need different placement than in OpenAI

## Structured output strategy

Stage decisions must end as validated JSON, regardless of provider.

The gateway supports two structured output paths:

1. `provider-enforced`
   Use provider-native schema enforcement when the chosen model supports it.
2. `gateway-validated`
   Ask for JSON text, parse it, validate against schema, and reject or retry if invalid.

Validation rules:

- the model response must parse as JSON
- the payload must satisfy the declared schema
- unknown top-level fields may be rejected in strict mode
- invalid structured output may trigger one repair attempt before failing the run

## Tool calling strategy

The gateway normalizes tool calling into one loop contract:

1. runtime sends normalized request with tool definitions
2. provider adapter returns zero or more normalized tool calls
3. `react-runtime` executes the tools through `tool-registry`
4. tool results are appended as normalized `tool` messages
5. the next model call continues until termination

The model never executes tools directly. It only requests them.

## Streaming model

The gateway should support streaming for:

- live UI token output
- long-running stage monitoring
- incremental tool-call detection

Normalized stream event types:

```ts
type GatewayStreamEvent =
  | { type: "text-delta"; text: string }
  | { type: "tool-call-delta"; toolCallId: string; chunk: string }
  | { type: "message-complete" }
  | { type: "usage"; inputTokens: number; outputTokens: number }
  | { type: "error"; code: string; message: string };
```

The rest of the system should consume these normalized events instead of provider-native stream envelopes.

## Error normalization

Provider adapters should map provider-native errors into a stable set:

```ts
type GatewayErrorCode =
  | "rate_limited"
  | "timeout"
  | "auth_failed"
  | "context_too_large"
  | "tool_schema_invalid"
  | "provider_unavailable"
  | "malformed_response"
  | "unsupported_capability";
```

This lets retry and handoff logic stay provider-agnostic.

## Retry policy

Suggested defaults:

- `rate_limited`: retry with bounded backoff
- `timeout`: retry once or hand back to orchestrator
- `provider_unavailable`: retry or reroute to a fallback model policy if configured
- `malformed_response`: one repair attempt for structured JSON mode
- `unsupported_capability`: fail fast, no retry
- `auth_failed`: fail fast, no retry

The gateway should not silently swap providers unless an explicit fallback policy exists.

## Model selection policy

Model choice should be stage-aware rather than global.

Suggested policy shape:

```ts
type StageModelPolicy = {
  clarification: { provider: ModelProvider; model: string };
  research: { provider: ModelProvider; model: string };
  planning: { provider: ModelProvider; model: string };
  implementation: { provider: ModelProvider; model: string };
  testing: { provider: ModelProvider; model: string };
  review: { provider: ModelProvider; model: string };
  pr: { provider: ModelProvider; model: string };
};
```

Typical pattern:

- `Research` and summarization stages may use cheaper models
- `Planning`, `Implementation`, and `Review` may use stronger models
- repositories may override model policy only through server-side configuration, not task prompts

## Prompt assembly boundary

Prompt assembly stays outside the gateway.

The gateway should not decide:

- which files belong in context
- which memory records to recall
- which plan version is current
- whether a stage should ask for tools

Those decisions belong to `context-manager`, `memory-system`, `plan-manager`, and `react-runtime`.

The gateway should decide:

- how to encode the normalized request for a provider
- how to parse and validate the provider response
- how to normalize usage, tool calls, stop reasons, and errors

## Security model

- provider API keys live only on the server
- browser clients never call OpenAI or Anthropic directly
- raw provider responses may be stored as protected artifacts for debugging
- prompts and outputs may require secret redaction before persistence
- per-provider credentials should be rotatable without changing agent definitions

## Observability and audit

For each model call, persist:

- `model_provider`
- `model_name`
- `provider_request_id`
- `input_tokens`
- `output_tokens`
- `stop_reason`
- `latency_ms`
- `response_mode`
- `tool_call_count`
- `raw_response_artifact_id`

These fields should be linked to the enclosing `agent_run`.

## Suggested package layout

```text
packages/llm-gateway/
|- src/
|  |- index.ts
|  |- types.ts
|  |- gateway.ts
|  |- capability-registry.ts
|  |- event-normalizer.ts
|  |- error-normalizer.ts
|  |- adapters/
|  |  |- openai-adapter.ts
|  |  \- anthropic-adapter.ts
|  \- validation/
|     |- structured-output.ts
|     \- tool-call.ts
```

## Example request flow

1. `react-runtime` asks for the next step in `Implementation`
2. `agent-runtime` builds normalized messages and declares available tools
3. `llm-gateway` sees provider `openai` or `anthropic`
4. the matching adapter converts the request into provider-native format
5. the provider returns text or tool calls
6. the adapter normalizes the response
7. `react-runtime` either executes tools or terminates the stage

## Future extensions

- explicit provider fallback chains
- model cost budgeting and per-repository quotas
- prompt caching where supported
- additional providers behind the same gateway contract
