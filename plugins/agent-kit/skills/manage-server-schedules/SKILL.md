---
name: manage-server-schedules
description: Create, update, inspect, or explain game-server schedules using the Bisquit MCP tools. Use for cron jobs, timed restarts, backups, crash recovery, event triggers, conditional automation, console-driven actions, file tasks, or startup changes.
---

# Creating schedules

Use this skill when the operator asks to create, update, or explain a server schedule: timed work, event-driven automation, conditional flows, backup maintenance, crash recovery, console-driven actions, file tasks, or startup changes.

## Core workflow

1. Resolve the target server. Never guess the `server` identifier.
2. For an existing schedule, use `list_schedules` when its UUID is unknown, then inspect it with `get_schedule` and `list_schedule_steps` before making structural changes.
3. On `create_schedule`, provide exactly one trigger source: `cron` for one timed trigger, `trigger` for one non-cron trigger, or `triggers` for a multi-trigger schedule.
4. Add at least one `create_schedule_step` after creating a schedule. Triggers decide *when* a schedule starts; ordered steps decide *what* it does.
5. Give every new step an integer `order`. Prefer spaced values such as 10, 20, and 30 so later inserts do not require a full reorder.
6. Use milliseconds for `sleep.duration`, `wait_for_state.timeout`, `wait_for_console_line.timeout`, and `uptime.value`. The resource trigger's `for_seconds` is the notable exception and is measured in seconds.
7. Verify mutations when useful with `get_schedule`, `list_schedule_steps`, or `get_schedule_status`. Only call `trigger_schedule` when the operator intends an immediate real execution; it is not a dry run.

## Triggers

Cron has six fields: `second minute hour day month weekday`. It runs in the server's configured timezone.

```text
0 0 4 * * *      daily at 04:00
0 */30 * * * *   every 30 minutes
0 0 */6 * * *    every 6 hours
0 0 3 * * 0      weekly, Sunday 03:00
0 0 0 1 * *      first of every month, 00:00
```

Non-cron trigger shapes:

- `{ "type": "crash" }`
- `{ "type": "power_action", "action": "start" | "stop" | "restart" | "kill" }`
- `{ "type": "server_state", "state": "offline" | "starting" | "stopping" | "running" }`
- `{ "type": "backup_status", "status": "starting" | "finished" | "failed" }`
- `{ "type": "schedule_completion", "schedule": "<schedule UUID>", "successful": true }` starts after another schedule succeeds; use `false` for failed completion. Do not create self-references or dependency cycles.
- `{ "type": "resource_usage", "metric": "cpu", "comparator": "greater_than", "value": 90, "for_seconds": 300 }` uses percentages for CPU and bytes for memory and disk.
- `{ "type": "console_line", "contains": "...", "case_insensitive": false, "output_into": null }` uses `{ "variable": "name" }` for `output_into` to capture the matching line.

The comparator values are `smaller_than`, `smaller_than_or_equals`, `equal`, `greater_than`, and `greater_than_or_equals`.

## Conditions and variables

The schedule-level `condition` gates the entire run. `ensure`, `if`, and `else_if` use the same condition shapes. Omit a schedule condition when none is needed; the tool supplies `{ "type": "none" }`.

Available conditions are:

- `none`, `and`, `or`, and `not` (condition groups may be nested at most three levels)
- `server_state`
- `uptime`, whose `value` is milliseconds
- `resource_usage`, with `metric`, `comparator`, and `value`
- `file_exists`
- `variable_exists`, `variable_equals`, `variable_contains`, `variable_starts_with`, and `variable_ends_with`

A dynamic parameter is either a literal string or a variable reference such as `{ "variable": "backup_name" }`. Variables come from console triggers or from steps such as `format` and `match_regex`. Use exact snake_case keys in tool calls, even though the panel UI may display camelCase labels.

## Step actions

Set `ignore_failure: false` unless an action is deliberately best-effort.

Common server actions:

```json
{ "type": "send_power", "ignore_failure": false, "action": "restart" }
```

