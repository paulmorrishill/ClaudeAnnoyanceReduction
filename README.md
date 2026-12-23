# ClaudeAnnoyanceReduction

Shared, project-neutral Claude Code instructions and skills. Everything here is generic: no repository, product or stack names, no internal paths. Copy a file into your own repo and fill in the `<fill in>` markers.

Three kinds of thing live here:

- **`claude-md/`** — text to paste into your repo's `CLAUDE.md`. It changes how the agent *writes and behaves*.
- **`skills/`** — full skills to copy into `.claude/skills/`. They change what the agent *can do*.
- **`plugins/`** — Claude Code plugins you install with one command. They change the Claude app itself.

---

## claude-md/

| File | What it removes |
|---|---|
| [CLAUDE.template.md](claude-md/CLAUDE.template.md) | Everything below, combined into one ready-to-edit `CLAUDE.md`. Start here. |
| [start-of-work-branch-rule.md](claude-md/start-of-work-branch-rule.md) | Work done on a stale or wrong branch. A read-only request states which tree it is reading and warns if that tree is stale, without asking anything. A write request asks one fixed five-option working-tree question through the interface's question control, before any code. |
| [writing-style.md](claude-md/writing-style.md) | Vague words, self-narration, apology, flattery, "landed", "wedged", editorialising. Simplified Technical English plus a fixed banned-word list. |
| [working-discipline.md](claude-md/working-discipline.md) | Invented time estimates, mid-task stops, schema hacks around migration errors, "✅ passing" over a red build. |
| [background-task-monitoring.md](claude-md/background-task-monitoring.md) | Waiting forever on a background job whose completion notification never arrived. |
| [conversation-tags.md](claude-md/conversation-tags.md) | Not knowing which conversation waits on you, or how a task ended. The agent sets a 🟡 waiting, 🟢 done or 🔴 failed badge on the conversation title. Needs the `conversation-tags` plugin. |
| [chime.md](claude-md/chime.md) | Missing that a chat waits for you while you work in another window. The agent calls `notify_waiting` when a turn ends with a question for you. Needs the `chime` plugin. |

### Install

Copy [claude-md/CLAUDE.template.md](claude-md/CLAUDE.template.md) to your repo root as `CLAUDE.md`, replace `<PROJECT>` and `<base branch>`, then fill the "Stack rules" and "Skills" sections with your own documents. Or paste the individual files into a `CLAUDE.md` you already have.

The writing rules stack with terseness modes: terseness controls how many words, these rules control which words.

---

## skills/

Copy a skill directory into `.claude/skills/` in your repo. Each has a `SKILL.md` with frontmatter, supporting reference files, and (where it fans out) a workflow script template.

