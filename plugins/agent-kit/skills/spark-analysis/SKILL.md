---
name: spark-analysis
description: Diagnose Minecraft lag, low TPS, high MSPT, freezes, CPU or memory pressure. Capture spark profiles and analyze spark.lucko.me links, .sparkprofile, .sparkhealth and .sparkheap files with analyze_spark_profile. Covers the panel's spark_profiler and spark_analysis workflows.
---

# Diagnose Minecraft performance

Use the supplied report first. For a spark link or code, pass only `profile` to `analyze_spark_profile`. For a file on a server, pass its absolute path as `profile` and include `server` on every call. Start with `view: "overview"`.

## Capture a report when needed

Resolve the server and check its live state. Preserve the evidence by avoiding restarts. Profile during the symptom. Check existing reports and use `spark profiler info` before starting a recording. Leave another operator's recording running unless asked to stop it.

Use `send_console_command` without a leading slash. Use `sparkv` on Velocity or `sparkb` on BungeeCord. Check `spark tps` first. If unavailable, explain what is missing before proposing an installation.

| Symptom | Console command |
| --- | --- |
| Sustained lag | `spark profiler start --timeout 120` |
| Occasional long ticks | `spark profiler start --only-ticks-over 100 --timeout 300` |
| High CPU with an idle main thread | `spark profiler start --thread * --timeout 120` |
| Frequent garbage collection | `spark profiler start --alloc --thread * --timeout 300` |
| Suspected retention | `spark profiler start --alloc --alloc-live-only --thread * --timeout 600` |
| Current heap contents | `spark heapsummary` |

These commands can publish reports to spark. For a private capture use the supported local save option, such as `spark profiler stop --save-to-file` for an authorized recording. Check the console for the saved path.

For timed captures use `wait_for_console_output` with a pattern such as `spark[.]lucko[.]me/[A-Za-z0-9]+|written to` and a deadline longer than the recording, e.g. `timeout_seconds: 200` for 120 seconds. For immediate responses use `await_pattern` on the command itself (up to 60 seconds). On timeout read `read_console_tail` for a link, saved file or error before retrying. Avoid sending duplicate commands.

## Interpret the report

Compare TPS, median, p95 and max MSPT with the 50 ms tick budget at 20 TPS. A healthy median can hide spikes. Check the capture period and mode. For an incident, match its time to UTC rows in `windows` and pass their indexes on follow-up calls. Health and lag baselines still cover the whole capture.

- **Steady lag.** Compare `main_thread.scope.active_ms_per_tick` and `active_pct_of_wall` with the tick budget. Execution shares exclude idle time between ticks. Follow expensive branches in `tree`. Use `methods` with `sort: "own"` for direct cost or `"total"` for inclusive cost. Avoid adding overlapping parent and child shares.
- **Spikes.** Use `view: "spikes"` to compare lag windows with calm ones. Inspect `by_own` and the extra time in the tree. Recheck a candidate with `view: "tree", match: "saveEverything", windows: [3, 17]`, substituting observed names and indexes. Minute averages can hide short stalls.
- **Plugins and waits.** Check `sources` with a specific `source` ID for entry points. A high `triggered_pct` with low `own_pct` may reflect a wrapper. Follow its callees. For blocking frames use `callers` with a method fragment in `match` to identify what was waiting. Check GC pauses and chunk loads against the same period.
- **Memory.** Allocation profiles measure allocated MB across sampled threads. Compare `allocation.burst_windows` and MB/s with lag and GC. Use `spikes` for bursts. Live-only captures show objects retained at the end. A heap summary shows classes in `heap.largest`. A single snapshot cannot establish a leak.
- **Limited evidence.** Health and heap reports may lack stacks. Avoid guessing obfuscated methods or blaming a plugin from the overview. Confirm attribution with a tree, callers or sources when available.

Report the measured impact, strongest evidence and one practical next step. If the incident falls outside the capture, say what to record next.
