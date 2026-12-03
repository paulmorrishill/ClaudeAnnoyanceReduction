#!/usr/bin/env python3
"""Renders a problem-options JSON file into the standard HTML page.

The macOS and Linux version of render.ps1. It also runs on Windows.
Needs Python 3.8 or later, and no packages.

Keep this file and render.ps1 in step: the same JSON must give the same page.
test_render.py compares the two.

Usage: python3 render.py options.json [--out page.html] [--no-open]
"""
import argparse
import base64
import hashlib
import html
import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

PLACEHOLDER = "/*__PROBLEM_DATA__*/"
MIME_TYPES = {
    ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
    ".gif": "image/gif", ".webp": "image/webp", ".svg": "image/svg+xml",
}
MAX_IMAGE_BYTES = 8 * 1024 * 1024


class RenderError(Exception):
    pass


def text(value):
    return "" if value is None else str(value)


def as_list(value):
    if value is None:
        return []
    return value if isinstance(value, list) else [value]


def esc(value):
    return html.escape(text(value), quote=True)


def rich(value):
    """Encodes the text; `backtick` spans become <code>."""
    out = []
    for part in re.split(r"(`[^`]+`)", text(value)):
        if len(part) > 1 and part.startswith("`") and part.endswith("`"):
            out.append("<code>" + esc(part[1:-1]) + "</code>")
        else:
            out.append(esc(part))
    return "".join(out)


def slug(value):
    s = re.sub(r"[^a-z0-9]+", "-", value.lower()).strip("-")
    s = re.sub(r"^(the|a|an)-", "", s)
    if len(s) > 24:
        s = s[:24]
        at = s.rfind("-")
        s = s[:at] if at > 8 else s.rstrip("-")
    return s or "problem"


def option_letter(option, index):
    """Letters by order: A to Z, then AA, AB and so on. There is no limit."""
    name = text(option.get("letter")).upper()
    if name:
        return name
    k = index + 1
    while k > 0:
        k, rest = divmod(k - 1, 26)
        name = chr(65 + rest) + name
    return name


def check_shape(data):
    """Checks the shape, so a bad file fails here and not as a blank page."""
    if not isinstance(data, dict):
        raise RenderError("the top level must be an object.")
    problems = as_list(data.get("problems"))
    errors = []
    if not problems:
        errors.append('"problems" is missing or empty.')
    for n, p in enumerate(problems, 1):
        if not isinstance(p, dict):
            raise RenderError(f"Problem {n}: must be an object.")
        if not p.get("title"):
            errors.append(f'Problem {n}: "title" is missing.')
        options = as_list(p.get("options"))
        if not options:
            errors.append(f'Problem {n}: "options" is missing or empty.')
        letters = []
        for i, o in enumerate(options):
            if not isinstance(o, dict):
                raise RenderError(f"Problem {n}, option {i + 1}: must be an object.")
            if not o.get("action"):
                errors.append(f'Problem {n}, option {i + 1}: "action" is missing.')
            letters.append(option_letter(o, i))
        rec = text(p.get("recommended"))
        if rec and rec.upper() not in letters:
            errors.append(f'Problem {n}: "recommended" is \'{rec}\', '
                          f"but the options are {', '.join(letters)}.")

    # Each problem gets a stable, unique id. A missing id is made from the title.
    used = {}
    for n, p in enumerate(problems, 1):
        pid = text(p.get("id"))
        if not pid:
            continue
        if not re.fullmatch(r"[A-Za-z0-9._-]{1,60}", pid):
            errors.append(f"Problem {n}: \"id\" '{pid}' may hold only letters, digits, "
                          "'.', '_' and '-' (60 at most).")
        if pid.lower() in used:
            errors.append(f"Problem {n}: \"id\" '{pid}' is already used by "
                          f"problem {used[pid.lower()]}.")
        used[pid.lower()] = n
    for n, p in enumerate(problems, 1):
        if text(p.get("id")):
            continue
        base = pid = slug(text(p.get("title")))
        k = 2
        while pid in used:
            pid = f"{base}-{k}"
            k += 1
        used[pid] = n
        p["id"] = pid

    if errors:
        raise RenderError("\n - ".join(["the file has errors:"] + errors))
    return problems


