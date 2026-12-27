---
name: operate-game-servers
description: Inspect, troubleshoot, configure, and operate game servers through the Bisquit MCP tools.
---

# Operate game servers

The Bisquit MCP server is the source of truth. If its tools are unavailable, say the MCP connection or authentication needs attention.

## Rules

- Use the supplied server or discover it with `list_servers`. Copy identifiers, paths, commands, allocation addresses and startup values from the operator or tool results.
- `list_servers` shows installation, restoration and suspension. Read live power state from `get_server` → `resources.state`. If resources are null, report `resources_error` and leave power state unknown.
- Prefer the narrowest read that answers the question over dumping large files or broad histories.
- After a mutation, verify the property that changed with a focused read.
- For schedules, defer to the `manage-server-schedules` skill.
- For uploading local files or folders, defer to the `upload-files` skill.
- For Minecraft lag, memory issues or spark reports, use `spark-analysis`. It covers the panel's `spark_profiler` and `spark_analysis` instructions.

## Common workflows

- For startup failures, check `read_console_tail` and the relevant `list_crashes` / `read_crash` entry. After a power action, use `wait_for_server_state` for the process and check console output for game readiness. Inspect state after a timeout before repeating an action.
- For catalog installs, check `get_installed_minecraft_build` and the installed mods or plugins first. Match provider, loader, game version and dependencies using search and version tools. Verify the new jar before removing an identified old version. Coordinate restarts with the operator.
- For build or modpack replacements, finish a backup first and verify the server is offline. Both installers remove files even without truncation. Only wipe the directory on explicit request. Only set `accept_eula` if the operator has accepted it. Track background modpack installation with `get_server`.
- For small config changes, inspect the relevant text and use `replace_in_file`. Check revisions or trash before attempting file recovery.
- For read-only SQL use `query_database`, `query_database_instance` or `query_sqlite_file` according to the target. Check the schema and limit results. Keep credentials and signed URLs out of reports.
