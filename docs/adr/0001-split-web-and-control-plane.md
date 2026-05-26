# Split web UI from the TypeScript control plane

The system will live in one repository, but the `Next.js + Hero UI` frontend will run separately from the TypeScript API and worker services. The UI needs a fast operator experience, while orchestration, live logs, retries, and workspace execution need long-running control-plane runtimes that can scale and fail independently.