```json
{ "type": "send_command", "ignore_failure": false, "command": "say Restarting in 5 minutes" }
```

```json
{ "type": "sleep", "duration": 300000 }
```

```json
{ "type": "wait_for_state", "ignore_failure": false, "state": "running", "timeout": 120000 }
```

```json
{ "type": "wait_for_console_line", "ignore_failure": false, "contains": "Saved the game", "case_insensitive": false, "timeout": 60000, "output_into": null }
```

Conditional control flow uses a balanced sequence of `if`, optional `else_if`/`else`, and `end_if` steps. `ensure` stops the run when its condition is false. `exit` ends the run immediately and marks it according to `successful`.

```text
if(condition)
  ...actions...
else_if(condition)
  ...actions...
else
  ...actions...
end_if
```

Backup actions:

```json
{ "type": "create_backup", "ignore_failure": false, "foreground": true, "name": null, "backup_group_uuid": null, "ignored_files": [] }
```

`restore_backup`, `delete_backup`, and `move_backup` select a backup with one of these shapes:

```text
{ "mode": "latest", "backup_group_uuid": null }
{ "mode": "oldest", "backup_group_uuid": null }
{ "mode": "uuid", "uuid": "<UUID or variable>" }
{ "mode": "name", "name": "Nightly", "backup_group_uuid": null, "oldest": false }
```

Example restore action:

```json
{ "type": "restore_backup", "ignore_failure": false, "truncate_directory": false, "restore_startup": false, "backup": { "mode": "latest" } }
```

Restore stops the server, overwrites files, and waits for completion. Avoid pairing it with power/state triggers that can cause the same schedule to retrigger. Deleting a backup permanently removes it; do not add that action unless the operator requested retention cleanup.

Other actions in the tool schema are `format`, `match_regex`, `create_directory`, `write_file`, `copy_file`, `delete_files`, `rename_files`, `compress_files`, `decompress_file`, `update_startup_variable`, `update_startup_command`, and `update_startup_docker_image`. Match each explicit schema shape rather than inventing fields.

## Patterns

Daily restart at 04:00 with a five-minute warning (the cron fires at 03:55):

1. `create_schedule` with `cron: "0 55 3 * * *"`
2. order 10: `send_command` with `say Restart in 5 minutes`
3. order 20: `sleep` with `240000`
4. order 30: `send_command` with `say Restart in 1 minute`
5. order 40: `sleep` with `60000`
6. order 50: `send_power` with `restart`

Auto-restart on crash:

1. `create_schedule` with `trigger: { "type": "crash" }`
2. order 10: `send_power` with `start`
3. order 20: `wait_for_state` with `running` and an appropriate millisecond timeout

Hourly foreground backup only while the server is running:

1. `create_schedule` with `cron: "0 0 * * * *"` and `condition: { "type": "server_state", "state": "running" }`
2. order 10: `create_backup` with `foreground: true`

Retention chain after the backup succeeds:

1. Create a second schedule with `trigger: { "type": "schedule_completion", "schedule": "<backup schedule UUID>", "successful": true }`.
2. Add the explicitly requested move or delete actions using backup selectors.

## Rules

- Never stop after `create_schedule` for a requested timed or event-driven action; a trigger-only schedule does no work.
- Pass only one of `cron`, `trigger`, or `triggers` per create/update call.
- Use milliseconds for step timing and uptime conditions; use seconds only for resource trigger `for_seconds`.
- Keep `if` blocks balanced and correctly ordered.
- Prefer one schedule with multiple ordered steps for one workflow. Use separate schedules for unrelated timing or for completion-triggered follow-up work.
- Match snake_case field names exactly: `ignore_failure`, `case_insensitive`, `output_into`, `for_seconds`, `backup_group_uuid`, `ignored_files`, `truncate_directory`, `restore_startup`, `env_variable`, `starts_with`, and `ends_with`.
- Ask a follow-up only when the target server, timing/trigger, or desired action is genuinely missing.
