# Use a bounded ReAct runtime with explicit tool, context, and memory layers

The workflow layer will stay fixed, but each stage will execute through a bounded ReAct runtime backed by an explicit tool registry, context manager, and memory system. This is more complex than a plain prompt-per-stage design, but it keeps long-running coding agents controllable, auditable, and efficient under real context-window limits.
