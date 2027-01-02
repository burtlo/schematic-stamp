"""Open the built stamp book (web/dist) locally, with imports and live catalog updates.

    python tools/open_viewer.py [--headless]

Serves web/dist and, under /library/, the stamps in build/library and library, plus the same import routes as the dev viewer (web/import.server.ts):
GET /import/info?category=NAME, POST /import/NAME, POST /import/category, POST /import/swap, POST /import/send, /import/library, GET and POST /photos, and GET /events, which tells open
pages when the catalog changes. The inbox watcher (tools/watch_stamps.py) runs alongside.
"""
from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import threading
import webbrowser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit

from library_file import MAX_ALL, MAX_FILE, how_it_goes, made_file, take_in

REPO = Path(__file__).resolve().parents[1]
ROOT = REPO / "web" / "dist"
HOST = ("127.0.0.1", 5187)
URL = "http://%s:%d/" % HOST
MAX_UPLOAD = 129 * 1024**2

IMPORT_LOCK = threading.Lock()
CATALOG = threading.Condition()
catalog_version = 0


def catalog_changed() -> None:
    """Wake every page listening on /events."""
    global catalog_version
    with CATALOG:
        catalog_version += 1
        CATALOG.notify_all()


def run_tool(args: list[str], data: bytes = b"", tool: str = "add_stamps.py") -> tuple[int, bytes]:
    """Run a tool; returns the HTTP status and the JSON it printed last."""
    proc = subprocess.run([sys.executable, str(REPO / "tools" / tool), *args],
                          input=data, cwd=REPO, capture_output=True, env={**os.environ, "PYTHONUTF8": "1"})
    lines = [line for line in proc.stdout.decode("utf8", "replace").splitlines() if line.startswith("{")]
    if not lines:
        (REPO / "build").mkdir(exist_ok=True)
        (REPO / "build/import-error.log").write_bytes(proc.stdout + proc.stderr)
        return 500, json.dumps({"error": "Import failed. See build/import-error.log."}).encode()
    return (400 if proc.returncode else 200), lines[-1].encode()


