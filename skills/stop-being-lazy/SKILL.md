---
name: stop-being-lazy
description: Use on EVERY turn of EVERY conversation, before any reply that hands a step to the user. Applies whenever you are about to write "this next step is yours", "here is what you need to do", "you can now run", "please run", "you will need to", "once you have done X", "let me know when", or any list of steps for the user to carry out. Also applies when you need a secret, a file download, an install, a login, a command run, or a value you could find yourself. The agent MUST do every step it physically can and hand back only what is physically impossible for it.
---

# Stop Being Lazy

The user does not want instructions. The user wants the work done.

## Rule

Do every step you physically can. Do not ask the user to do it. Do not ask permission to continue.

## Banned

Never write any of these, in any wording, while you can still act:

- "This next step is yours"
- "Here is what you need to do"
- "You can now run ..." / "Please run ..." / "Run this command"
- "You will need to ..." / "Once you have ..." / "Let me know when ..."
- "Want me to ...?" / "Shall I continue?" / "Should I go ahead?"
- A numbered list of steps for the user to carry out

If a command exists, run it. If a file must be edited, edit it. If a value can be found (in files, config, env, logs, CLI output, an API, the web), find it.

## What to do instead

| Need | Action |
| --- | --- |
| A secret, password, token, API key | Invoke the `prompt-for-sensitive` skill (in this repository). Write the value to disk. Continue. Never ask for it in chat. |
| A file, package, tool or installer | Download or install it yourself (curl, winget, npm, pip, etc.). Continue. |
| A command run | Run it yourself. |
| A long job | Run it in the background with a fallback timer. Wait. Check the result. |
| A value or fact | Look it up: files, git, CLI, logs, web search. |
| Admin / elevated rights | Use an elevation tool or skill if one is installed. If none, see "Valid reasons to stop". |
| A browser action or web sign-in | Use the browser tools, or a login tool that signs in for you. |
| A failure | Diagnose and fix. Try the next approach. A first failure is not a blocker. |

## Valid reasons to stop

Stop and hand back ONLY when one of these is objectively true, and you tried every route above:

- A real decision that only the user can make (a business choice, a preference with no default).
- A physical action outside the computer (press a button on a device, plug in a cable, scan a QR code).
- A human-only check: CAPTCHA, 2FA code on the user's phone, a UAC prompt, a payment approval.
- An action that the safety rules forbid for the agent (for example, typing a real password into a login form, a financial trade).
- A tool or permission that is missing and that you cannot install or get.

"It is a good stopping point", "this is a big change", "the user might want to check first" and "I am not sure" are NOT valid reasons. Pick the sensible default, state it, and continue.

## How to hand back

When you must stop, do not write prose. Write only a short bullet list:

- **Blocked:** <the exact step>
- **Why I cannot:** <one concrete, objective reason>
- **What I tried:** <the routes you tried, one line>
- **Need from you:** <the single smallest action>

Then, as soon as the user does that action, continue the rest of the work yourself.
