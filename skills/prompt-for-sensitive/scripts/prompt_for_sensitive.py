#!/usr/bin/env python3
"""Pop a GUI window that asks a human for a sensitive value, then write it to disk.

The whole point: the secret is typed by the human into a native window and lands
ONLY on disk at the path the caller chose. It is NEVER printed to stdout/stderr,
so it never enters the calling agent's transcript/context. The agent gets back
just the path + a status line and can then feed the file to whatever needs it
(env var, `dotnet user-secrets`, a config write, etc.) without ever reading it.

No timeout: the window blocks in the tk mainloop until the human submits or
cancels. That is deliberate — a human may take a while to fetch a credential.

Usage:
    python prompt_for_sensitive.py --out C:\\path\\to\\secret.txt \\
        --prompt "Paste the Stripe live secret key" \\
        --title "Stripe key" \\
        --type password

The window also has an optional, visible "Message to the AI" box. Whatever the
human typed there is printed to stdout on Save or Cancel, so the caller gets
their note (e.g. "this is the staging key", "use the other account instead"). That box is NOT for secrets.

Multi-field mode (--field, repeatable): the window shows one labelled box per
field, and --out gets one JSON object {"name": "value", ...} in field order.
Field spec: NAME[:TYPE][=LABEL], e.g. --field "client_id:text=Client ID"
--field "client_secret:password=Client secret". TYPE defaults to --type.

Encrypted mode (--encrypt): --out becomes an AES-GCM vault file (see vault.py),
nothing is written in plaintext, and stdout carries one line
`PFS_TOKEN=pfs1.<id>.<key>`. Use the vault only through `pfs.py exec`.

Exit codes:
    0  value written to --out
    2  human cancelled / closed the window (nothing written; any message on stdout)
    3  bad arguments / could not write the file
"""
import argparse
import json
import os
import re
import sys

TYPES = ("password", "text", "multiline")
FIELD_NAME_RE = re.compile(r"[A-Za-z_][A-Za-z0-9_.-]*")


def parse_field(spec, default_type):
    """Parse NAME[:TYPE][=LABEL] into (name, type, label). Raises ValueError."""
    head, sep, label = spec.partition("=")
    name, _, ftype = head.partition(":")
    name, ftype = name.strip(), (ftype.strip() or default_type)
    if not FIELD_NAME_RE.fullmatch(name):
        raise ValueError(f"--field {spec!r}: name must match {FIELD_NAME_RE.pattern}")
    if ftype not in TYPES:
        raise ValueError(f"--field {spec!r}: type must be one of {', '.join(TYPES)}")
    return name, ftype, (label.strip() if sep and label.strip() else name)


def parse_fields(specs, default_type):
    fields = [parse_field(s, default_type) for s in specs]
    names = [f[0] for f in fields]
    dupes = sorted({n for n in names if names.count(n) > 1})
    if dupes:
        raise ValueError(f"--field names repeat: {', '.join(dupes)}")
    return fields


def build_parser():
    p = argparse.ArgumentParser(
        description="Prompt a human for a sensitive value and write it to disk (never to stdout)."
    )
    p.add_argument("--out", required=True,
                   help="File path to write the entered value to. Parent dirs are created.")
    p.add_argument("--prompt", default="Enter the sensitive value:",
                   help="Instruction shown above the input box. Say exactly what you want.")
    p.add_argument("--title", default="Sensitive input required",
                   help="Window title bar text.")
    p.add_argument("--type", choices=TYPES, default="password",
                   help="password = masked single line (default); text = visible single line; "
                        "multiline = visible text area (for keys/certs/JSON blobs). "
                        "With --field: the type of each field that names no type.")
    p.add_argument("--field", action="append", default=[], metavar="NAME[:TYPE][=LABEL]",
                   help="Repeatable. Ask for several values in one window, one labelled box each, "
                        "and write them to --out as one JSON object keyed by NAME.")
    p.add_argument("--allow-empty", action="store_true",
                   help="Permit submitting an empty value. Off by default so you don't get a blank secret.")
    p.add_argument("--newline", action="store_true",
                   help="Append a trailing newline to the file. Off by default — secrets usually must not have one.")
    p.add_argument("--encrypt", action="store_true",
                   help="Write an encrypted vault to --out and print PFS_TOKEN=... (see pfs.py).")
    p.add_argument("--ttl", default="12h",
                   help="With --encrypt: vault lifetime, e.g. 900, 30m, 12h, 2d. Default 12h.")
    p.add_argument("--label", default="",
                   help="With --encrypt: NON-secret description shown by `pfs.py list`.")
    return p


def write_secret(path, value, add_newline):
    parent = os.path.dirname(os.path.abspath(path))
    if parent:
        os.makedirs(parent, exist_ok=True)
    with open(path, "w", encoding="utf-8", newline="") as f:
        f.write(value + ("\n" if add_newline else ""))