def embed_images(images, where, json_dir, errors):
    """Embeds each local image as a data: URI. An http(s): or data: src stays."""
    result = []
    for img in as_list(images):
        if img is None:
            continue
        if isinstance(img, str):
            img = {"src": img}
        src = text(img.get("src"))
        if not src:
            errors.append(f'{where}: an image has no "src".')
            continue
        if not re.match(r"(https?:|data:)", src, re.I):
            path = json_dir / src  # an absolute src replaces json_dir
            if not path.is_file():
                path = json_dir / src.replace("\\", "/")  # a path written on Windows
            if not path.is_file():
                errors.append(f"{where}: image file '{src}' does not exist.")
                continue
            ext = path.suffix.lower()
            if ext not in MIME_TYPES:
                errors.append(f"{where}: image '{src}' has type '{ext}'; "
                              "use png, jpg, gif, webp or svg.")
                continue
            raw = path.read_bytes()
            if len(raw) > MAX_IMAGE_BYTES:
                errors.append(f"{where}: image '{src}' is larger than 8 MB.")
                continue
            src = f"data:{MIME_TYPES[ext]};base64," + base64.b64encode(raw).decode("ascii")
        result.append({"src": src, "caption": text(img.get("caption"))})
    return result


def images_html(images):
    shown = [i for i in as_list(images) if re.match(r"(data:image/|https?:)", i["src"], re.I)]
    if not shown:
        return ""
    out = ['<div class="images">']
    for img in shown:
        cap = img["caption"]
        out.append(f'<figure><img loading="lazy" src="{esc(img["src"])}" alt="{esc(cap)}">')
        if cap:
            out.append(f"<figcaption>{rich(cap)}</figcaption>")
        out.append("</figure>")
    out.append("</div>")
    return "".join(out)


def card_html(number, p):
    pid = esc(p["id"])
    rec = text(p.get("recommended")).upper()
    out = [
        f'<section class="problem" id="p-{pid}" data-id="{pid}" data-recommended="{esc(rec)}">',
        f'<div class="problem-head"><div class="num">{number}</div><div class="problem-text">',
        f'<div class="pid">ID {pid}</div>',
        f'<h2 class="problem-title">{rich(p["title"])}</h2>',
    ]
    if p.get("detail"):
        out.append(f'<p class="problem-detail">{rich(p["detail"])}</p>')
    where = [loc for loc in as_list(p.get("where")) if loc]
    if where:
        out.append('<div class="where">')
        out += [f'<span class="chip">{esc(loc)}</span>' for loc in where]
        out.append("</div>")
    out.append(images_html(p.get("images")))
    out.append('</div><button class="skip-btn" type="button">Skip</button></div>')
    out.append('<div class="options">')
    for i, o in enumerate(as_list(p["options"])):
        letter = option_letter(o, i)
        cls = "option rec" if letter == rec else "option"
        out.append(f'<button type="button" class="{cls}" data-letter="{esc(letter)}">')
        out.append(f'<span class="letter">{esc(letter)}</span>')
        if letter == rec:
            out.append('<span class="badge">Recommended</span>')
        out.append(f'<span class="action">{rich(o["action"])}</span>')
        if o.get("tradeoff"):
            out.append(f'<span class="tradeoff">{rich(o["tradeoff"])}</span>')
        out.append(images_html(o.get("images")))
        out.append("</button>")
    out.append('<div class="other-row"><span class="letter">&#9998;</span>')
    out.append(f'<label class="other-label" for="other-{pid}">Other, or a note</label>')
    out.append(f'<textarea class="other-text" id="other-{pid}" rows="1" placeholder="Type your own '
               'option. If you also chose an option above, this is a note on it."></textarea></div>')
    out.append("</div></section>\n")
    return "".join(out)


