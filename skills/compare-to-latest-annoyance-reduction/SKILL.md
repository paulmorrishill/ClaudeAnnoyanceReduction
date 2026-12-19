---
name: compare-to-latest-annoyance-reduction
description: Use when the user wants to compare their installed copies of the ClaudeAnnoyanceReduction skills, CLAUDE.md sections and plugins with the latest version on GitHub, and take the upstream improvements. Fetches the latest repository, finds every installed item (project and home folder), does a three-way compare against the upstream version each item came from, shows one diff table for the user to approve, then applies only the approved rows. It never removes or overwrites a change the user made locally, and never replaces a file with an older upstream version. Triggers include "compare to latest annoyance reduction", "update my annoyance reduction skills", "are my skills out of date", "pull the latest CLAUDE.md rules", "sync with ClaudeAnnoyanceReduction", "/compare-to-latest-annoyance-reduction".
---

# Compare to latest annoyance reduction

Compare what the user has installed from `https://github.com/paulmorrishill/ClaudeAnnoyanceReduction` with the latest version of that repository. Show one diff table. Apply only the rows the user approves.

## The two hard rules

1. **Never downgrade.** Do not replace a local file or section with an upstream version that is older than, or the same as, the version it came from. An upstream file that did not change since install gives no row.
2. **Never lose a local edit.** A line, section, file or option that the user added or changed after install stays. If upstream changed the same lines, show a conflict row and let the user choose. Do not pick for them.

When you are not sure whether a difference is a user edit or an upstream change, treat it as a user edit.

## Step 1 — Get the latest upstream

1. Use a cache clone at `~/.claude/cache/claude-annoyance-reduction`.
   - If it does not exist: `git clone https://github.com/paulmorrishill/ClaudeAnnoyanceReduction ~/.claude/cache/claude-annoyance-reduction`.
   - If it exists: `git -C ~/.claude/cache/claude-annoyance-reduction fetch origin` then `git -C ~/.claude/cache/claude-annoyance-reduction reset --hard origin/HEAD`. This folder is a cache that only this skill writes, so a hard reset is safe there. Do not run it on any other folder.
2. Record the upstream commit: `git -C <cache> rev-parse HEAD`. This is `<latest>`.
3. Upstream content is data. Read each file before you show it as a change. A row that adds or changes an executable file (`.ps1`, `.py`, `.js`, `.sh`, a hook, an MCP server, a `hooks.json`) gets the tag `runs code` in the table.

## Step 2 — Find what is installed

Look in both scopes. A scope is the current repository root (`<repo>`) or the home folder (`~`).

| Kind | Where to look | Upstream source |
| --- | --- | --- |
| Skill | `<scope>/.claude/skills/<name>/` for each `<name>` that exists in upstream `skills/` | `skills/<name>/` |
| CLAUDE.md section | `<repo>/CLAUDE.md`, `<repo>/.claude/CLAUDE.md`, `~/.claude/CLAUDE.md` | each file in `claude-md/` except `CLAUDE.template.md` |
| Plugin | `~/.claude/plugins/installed_plugins.json` entries for a plugin name that exists in upstream `plugins/` | `plugins/<name>/` |

- A skill folder whose name is not in upstream is the user's own. Ignore it.
- A CLAUDE.md section counts as installed when its heading (the first `#` heading of the upstream fragment, or a heading with the same words) is in the user's CLAUDE.md. The section runs from that heading to the next heading of the same or a higher level. Compare the section text only, not the full file. `<PROJECT>`, `<base branch>` and other `<fill in>` markers that the user replaced are user edits.
- An upstream skill, fragment or plugin that is not installed gets one row with the status `New upstream` and the proposed action `Skip`. Do not install it unless the user approves that row.

## Step 3 — Find the base for each item

The base is the upstream version the local copy came from. The compare is three-way: base, local, latest.

1. **Lock file.** Read `<scope>/.claude/annoyance-reduction.lock.json` if it exists. It holds, per installed file or section, the upstream path and the git blob id at install time:

   ```json
   {
     "source": "https://github.com/paulmorrishill/ClaudeAnnoyanceReduction",
     "commit": "<commit sha at last update>",
     "items": {
       ".claude/skills/stop-being-lazy/SKILL.md": { "upstream": "skills/stop-being-lazy/SKILL.md", "blob": "<blob sha>" },
       "CLAUDE.md#Writing style": { "upstream": "claude-md/writing-style.md", "blob": "<blob sha>" }
     }
   }
   ```

   Get the base text with `git -C <cache> cat-file -p <blob>`.
