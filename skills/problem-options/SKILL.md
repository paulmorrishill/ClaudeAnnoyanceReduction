---
name: problem-options
description: Use when the user gives a list of problems, issues, findings, review comments or questions and wants each one turned into numbered problems with lettered solution options, so the user can answer in short codes such as "1B, 2A, 3C". Renders a standard HTML page (one card per problem, clickable options, recommended option in green, a reply bar that builds the codes) from a JSON file through render.ps1 (Windows) or render.py (macOS, Linux). Triggers include "give me options for each", "problems and solutions", "list with options I can pick from", "number them so I can reply 1A 2B", "options list", "/problem-options", or a pasted list of problems with "what should we do about these". Also covers the second step, where the user replies with codes and the agent carries out the chosen options. Not for a single yes/no question.
---

# Problem options — numbered problems, lettered solutions

Turn a list of problems into one numbered list. Each problem gets lettered solution options, as many as it needs. The user answers with short codes (`1B, 2A, 3C`). Then the agent does the chosen options.

## Step 1 — Read and research each problem

1. Split the input into separate problems. One problem per number. Merge two items that are the same problem. Split one item that holds two problems.
2. For each problem that names code, a file, a screen, a ticket or data, read the real source before you write options. Do not invent options from the problem text alone.
3. Write down what you checked. Use `FACT:` for checked facts and `UNKNOWN:` for things you did not check.

## Step 2 — Write the JSON, then render the HTML page

The output is a standard HTML page, not a wall of chat text. The page shows one card per problem, one row per option, a green badge on the recommended option, embedded images, and a reply bar that builds the code string (`1B, 2A, 3 skip`) with a Copy button.

Files in this skill folder:

| File | Purpose |
| --- | --- |
| `template.html` | The fixed page. Do not edit it per run. It holds the `/*__PROBLEM_DATA__*/` placeholder. |
| `render.ps1` | Reads the JSON, checks its shape, embeds the images, writes every card as plain HTML into the template, writes the `.html`, and opens it. The page reads correctly with scripts off; the template script adds the clicks, the reply bar and the image viewer. |
| `render.py` | The same script for macOS and Linux. Needs Python 3.8 or later, and no packages. The same JSON gives the same page. |
| `test_render.py` | Tests `render.py`, and compares it with `render.ps1` when PowerShell is present. Run it after a change to either script. |
| `example.json` | A complete example of the JSON shape, with images. |
| `example-screen.svg` | The image that `example.json` embeds. |

1. Write the JSON file to `.claude/problem-options-out/<short-name>.json` under the working directory. Create the folder if it does not exist. Make sure git ignores the folder: if it does not, add `.claude/problem-options-out/` to `.gitignore`. WARNING: do not write the file to the scratchpad or the system temp folder (`%TEMP%`, `/tmp`). The built-in browser runs page scripts only for files inside the project folder; outside it, the page shows as a static snapshot with no clicks and no reply bar. Use this shape:

   ```json
   {
     "id": "optional-page-id",
     "title": "Short title of the review or list",
     "context": "Optional one-line context",
     "generated": "2026-12-03",
     "problems": [
       {
         "id": "short-stable-id",
         "title": "What is wrong, one line",
         "detail": "Optional: why it matters, one or two sentences",
         "where": ["path/to/file.cs:41", "another/file.ts:88"],
         "images": [{ "src": "screens/problem-1.png", "caption": "Optional caption" }],
         "options": [
           { "action": "Verb-first action, one sentence", "tradeoff": "Effect or trade-off, a few words",
             "images": ["mockups/option-a.png"] },
           { "action": "...", "tradeoff": "..." }
         ],
         "recommended": "A"
       }
     ]
   }
   ```

2. Run the render script for the operating system. The paths below are for a skill in the project; for a skill in the home folder, use `~/.claude/skills/`.

   Windows:

   ```powershell
   & .claude\skills\problem-options\render.ps1 -Json .claude\problem-options-out\<short-name>.json
   ```

   macOS and Linux:

   ```bash
   python3 .claude/skills/problem-options/render.py .claude/problem-options-out/<short-name>.json
   ```

   The script writes `<short-name>.html` next to the JSON and opens it in the default browser. Add `-NoOpen` (`--no-open` for `render.py`) to skip the browser, and `-Out <path>` (`--out <path>`) to choose the output path. On a machine with no desktop, `render.py` writes the file and says that no browser opened. The script stops with a list of errors when the JSON is wrong (no problems, a problem with no options, a `recommended` letter that does not exist, an `id` with other characters, or a repeated `id`).
3. Send the HTML file to the user with `SendUserFile` (`display: "render"`), so the user can see it on another device too.
4. In chat, write only: the path of the HTML file as a markdown link, the number of problems, and the line `Reply with codes, for example: 1B, 2A, 3C. "rec" takes every recommended option.` Do not repeat the list as text.

Rules for the content:

- Problems are numbered by their order in the array. Keep one problem per entry. Never nest problems.
- Give each problem a short, stable `id`: 2 to 4 words in kebab case that name the problem, for example `invoice-paging`. Use letters, digits, `.`, `_` and `-` only, 60 characters at most, and each `id` once. Keep the same `id` when you render a changed version of the same list. The page shows the `id` on the card, and the reply names it. A problem with no `id` gets one made from its title.
- The page id (top-level `id`, optional) is the key for saved choices. With no `id`, the render script makes one from the title and the problem ids.
- Give each problem as many options as it has real solutions. There is no limit. Do not drop a real option to keep the list short, and do not invent one to make it longer. Letters are `A`, `B`, `C` by order, then `AA`, `AB` after `Z`; leave `letter` out.
- Start each `action` with a verb: "Add a null check in `GetInvoiceTotal`", not "Null check". Text in backticks shows as code.
- Keep each `tradeoff` to a few words.
- Every card has an "Other, or a note" box under its options. The user types an own option there, or a note on the option they chose. Do not add an "Other" option to the JSON.
- Include a "Leave as is" option only when leaving the problem is a sensible choice.
- Include a "Need more information" option only when you cannot choose without a fact from the user. Say which fact in the `action`.
- Give one `recommended` letter per problem. The page shows a green "Recommended" badge at the top left of that option. Do not add a reason line.
- Put every file reference in `where` as a repo-relative `path:line`.