def render(json_path):
    try:
        data = json.loads(json_path.read_bytes().decode("utf-8-sig"))
    except ValueError as e:
        raise RenderError(f"the file does not parse: {e}")
    problems = check_shape(data)

    # Page id: the key for saved choices. A re-render of the same list keeps it.
    page_id = text(data.get("id"))
    if not page_id:
        seed = text(data.get("title")) + "|" + "|".join(text(p["id"]) for p in problems)
        page_id = slug(text(data.get("title"))) + "-" + hashlib.sha1(seed.encode("utf-8")).hexdigest()[:8]

    errors = []
    for n, p in enumerate(problems, 1):
        if "images" in p:
            p["images"] = embed_images(p["images"], f"Problem {n}", json_path.parent, errors)
        for i, o in enumerate(as_list(p["options"]), 1):
            if "images" in o:
                o["images"] = embed_images(o["images"], f"Problem {n}, option {i}",
                                           json_path.parent, errors)
    if errors:
        raise RenderError("\n - ".join(["the file has image errors:"] + errors))

    # Make the JSON safe inside a <script> element.
    safe = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    safe = safe.replace("</", "<\\/").replace("<!--", "<\\u0021--")

    header = f'<p>{rich(data["context"])}</p>' if data.get("context") else ""
    meta = f"{len(problems)} problem" + ("" if len(problems) == 1 else "s")
    if data.get("generated"):
        meta += " &middot; " + esc(data["generated"])
    header += f'<div class="meta">{meta}</div>'

    template_path = Path(__file__).resolve().parent / "template.html"
    page = template_path.read_bytes().decode("utf-8-sig")
    slots = [
        ("<!--__PAGE_ID__-->", esc(page_id)),
        ("<!--__TITLE__-->", esc(data.get("title") or "Problem options")),
        ("<!--__HEADER__-->", header),
        ("<!--__PROBLEMS__-->", "".join(card_html(n, p) for n, p in enumerate(problems, 1))),
        (PLACEHOLDER, safe),
    ]
    for slot, _ in slots:
        if slot not in page:
            raise RenderError(f"the template '{template_path}' has no '{slot}' placeholder.")
    for slot, value in slots:
        page = page.replace(slot, value)
    return page


def open_page(path):
    """Opens the page in the default browser. Returns False when it cannot."""
    if sys.platform == "win32":
        os.startfile(str(path))
        return True
    if sys.platform == "darwin":
        command = "open"
    elif os.environ.get("DISPLAY") or os.environ.get("WAYLAND_DISPLAY"):
        command = "xdg-open"
    else:
        return False  # no desktop, for example SSH or a container
    if not shutil.which(command):
        return False
    subprocess.Popen([command, str(path)], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                     stderr=subprocess.DEVNULL, start_new_session=True)
    return True


def main():
    parser = argparse.ArgumentParser(description="Render a problem-options JSON file into the HTML page.")
    parser.add_argument("json", help="path to the JSON file (shape: see example.json)")
    parser.add_argument("--out", help="path of the HTML file (default: the JSON path with .html)")
    parser.add_argument("--no-open", action="store_true", help="do not open the page in the browser")
    args = parser.parse_args()

    json_path = Path(args.json).resolve()
    try:
        page = render(json_path)
        out = Path(args.out).resolve() if args.out else json_path.with_suffix(".html")
        out.write_bytes(page.encode("utf-8"))
    except (RenderError, OSError) as e:
        sys.exit(f"{json_path}: {e}")
    print(out)
    if not args.no_open and not open_page(out):
        print("No browser opened: no desktop or no open command here. Open the file yourself.",
              file=sys.stderr)


if __name__ == "__main__":
    main()
