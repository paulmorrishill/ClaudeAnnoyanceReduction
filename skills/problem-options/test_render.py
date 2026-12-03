"""Tests render.py, and compares it with render.ps1 when PowerShell is present.

Run: python3 test_render.py
"""
import html
import json
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
POWERSHELL = shutil.which("pwsh") or shutil.which("powershell")
DATA = re.compile(r'(<script id="problem-data" type="application/json">)(.*?)(</script>)', re.S)

TRICKY = {
    "title": "The café's <list> & \"more\" — 日本 😀",
    "context": "Use `a < b` here",
    "problems": [
        {"title": "A very long problem title that gets cut", "where": "one/file.py:1",
         "images": ["pics\\shot.svg"],
         "options": [{"action": "Do `x` </script><!-- y"}, {"action": "It's £5", "tradeoff": "None"}],
         "recommended": "b"},
        {"title": "A very long problem title that gets cut", "id": "Own.Id_1",
         "options": [{"action": "One"}, {"action": "Two"}, {"action": "Three"}]},
        {"title": "A very long problem title that gets cut", "options": [{"action": "Only one"}]},
        {"title": "Many options", "recommended": "AB",
         "options": [{"action": f"Option {i}"} for i in range(1, 705)]},
    ],
}


def split_page(path):
    """Returns the page without its JSON, and the JSON, both decoded."""
    page = path.read_bytes().decode("utf-8")
    return html.unescape(DATA.sub(r"\1\3", page)), json.loads(DATA.search(page).group(2))


class RenderTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)
        (self.dir / "pics").mkdir()
        shutil.copy(HERE / "example-screen.svg", self.dir / "pics" / "shot.svg")

    def write(self, data):
        path = self.dir / "list.json"
        path.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
        return path

    def run_py(self, path, out):
        return subprocess.run([sys.executable, str(HERE / "render.py"), str(path), "--out", str(out),
                               "--no-open"], stdout=subprocess.PIPE, stderr=subprocess.PIPE)

    def test_tricky_text_and_windows_image_path(self):
        out = self.dir / "py.html"
        result = self.run_py(self.write(TRICKY), out)
        self.assertEqual(result.returncode, 0, result.stderr)
        page, data = split_page(out)
        self.assertEqual(page.count('<section class="problem"'), 4)
        letters = re.findall(r'data-letter="([A-Z]+)"', page)[-704:]
        self.assertEqual((letters[0], letters[25], letters[26], letters[701], letters[702]),
                         ("A", "Z", "AA", "ZZ", "AAA"))
        self.assertEqual(len(set(letters)), 704)
        self.assertEqual(data["problems"][0]["options"][0]["action"], "Do `x` </script><!-- y")
        self.assertTrue(data["problems"][0]["images"][0]["src"].startswith("data:image/svg+xml;base64,"))
        ids = [p["id"] for p in data["problems"]]
        self.assertEqual(len(set(ids)), 4)

    def test_bad_files_fail(self):
        two = [{"action": "a"}, {"action": "b"}]
        cases = {
            "missing or empty": {"problems": []},
            "\"options\" is missing": {"problems": [{"title": "t", "options": []}]},
            "recommended": {"problems": [{"title": "t", "options": two, "recommended": "D"}]},
            "already used": {"problems": [{"id": "x", "title": "t", "options": two},
                                          {"id": "X", "title": "t", "options": two}]},
            "does not exist": {"problems": [{"title": "t", "options": two, "images": ["no.png"]}]},
        }
        for message, data in cases.items():
            with self.subTest(message):
                out = self.dir / "bad.html"
                result = self.run_py(self.write(data), out)
                self.assertEqual(result.returncode, 1)
                self.assertIn(message, result.stderr.decode("utf-8", "replace"))
                self.assertFalse(out.exists())

    @unittest.skipUnless(POWERSHELL, "PowerShell is not installed")
    def test_same_page_as_powershell(self):
        for source in (HERE / "example.json", self.write(TRICKY)):
            if source.parent == self.dir and sys.platform != "win32":
                continue  # render.ps1 reads a backslash image path on Windows only
            with self.subTest(source.name):
                py, ps = self.dir / "py.html", self.dir / "ps.html"
                self.assertEqual(self.run_py(source, py).returncode, 0)
                subprocess.run([POWERSHELL, "-NoProfile", "-ExecutionPolicy", "Bypass", "-File",
                                str(HERE / "render.ps1"), "-Json", str(source), "-Out", str(ps),
                                "-NoOpen"], check=True, stdout=subprocess.PIPE)
                self.assertEqual(split_page(py), split_page(ps))


if __name__ == "__main__":
    unittest.main()
