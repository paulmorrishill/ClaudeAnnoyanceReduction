# Waiting chime

Paste this into your `CLAUDE.md`. It needs the [chime](../plugins/chime/) plugin. It makes the agent tell you, with a chime, a desktop notification and a voice, that a chat waits for you.

---

## Waiting chime (chime plugin)

The `chime` plugin tells the user, with a chime, a desktop notification and a voice, that a chat waits for them. One daemon serves all chats: it queues the notices, waits until the user is at the computer and the chime is not paused, then plays them one at a time.

- The tools are `mcp__plugin_chime_chime__notify_waiting`, `mcp__plugin_chime_chime__clear_waiting`, `mcp__plugin_chime_chime__pause_chime`, `mcp__plugin_chime_chime__resume_chime` and `mcp__plugin_chime_chime__chime_status`. They can be deferred: load them with `ToolSearch`. When the tools do not exist, skip this section and say nothing.
- When a turn ends with a question, an approval link, or a decision only the user can make, call `notify_waiting { title }`. Make it the last tool call of the turn. When the turn also sets a conversation tag, call `notify_waiting` right after `set_tag`.
- `title` is the chat name in 2 to 6 plain words, for example `Auth service deploy`. Use the chat title when you know it; else name the task. Use the same title on every call in one chat. No issue numbers, paths or symbols: a voice reads the title aloud.
- Do not call it for a turn that ends with finished work and no question, or for a progress update.
- Call `pause_chime` and `resume_chime` only when the user asks.
