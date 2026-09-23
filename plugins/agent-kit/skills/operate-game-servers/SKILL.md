---
name: operate-game-servers
description: Inspect, troubleshoot, configure, and operate game servers through the Bisquit MCP tools.
---

# Operate game servers

The Bisquit MCP server is the source of truth. If its tools are unavailable, say the MCP connection or authentication needs attention.

## Rules

- Use the server from the operator context when supplied; `list_servers` is only for discovery. Pass identifiers and UUIDs verbatim — never guess or infer them, nor paths, commands, allocation addresses, or startup values.
- `list_servers` lifecycle fields describe installation, restoration, or suspension — not the daemon's power state. The live power state is `get_server` → `resources.state`. `resources` can be `null` when the daemon is unreachable; report `resources_error`, don't call the server offline.
- Prefer the narrowest read that answers the question over dumping large files or broad histories.
- After a mutation, verify the property that changed with a focused read.
- For schedules, defer to the `manage-server-schedules` skill.
- For uploading local files or folders, defer to the `upload-files` skill.
