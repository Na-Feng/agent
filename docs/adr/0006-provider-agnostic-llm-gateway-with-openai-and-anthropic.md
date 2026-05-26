# Use a provider-agnostic LLM gateway with OpenAI and Anthropic adapters

The platform will not let agents call provider SDKs directly. Instead it will route all model traffic through a single `llm-gateway` with explicit OpenAI and Anthropic adapters, because tool calling, streaming, structured output, and error handling differ enough across providers that those differences would otherwise leak into the workflow and runtime layers.