class Viewer(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def do_GET(self):
        if self.path == "/events":
            return self.events()
        if self.path == "/photos":
            return self.reply(*run_tool(["--web"], tool="photos.py"))
        if self.path == "/import/game":
            return self.reply(*run_tool(["--game"]))
        if self.path.startswith("/import/info"):
            return self.info()
        if self.path == "/import/library":
            return self.reply(200, json.dumps(how_it_goes()).encode())
        if self.path.startswith("/import/library/"):
            return self.library_download(unquote(self.path.removeprefix("/import/library/")))
        return super().do_GET()

    def send_head(self):
        if self.in_library() and not self.library_file():
            return self.send_error(404)
        return super().send_head()

    def translate_path(self, path):
        return str(self.library_file()) if self.in_library() else super().translate_path(path)

    def in_library(self) -> bool:
        return urlsplit(self.path).path.startswith("/library/")

    def library_file(self) -> Path | None:
        """The file a /library/ address means: the generated copy, else the source, as the dev viewer has it."""
        relative = unquote(urlsplit(self.path).path).removeprefix("/library/")
        # No stamp has either in its name, and on Windows they lead to other drives, folders and computers.
        if "\\" in relative or ":" in relative:
            return None
        for base in (REPO / "build" / "library", REPO / "library"):
            # Worked out from the names alone: only looking at another computer's share would already sign in to it.
            file = Path(os.path.abspath(base / relative))
            if file.is_relative_to(base) and file.is_file():
                return file
        return None

    def info(self):
        """The inbox folder for a category, made if needed."""
        from urllib.parse import parse_qs, urlparse
        from add_stamps import categories
        from watch_stamps import inbox
        category = parse_qs(urlparse(self.path).query).get("category", [""])[0]
        folder = inbox()
        here = folder / category if category in categories() else folder
        here.mkdir(parents=True, exist_ok=True)
        self.reply(200, json.dumps({"inbox": str(folder), "folder": str(here), "watching": True}).encode())

    def reply(self, status: int, body: bytes):
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def events(self):
        """Server-sent events: one 'catalog' message each time an import finishes."""
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.end_headers()
        seen = catalog_version
        try:
            while True:
                with CATALOG:
                    CATALOG.wait_for(lambda: catalog_version != seen, timeout=30)
                    changed, seen = catalog_version != seen, catalog_version
                self.wfile.write(b"event: catalog\ndata: {}\n\n" if changed else b": keep-alive\n\n")
                self.wfile.flush()
        except OSError:
            pass

    def library_download(self, name: str):
        """The whole library as one file."""
        file = made_file(name)
        if not file:
            return self.reply(404, b'{"error": "That file is not there any more. Make it again."}')
        self.send_response(200)
        self.send_header("Content-Type", "application/octet-stream")
        self.send_header("Content-Length", str(file.stat().st_size))
        self.send_header("Content-Disposition", f'attachment; filename="{name}"')
        self.end_headers()
        with file.open("rb") as data:
            shutil.copyfileobj(data, self.wfile, 1024**2)

    def from_this_page(self) -> bool:
        return (self.headers.get("Origin") == URL.rstrip("/") and self.headers.get("Host") == "%s:%d" % self.server.server_address
                and self.headers.get("X-Stamp-Import") == "1")

    def do_PUT(self):
        """Take in a library file, to be looked at next."""
        if not self.from_this_page():
            return self.send_error(403)
        size = int(self.headers.get("Content-Length", 0))
        if self.path != "/import/library" or not 0 < size <= MAX_ALL:
            return self.send_error(413)
        try:
            take_in(self.rfile, size)
        except (ValueError, OSError) as error:
            return self.reply(400, json.dumps({"error": str(error)}).encode())
        self.reply(200, b"{}")

    def do_POST(self):
        if not self.from_this_page():
            return self.send_error(403)
        if self.path == "/photos":
            size = int(self.headers.get("Content-Length", 0))
            return self.reply(*run_tool(["--web"], self.rfile.read(size), "photos.py")) if 0 < size <= 1024**2 else self.send_error(413)
        if self.path == "/import/library":
            size = int(self.headers.get("Content-Length", 0))
            return self.reply(*run_tool(["--web"], self.rfile.read(size), "library_file.py")) if 0 < size <= MAX_FILE else self.send_error(413)
        category = self.path.removeprefix("/import/")
        if not self.path.startswith("/import/") or "/" in category:
            return self.send_error(404)
        size = int(self.headers.get("Content-Length", 0))
        if not 0 < size <= MAX_UPLOAD:
            return self.send_error(413)
        if not IMPORT_LOCK.acquire(False):
            return self.send_error(409, "Something else is being added to your stamps. Wait a moment, then try again.")
        try:
            body = self.rfile.read(size)
            if category == "category":
                title = str(json.loads(body or b"{}").get("title", ""))
                status, result = run_tool(["--new-category", title])
            elif category == "swap":
                status, result = run_tool(["--swap"], body)
            elif category in ("send", "rename", "describe", "tags"):
                status, result = run_tool([f"--{category}"], body)
            else:
                status, result = run_tool(["--batch", category], body)
        except ValueError:
            status, result = 400, json.dumps({"error": "Bad request"}).encode()
        finally:
            IMPORT_LOCK.release()
        if status == 200:
            catalog_changed()
        self.reply(status, result)

    def log_message(self, *args):
        pass

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()


if __name__ == "__main__":
    from watch_stamps import main as watch_folder
    if not (ROOT / "catalog.json").is_file():
        raise SystemExit("Build the viewer first: npm run build --prefix web")
    server = ThreadingHTTPServer(HOST, Viewer)
    server.daemon_threads = True
    if "--headless" not in sys.argv:
        webbrowser.open(URL)
    threading.Thread(target=watch_folder, kwargs={"on_import": catalog_changed}, daemon=True).start()
    print(f"Schematic Stamp at {URL}", flush=True)
    server.serve_forever()
