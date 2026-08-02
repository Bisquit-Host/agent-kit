---
name: operate-game-servers
description: Inspect, troubleshoot, configure, and operate game servers through the Bisquit MCP tools. 
---

# Operate game servers

Use the Bisquit MCP server as the source of truth. If its tools are unavailable, explain that the MCP connection or authentication needs attention.

## Resolve the target

1. Use the server in the current operator context when one is supplied.
2. Use `list_servers` only when the target is missing, ambiguous, or needs discovery.
3. Pass the returned identifier or UUID verbatim to every server-scoped tool. Never guess one.

`list_servers` is a lightweight discovery call. Its lifecycle fields describe installation, restoration, or suspension, not the daemon's current power state.

## Inspect before acting

Use `get_server` for the complete server snapshot. It combines server metadata with current resource and power information:

- Read the live power state from `resources.state`.
- Treat `lifecycleStatus` and suspension as control-plane state, separate from the live power state.
- Resource information can be `null` when the daemon is unavailable or the resource lookup fails. Report `resources_error` instead of describing the server as offline.

Use the narrowest additional read tools needed for the question, such as activity, console, files, backups, databases, allocations, subusers, schedules, startup, or network information. Avoid dumping large files or broad histories when a focused read answers the question.

## Make changes safely

- Perform clearly requested operations without adding a second confirmation when the host already handles approvals.
- Before editing a file, read the relevant section and preserve unrelated content.
- Use the exact tool schema and exact snake_case field names. Do not infer paths, commands, UUIDs, allocation addresses, or startup values.
- Treat power, delete, restore, reinstall, permission, allocation, and credential changes as consequential. Keep their scope exactly aligned with the operator's request.
- For destructive file or backup operations, identify the exact target before acting.
- Never expose websocket credentials, API keys, database passwords, or other secrets in the response.

For schedule creation or maintenance, follow the `manage-server-schedules` skill when it is available.

## Verify and report

After a mutation, use a focused read when the result is not already authoritative. Verify the property that changed rather than re-fetching unrelated data.

Report:

- which server was targeted;
- what changed or what was diagnosed;
- the live state when relevant;
- any failed lookup or verification separately from the underlying server state.

Do not claim success when the tool returned a partial response or error.