| Skill | Question it answers |
|---|---|
| [adversarial-bug-hunt](skills/adversarial-bug-hunt/) | *What is latently broken here?* One Hunter subagent per bug class (concurrency, non-determinism, date-time, transactions, N+1, error handling, auth/tenant, front-end async, contracts, resource leaks) → a Skeptic that tries to disprove each finding → a Referee that gives the binding verdict. Reports; never fixes. |
| [e2e-coverage-validation](skills/e2e-coverage-validation/) | *Is this feature actually covered?* Enumerates every branch, error value, permission path and UI state (mutation-test style), enumerates every real test, joins them, and ranks the gaps. A second agent derives the expected scenarios with the code withheld, to catch paths the code forgot. Read-only audit. |
| [design-insufficiency](skills/design-insufficiency/) | *Can a real person use this?* Three tracks — a static usability-smell scan keyed to Nielsen's heuristics, a handicapped-persona cognitive walkthrough, and an archetype capability-completeness diff — then Skeptic → Referee, cross-linked. Reports as a severity-banded list you reply to by ID. |
| [prompt-for-sensitive](skills/prompt-for-sensitive/) | *How does the agent get a secret without seeing it?* A native window takes the value from the human. Plain mode writes it to a file the agent names. Repeat `--field` to ask for several values in one window and get one JSON object. `--encrypt` writes an AES-GCM vault and prints only a token; scripts then use the value through `pfs.py exec` (env var or stdin, output masked). The key is split between the token and a DPAPI-protected machine half, the vault expires, and an hourly sweep shreds expired vaults. Python + tkinter + `cryptography`. |
| [stop-being-lazy](skills/stop-being-lazy/) | *Why is the agent telling me to do it?* Bans "this next step is yours", "here is what you need to do", "please run…" and "want me to…?". The agent runs the command, downloads the file, gets secrets through `prompt-for-sensitive`, and fixes failures itself. It stops only for an objective blocker (a decision only you can make, a physical action, a CAPTCHA or 2FA code, a safety rule, a tool it cannot get), and then hands back four bullets: blocked step, why, what it tried, the one action it needs. User-invoked only (`disable-model-invocation: true`): type `/stop-being-lazy` and it applies for the rest of the conversation. Install it in `~/.claude/skills/` so it is there in every project. |
| [autonomous-mode](skills/autonomous-mode/) | *Can I leave the agent alone until the job is done?* One set of questions at the start, then a no-questions fix-and-verify loop until the target state is green. Each background job gets a backup wakeup. A stuck item goes to a fresh debugging subagent. Code reaches the integration branch only through a reviewed pull request, which the agent merges itself, and never goes to production. Separate subagents check the diff, the result and every deliverable, then you get a chat report and one self-contained HTML handover page. Say "autonomous mode" or "I'm going offline". Install it in `~/.claude/skills/`: the skill refers to its own files at that path. |
| [problem-options](skills/problem-options/) | *What should we do about each of these?* Turns a list of problems into numbered cards with lettered options, as many as each problem needs, on one self-contained HTML page. You click the options, add notes or mark up the images, and paste back a short code such as `1B, 2A, 3 skip`. The agent then does the chosen options. Windows uses `render.ps1`; macOS and Linux use `render.py` (Python 3.8 or later, no packages). |
| [compare-to-latest-annoyance-reduction](skills/compare-to-latest-annoyance-reduction/) | *Is my copy of this repository out of date?* Fetches the latest version of this repository, finds every installed skill, CLAUDE.md section and plugin (project and home folder), and does a three-way compare against the upstream version each one came from. Shows one numbered diff table to approve, then applies only the approved rows. It never downgrades a file and never removes a change you made locally: an edit on the same lines as an upstream change is a conflict row for you to decide. Writes `.claude/annoyance-reduction.lock.json` so the next run knows the exact base. Install it in `~/.claude/skills/`. |

The first three share the same design: **fan out narrowly, then try to disprove.** One agent hunting everything latches onto the first problem class it sees and shares the blind spots of whatever model wrote the code. One agent per class, then an adversarial pass, then an independent verdict, removes both.

### Making them yours

The skills are stack-neutral, so they are honest but blunt out of the box. Each has a short setup section naming what to fill in — the design system, the API contract shape, where the tests live, the framework's template syntax, your real hotspots. Ten minutes of that is the difference between generic advice and findings anchored to `file:line`.

---

## plugins/

Install from this repository's marketplace:

```
/plugin install <plugin> --marketplace paulmorrishill/ClaudeAnnoyanceReduction
```

| Plugin | What it removes |
|---|---|
| [conversation-tags](plugins/conversation-tags/) | Losing track of which conversation waits on you. `/tag waiting` (or any emoji) puts a 🟡 badge on the conversation title in the desktop sidebar; `/tags` lists every tagged conversation. Claude can set and clear the tag itself through `set_tag` / `clear_tag`, for example when it leaves a draft for you to approve. |
| [chime](plugins/chime/) | Missing that a chat waits for you. One daemon for all chats queues the notices, waits until you are at the computer and the chime is not paused, then shows a desktop notification, plays a chime and speaks "<chat name> waiting", one notice at a time. Windows, macOS and Linux; Node.js 18 or later, no npm packages. A tray icon on Windows shows the count and pauses the chime; `/chime pause [minutes]`, `/chime resume` and `/chime status` work everywhere. |

---

## Licence

MIT. See [LICENSE](LICENSE).