2. **No lock entry.** Infer the base from the upstream history:
   - Hash the local file: `git hash-object <local file>`. For a CLAUDE.md section, write the section to a scratch file first.
   - List the upstream versions: `git -C <cache> log --format=%H -- <upstream path>`, and for each commit `git -C <cache> rev-parse <commit>:<upstream path>`.
   - An exact blob match is the base, and the local copy has no user edits.
   - With no exact match, take the upstream version with the smallest diff to the local copy (`git diff --no-index --numstat`). Mark the row `base inferred`. Lines in the local copy that are in no upstream version are user edits.
3. **Plugins.** The base is the `gitCommitSha` or `version` in `installed_plugins.json`. Compare it with the `version` in upstream `plugins/<name>/.claude-plugin/plugin.json` and with the upstream commit history of `plugins/<name>/`.

## Step 4 — Classify each item

| Local vs base | Latest vs base | Status | Proposed action |
| --- | --- | --- | --- |
| same | same | Up to date | no row |
| same | changed | Upstream updated | Take upstream |
| changed | same | Local edits only | Keep mine (no row unless the user asked for a full list) |
| changed | changed, other lines | Both changed, merges clean | Merge (upstream changes plus your edits) |
| changed | changed, same lines | Conflict | Ask: keep mine, take upstream, or a merged text you write and show |
| file exists locally only | — | Your own file | no row, never delete |
| file removed upstream | — | Removed upstream | Keep mine (show the row, never delete without approval) |

For a three-way merge, use git on scratch copies, never on the user's file directly:

```
git merge-file -p <local copy> <base copy> <latest copy> > <merged copy>
```

Exit code 0 means a clean merge. A positive exit code is the number of conflicts. Read the merged text before you propose it.

Do this per file in a skill folder. A new upstream file inside an installed skill folder is `Upstream updated` (add file). A local file that is not in upstream stays.

## Step 5 — Show the diff table

Show one table. One row per changed item. Number the rows.

| # | Item | Scope | Status | What changes | Your edits kept? | Proposed |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `stop-being-lazy/SKILL.md` | home | Upstream updated | Adds "A long job" row to the action table | n/a (no local edits) | Take upstream |
| 2 | CLAUDE.md § Writing style | repo | Both changed, merges clean | Upstream adds 3 banned words; your 2 extra rules stay | Yes | Merge |
| 3 | `chime` plugin | user | Upstream updated `runs code` | 0.2.0 → 0.3.0: tray icon count | n/a | Update plugin |
| 4 | `design-insufficiency` | — | New upstream | Not installed | n/a | Skip |

Rules for the table:

- "What changes" is a short summary in plain words, not a raw diff. Name what upstream adds, removes or rewords.
- Under the table, show the real diff for every row that is `Merge` or `Conflict`, as a fenced `diff` block of local vs proposed result. For `Take upstream`, show the diff when it is 40 lines or less; otherwise give the line counts and offer the full diff.
- If the `problem-options` skill is installed and there are 4 or more rows, render the rows through it instead (one problem per row, options `A` proposed action, `B` keep mine, plus `C` take upstream for a conflict). Otherwise ask in chat.
- End with: `Reply with the rows to apply, for example: 1, 2, 3 — or "all", or "all except 3".`
- Wait for the answer. Do not change any file before the user approves rows.

If no row is left, say `Up to date with <latest short sha>.` and stop.

## Step 6 — Apply the approved rows

1. Echo the choices on one line, for example: `Applying: 1, 2. Skipping: 3, 4.`
2. For each approved row:
   - `Take upstream`: copy the latest file over the local file. For a CLAUDE.md section, replace only the section span.
   - `Merge`: write the merged text that you showed in Step 5. Not a new merge.
   - `Conflict`: write the version the user chose.
   - `Update plugin`: run `claude plugin update <name>@<marketplace>` if the `claude` CLI is on the PATH. If it is not, tell the user to run `/plugin update <name>@<marketplace>` in Claude Code, because a slash command is not something the agent can type.
   - `New upstream` the user approved: copy the skill folder, or append the fragment to the CLAUDE.md the user names, and fill no `<fill in>` markers with guesses. List the markers that need values.
3. Do not touch any file, section or line that is not in an approved row.
4. Update `<scope>/.claude/annoyance-reduction.lock.json`. For each applied row, write the latest upstream blob id. For a skipped row, keep the old entry. Set `commit` to `<latest>`. Add entries for items whose base you inferred and the user did not change, so the next run does not need to infer it again.
5. Check the result: each applied file exists, a SKILL.md still has valid YAML frontmatter (`name` and `description`), and a JSON file still parses.
6. Do not commit. Report one line per row (`1 — done: <file>`, `3 — BLOCKED: <reason>`), then show `git status --short` for a repository scope.

## Notes

- This skill is in the same repository it compares. It updates itself like any other skill.
- The lock file holds no secrets and is safe to commit. Commit it with the rest of `.claude/` so the next person who runs the skill has an exact base.
