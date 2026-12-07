# chime

A Claude Code plugin that tells you when a chat waits for you. The chat calls `notify_waiting` with its name. One
daemon for all chats queues the notices. When you are at the computer and the chime is not paused, the daemon shows a
desktop notification, plays a chime and speaks "Auth service deploy waiting". The notices play one at a time, in
order, so two chats never speak over each other.

It runs on Windows, macOS and Linux. It needs Node.js 18 or later on `PATH`. It has no npm packages and no build
step.

## Install

```
/plugin install chime --marketplace paulmorrishill/ClaudeAnnoyanceReduction
```

Restart the Claude Code chats to load the MCP server. Then paste [claude-md/chime.md](../../claude-md/chime.md) into
your `CLAUDE.md`, so the agent knows when to call `notify_waiting`.

Check the sound and the voice from a terminal:

```
node <plugin folder>/server/cli.js --test
```

## How it works

```
chat A ─┐  stdio   ┌──────────────────┐  socket   ┌───────────────────────────────────────────────┐
chat B ─┼─────────►│ server/mcp.js    │──────────►│ server/daemon.js (one only)                   │
chat C ─┘          │ (one for each    │ one JSON  │  queue ─► paused? ─► at the computer? ─►      │
                   │  chat)           │ line each │  notification ─► chime ─► "<title> waiting"   │
                   └──────────────────┘ way       │  tray icon (Windows): count, pause, queue     │
                                                  └───────────────────────────────────────────────┘
```

1. Each chat starts its own MCP process (`server/mcp.js`). This process sends one JSON line to the daemon and returns
   at once. The socket is the named pipe `\\.\pipe\claude-chime-<user>` on Windows, and `<CHIME_DATA>/chime.sock` on
   macOS and Linux.
2. When no daemon answers, the MCP process starts `server/daemon.js`. The first daemon that listens on the socket
   wins; a second daemon exits. On Windows the daemon starts outside the job object of the chat
   (`CREATE_BREAKAWAY_FROM_JOB`), so it keeps running when that chat closes. On macOS and Linux the daemon starts in
   a new session.
3. The daemon keeps a first-in first-out queue. A second notice with the same title, before the first one plays,
   keeps the first place (`already_queued`).
4. The play loop takes the first notice and waits until:
   - the chime is not paused, and
   - you are at the computer. Idle time less than `CHIME_AFK_SECONDS` (default 120) means you are at the computer
     now. Idle time of `CHIME_AFK_SECONDS` or more means you are away: the daemon waits for new keyboard or mouse
     input.
5. The daemon shows the notification, plays the chime (`assets/chime.wav`, or `CHIME_WAV`), speaks "<title> waiting",
   then waits `CHIME_GAP_MS` before the next notice.
6. A notice older than `CHIME_MAX_AGE_MINUTES` (default 480) is dropped without sound.

A locked screen counts as away after `CHIME_AFK_SECONDS`, because the idle time grows while the screen is locked.

## What each operating system uses

| Need | Windows | macOS | Linux |
| --- | --- | --- | --- |
| Idle time | `GetLastInputInfo` | `ioreg` (`HIDIdleTime`) | `xprintidle` (X11), GNOME Mutter or KDE over D-Bus (`gdbus`) |
| Chime | `System.Media.SoundPlayer` | `afplay` | `paplay`, `pw-play` or `aplay` |
| Voice | `System.Speech` | `say` | `spd-say`, `espeak-ng` or `espeak` |
| Notification | tray balloon (a toast on Windows 11) | `osascript` | `notify-send` |
| Tray icon | yes | no | no |

On Windows one long-lived Windows PowerShell 5.1 process (`server/lib/platform/win32-helper.ps1`) owns the idle time,
the chime, the voice, the balloon and the tray icon. The daemon talks to it with JSON lines on stdin and stdout.

On Linux with no idle source, you count as present and notices play at once. `chime_status` then shows
`idle_source: "none"`. With no speech engine, the daemon plays the chime only and `chime_status` shows
`speech: "none"`.

The title of a notice is never part of a shell command. It goes to each program as one argument, on stdin, or in an
environment variable.

## Pause

While paused, notices keep queueing and nothing plays. On resume, the queue plays in order. The pause, with the end
time of a timed pause, is saved to `<CHIME_DATA>/state.json`, so a new daemon keeps it. The queue itself is not saved:
a daemon restart empties it.

