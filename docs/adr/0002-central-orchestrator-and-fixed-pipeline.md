# Use a central orchestrator and a fixed core pipeline

The platform will use one `Orchestrator Agent` and a fixed `Core Pipeline` instead of free-form agent swarms or user-authored graphs. Code development work needs predictable state transitions, stable UI stages, clear retry ownership, and auditable responsibility boundaries, while repository policy can still insert optional specialist checks without changing the main flow.