Rules for images:

- A problem and an option can each hold `images`. Each entry is `{ "src": "...", "caption": "..." }` or a plain `src` string. `caption` is optional.
- Use images that show the problem or the result of an option: a screenshot of the bug, a mock-up of the fix, a rendered diagram.
- A local `src` is a path to a png, jpg, gif, webp or svg file, absolute or relative to the JSON file. The render script embeds each local file as a `data:` URI, so the HTML stays one self-contained file that works on another device. The limit is 8 MB a file.
- An `https:` or `data:` src stays as it is. An `https:` image needs network access when the page opens, so prefer a local file.
- The page shows each image as a thumbnail. A click on the thumbnail opens the image viewer; a click on an option image does not select the option.
- The viewer has zoom (buttons, mouse wheel at the cursor, pinch), drag to move, double-click for fit or 100%, rotate, and previous / next over every image on the page. The keys are `+`, `-`, `0` (fit), `1` (100%), `R`, the arrow keys and `Esc`.
- The page saves the user's choices, typed text and annotations in the browser (`localStorage`, plus a copy in `window.name` for a page where `localStorage` is blocked, such as the built-in browser). When the page opens again, a yellow notice says the choices were restored, with a Clear button. The saved choices are keyed by the page id and the problem ids.
- The user can annotate an image in the viewer: `Box` (drag) or `Point` (click), each with an optional note. The page writes the annotations into the reply text as image pixel coordinates (origin top left), after the codes. The page saves no image and changes no file.
- The render script stops with an error when an image file does not exist, has an unknown type, or is larger than 8 MB.
- WARNING: an embedded screenshot carries every value on the screen into the HTML file. Do not use a screenshot that shows real personal data (Production names, emails, addresses). Use test data or crop the image.

## Step 3 — Read the reply

Accept these reply shapes:

| Reply | Meaning |
| --- | --- |
| `1B, 2A, 3C` or `1b 2a 3c` | One option per problem. |
| `1B+C` | Do options B and C of problem 1. |
| `rec` or `all rec` | Take every `Recommended:` option. |
| `rec except 2C` | Take every recommended option, but use C for problem 2. |
| `3 skip` or `3-` | Do nothing for problem 3. |
| `2: <free text>` | The user's own solution for problem 2. Use the free text. |
| `2 other` | The user typed an own option for problem 2 in the page. The text is in the `Notes and other options:` block. |
| `2B +note` | Do option B of problem 2, changed by the note in the `Notes and other options:` block. |

- A problem the reply does not name gets no action. List the skipped numbers in the report.
- The reply can end with an annotation block that the page wrote. Example:

  ```
  1A, 2B
  IDs: 1=invoice-paging, 2=reminder-subject
  Annotations (image pixels, origin top left):
  - Problem 1 [invoice-paging] option A image 1 "Same list with 50 rows per page (mock-up)" (640x300):
    1. box x=210 y=115 w=221 h=117 — this header is wrong
    2. point x=320 y=236
  ```

  The page writes typed text in its own block, one line per problem, after the `IDs:` line:

  ```
  1A +note, 2 other
  IDs: 1=invoice-paging, 2=reminder-subject
  Notes and other options:
  - 1 [invoice-paging] note on A: page size 100 not 50
  - 2 [reminder-subject] other: Use a fixed subject line from config
  ```

  `note on A` means: do option A, and apply the note to it. If the note conflicts with option A, ask about that problem only. `other` means: no listed option; the text is the user's own option. Plan it as a new option and do it, or ask when it is not clear enough to act on.
  The `IDs:` line maps each answered number to its problem `id`. If the number and the `id` do not match the JSON (the list changed after the user opened it), trust the `id`, and say so in the report. Each annotation line names the image by problem number and `[id]`, option letter and image number (the order in that problem's or option's `images` list). Find that image in the JSON. Read the source image file, and look at the region the coordinates name, before you act on the note. A box is `x, y` (top left corner) plus `w, h`. A point is `x, y`. Treat each annotation as part of the user's choice for that problem.
- If a code does not exist (for example `4D` when problem 4 has only A to C), ask about that code only. Do the other codes.
- If two chosen options conflict, ask about that pair only. Do the other codes.

## Step 4 — Do the chosen options

1. Echo the choices as one line, for example: `Doing: 1B, 2A, 3 skip, 4C.`
2. Do each chosen option in number order. Follow the governing skill or guide for the kind of work (code change, tracker issue, doc change).
3. Report one line per problem: `1B — done: <what changed, file:line>`, or `2A — BLOCKED: <reason>`.
4. Follow the repository's own end-of-turn rules, if it has any (for example a git status note required by `CLAUDE.md`).

## Example

`example.json` in this folder holds three problems. Render it to see the page:

```powershell
& .claude\skills\problem-options\render.ps1 -Json .claude\skills\problem-options\example.json -Out $env:TEMP\problem-options-example.html
```

```bash
python3 .claude/skills/problem-options/render.py .claude/skills/problem-options/example.json --out /tmp/problem-options-example.html
```
