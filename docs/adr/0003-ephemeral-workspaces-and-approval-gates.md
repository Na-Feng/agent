# Isolate every task in an ephemeral workspace and gate high-risk actions

Every `Development Task` will execute inside its own `Ephemeral Workspace`, and high-risk side effects will cross an `Approval Gate`. Shared workspaces are cheaper but undermine isolation, replayability, and forensic audit, and unrestricted pushes or workflow changes are too risky for autonomous code execution.