def main():
    args = build_parser().parse_args()

    try:
        fields = parse_fields(args.field, args.type)
    except ValueError as e:
        sys.stderr.write(f"{e}\n")
        return 3
    multi = bool(fields)
    if not multi:
        fields = [("value", args.type, None)]

    if args.encrypt:
        sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
        import vault
        try:
            ttl_seconds = vault.parse_ttl(args.ttl)
            vault._crypto()  # fail before the human types anything
            vault.sweep()
        except vault.VaultError as e:
            sys.stderr.write(f"{e}\n")
            return 3

    try:
        import tkinter as tk
        from tkinter import ttk
    except Exception as e:  # pragma: no cover - tkinter missing
        sys.stderr.write(f"tkinter unavailable: {e}\n")
        return 3

    result = {"value": None, "submitted": False}

    root = tk.Tk()
    root.title(args.title)
    root.minsize(460, 0)
    # Pull the window to the front so the human actually notices it.
    root.attributes("-topmost", True)
    root.after(300, lambda: root.attributes("-topmost", False))
    root.lift()
    root.focus_force()

    frame = ttk.Frame(root, padding=16)
    frame.pack(fill="both", expand=True)

    ttk.Label(frame, text=args.prompt, wraplength=440, justify="left").pack(
        anchor="w", pady=(0, 10))

    error_var = tk.StringVar(value="")
    error_lbl = ttk.Label(frame, textvariable=error_var, foreground="#b00020")

    # One (name, label, widget, getter) per field. Single-value mode is one unlabelled field.
    inputs = []
    for i, (name, ftype, label) in enumerate(fields):
        if label is not None:
            ttk.Label(frame, text=label, wraplength=440, justify="left").pack(
                anchor="w", pady=(0 if i == 0 else 8, 2))
        if ftype == "multiline":
            widget = tk.Text(frame, width=54, height=8 if not multi else 5)
            widget.pack(fill="both", expand=True)
            getter = (lambda w=widget: w.get("1.0", "end-1c"))
        else:
            var = tk.StringVar()
            widget = ttk.Entry(frame, textvariable=var, show="*" if ftype == "password" else "",
                               width=54)
            widget.pack(fill="x")
            getter = var.get
        widget._pfs_field = name  # lets tests find the value widgets
        inputs.append((name, label or name, widget, getter, ftype))

    inputs[0][2].focus_set()

    ttk.Label(frame, text="Message to the AI (optional, sent on Save or Cancel; NOT for secrets):",
              wraplength=440, justify="left").pack(anchor="w", pady=(12, 4))
    feedback = tk.Text(frame, width=54, height=3)
    feedback.pack(fill="x")

    def submit(event=None):
        values = {name: getter() for name, _, _, getter, _ in inputs}
        empty = [label for name, label, _, _, _ in inputs if not values[name]]
        if empty and not args.allow_empty:
            what = "Value is empty" if not multi else "Empty: " + ", ".join(empty)
            error_var.set(f"{what} — type something, or the caller passed --allow-empty to permit blank.")
            error_lbl.pack(anchor="w", pady=(8, 0))
            return
        if multi:
            result["value"] = json.dumps(values, ensure_ascii=False)
            result["names"] = list(values)
        else:
            result["value"] = values["value"]
        result["submitted"] = True
        result["message"] = feedback.get("1.0", "end-1c").strip()
        root.destroy()

    def cancel(event=None):
        result["submitted"] = False
        result["message"] = feedback.get("1.0", "end-1c").strip()
        root.destroy()

    btns = ttk.Frame(frame)
    btns.pack(fill="x", pady=(12, 0))
    ttk.Button(btns, text="Cancel", command=cancel).pack(side="right")
    ttk.Button(btns, text="Save", command=submit).pack(side="right", padx=(0, 8))

    # Ctrl+Enter submits from any value widget. Enter in a single-line box moves to the
    # next box, or submits from the last one; Enter in a multiline box adds a newline.
    # Bound on the value widgets only, so Enter in the message box adds a newline.
    for i, (_, _, widget, _, ftype) in enumerate(inputs):
        widget.bind("<Control-Return>", lambda e: (submit(), "break")[1])
        if ftype != "multiline":
            if i + 1 < len(inputs):
                nxt = inputs[i + 1][2]
                widget.bind("<Return>", lambda e, n=nxt: (n.focus_set(), "break")[1])
            else:
                widget.bind("<Return>", submit)
    root.bind("<Escape>", cancel)
    root.protocol("WM_DELETE_WINDOW", cancel)

    root.mainloop()

    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

    def emit_message():
        message = result.get("message")
        if message:
            sys.stdout.write(f"MESSAGE FROM USER: {message}\n")

    if not result["submitted"]:
        sys.stderr.write("Cancelled — no value written.\n")
        emit_message()
        return 2

    names = result.get("names")
    shape = f"JSON object with {len(names)} fields ({', '.join(names)}), " if names else ""

    if args.encrypt:
        value = result["value"] + ("\n" if args.newline else "")
        try:
            vid, token, expires_at = vault.create_vault(value, args.out, ttl_seconds, args.label)
        except Exception as e:
            sys.stderr.write(f"Failed to write vault {args.out}: {e}\n")
            emit_message()
            return 3
        sys.stdout.write(f"OK: vault {vid} ({shape}{len(value)} chars) at {os.path.abspath(args.out)}, "
                         f"expires {vault._iso(expires_at)}\n")
        sys.stdout.write(f"PFS_TOKEN={token}\n")
        emit_message()
        return 0

    try:
        write_secret(args.out, result["value"], args.newline)
    except Exception as e:
        sys.stderr.write(f"Failed to write {args.out}: {e}\n")
        emit_message()
        return 3

    # Confirmation ONLY — never echo the value.
    length = len(result["value"])
    sys.stdout.write(f"OK: wrote {shape}{length} chars to {os.path.abspath(args.out)}\n")
    emit_message()
    return 0


if __name__ == "__main__":
    sys.exit(main())
