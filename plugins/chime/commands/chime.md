---
description: Pause, resume or show the waiting chime
argument-hint: pause [minutes] | resume | status
---

Run the chime tool that matches the argument `$ARGUMENTS`, then show the result in one line.

- `pause` → call `mcp__plugin_chime_chime__pause_chime` with no arguments.
- `pause <n>` → call `mcp__plugin_chime_chime__pause_chime` with `{ "minutes": <n> }`.
- `resume` → call `mcp__plugin_chime_chime__resume_chime`.
- `status`, or no argument → call `mcp__plugin_chime_chime__chime_status`.

The tools can be deferred: load them with `ToolSearch` first. For any other argument, show the usage line `/chime pause [minutes] | resume | status` and call no tool.