- In a chat: `/chime pause`, `/chime pause 60`, `/chime resume`, `/chime status`.
- From a terminal: `node server/cli.js --pause 60`, `--resume`, `--status`.
- On Windows: the tray icon.

## Tray icon (Windows)

The daemon puts a bell icon in the Windows notification area:

- grey: nothing waits;
- amber with a number: chats wait;
- blue with two bars: paused.

Right-click menu: the queue (click a title to remove it), **Pause**, **Pause for 30 minutes / 1 hour / 2 hours**,
**Resume (play the queue)**, **Clear the queue**, **Test the chime**, **Open the log**, **Exit chime**.
Double-click the icon to pause or resume.

Windows hides new tray icons in the overflow menu (the `^` arrow). To keep the bell on the taskbar, drag it from the
overflow menu to the taskbar, or turn it on in Settings > Personalization > Taskbar > Other system tray icons.

macOS and Linux have no tray icon in this version. Use `/chime` or the command line.

## Tools

| Tool | What it does |
| --- | --- |
| `notify_waiting { title }` | Queues "<title> waiting". Returns `{ ok, result: queued \| already_queued, position, afk, paused }`. |
| `clear_waiting { title }` | Removes the notice of that title when it has not played yet. |
| `pause_chime { minutes? }` | Pauses for all chats. With `minutes`, resumes by itself after that time. |
| `resume_chime` | Resumes. The queue plays in order. |
| `chime_status` | `daemon_pid`, `idle_seconds`, `afk`, `paused`, `resume_at`, `queue`, `playing`, `idle_source`, `speech`, `notification`. |

A failed call returns `{ ok: false, error }`.

## Command line

```
node server/cli.js --notify "Auth service deploy"
node server/cli.js --clear "Auth service deploy"
node server/cli.js --pause 60        # minutes; leave out for no end
node server/cli.js --resume
node server/cli.js --status
node server/cli.js --test "Some text" # plays the notification, chime and voice here, with no daemon
```

## Settings (environment variables)

Set them in the `env` of the MCP entry, or in the environment of Claude Code. The MCP process that starts the daemon
gives its environment to the daemon, so the values apply from the next daemon start.

| Variable | Default | Meaning |
| --- | --- | --- |
| `CHIME_AFK_SECONDS` | `120` | Idle time after which you count as away. |
| `CHIME_BACK_SECONDS` | `2` | Input within this time counts as "back at the computer". |
| `CHIME_GAP_MS` | `1500` | Time between two notices. |
| `CHIME_MAX_AGE_MINUTES` | `480` | Notices older than this are dropped without sound. |
| `CHIME_WAV` | (none) | A `.wav` file to play in place of the built-in chime. |
| `CHIME_VOICE` | (default voice) | A voice name: a `System.Speech` voice on Windows, a `say -v` voice on macOS, a `spd-say -y` or `espeak -v` voice on Linux. |
| `CHIME_VOLUME` | `100` | Voice volume, 0 to 100. macOS `say` ignores it. |
| `CHIME_NOTIFY` | `1` | `0` turns off the desktop notification. |
| `CHIME_DATA` | see below | Folder for `daemon.log`, `state.json` and (macOS, Linux) `chime.sock`. |
| `CHIME_SOCKET` | see above | Socket path or pipe name. Change it only for a second, separate daemon. |

`CHIME_DATA` defaults: `%LOCALAPPDATA%\claude-chime` on Windows, `~/Library/Application Support/claude-chime` on
macOS, `${XDG_STATE_HOME:-~/.local/state}/claude-chime` on Linux.

## Security

- macOS and Linux: the data folder has mode `0700` and the socket has mode `0600`, so other local users cannot
  connect.
- Windows: Node creates the named pipe with the default security of a pipe. That default gives other local users read
  access only, and a client needs write access to send a request. Another local user can create a pipe with the same
  name first, while no daemon runs. On a computer that other people log in to, set `CHIME_SOCKET` to a name they
  cannot guess.

## Update and stop

A running daemon keeps the code of the version that started it. After a plugin update, stop the daemon (tray menu
**Exit chime** on Windows, or end the `daemon.js` process), then the next tool call starts the new version.

## Tests

```
node --test plugins/chime/test/*.test.js
```

The unit tests use a fake idle clock and a recording announcer. They play no sound and open no tray icon.
`scripts/make-chime.js` writes `assets/chime.wav`; a test checks that the committed file matches the script.
