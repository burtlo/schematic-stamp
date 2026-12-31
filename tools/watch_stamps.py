"""Import schematics dropped into the inbox folder. Never writes to files in the inbox.

    python tools/watch_stamps.py          watch until stopped (the viewers start this for you)
    python tools/watch_stamps.py --where  print the inbox folder

The inbox is stamp.config.json "watchFolder" (or STAMP_WATCH_FOLDER), else import/inbox. A file goes into the
library category named by its first sub-folder (inbox/redstone/clock.litematic goes into Redstone), or into
Others when it is not in a category folder.

With the watchdog package the folder is read once at start, then only when the system reports a change.
Without it the folder is read every few seconds.
"""
from __future__ import annotations

import json
import logging
import os
import subprocess
import sys
import threading
import time
from logging.handlers import RotatingFileHandler
from pathlib import Path
from typing import Callable

import stamp_config
from add_stamps import categories
from stamp_lock import exclusive

ROOT = stamp_config.REPO
BUILD = ROOT / "build"
STATE = BUILD / "watch-state.json"
LOG = BUILD / "watch.log"
EXTENSIONS = {".schem", ".litematic", ".zip"}
POLL_SECONDS = 5
SETTLE_SECONDS = 2
BATCH = 40


def inbox() -> Path:
    """The folder to watch, created if needed."""
    folder = stamp_config._setting("STAMP_WATCH_FOLDER", "watchFolder") or ROOT / "import" / "inbox"
    folder.mkdir(parents=True, exist_ok=True)
    return folder


def wanted(path: Path) -> bool:
    return (path.suffix.lower() in EXTENSIONS and not path.name.startswith((".", "~"))
            and not any(part.startswith(".") for part in path.parts[-3:-1]))


def signature(path: Path) -> list[int] | None:
    try:
        if path.is_symlink() or not path.is_file():
            return None
        stat = path.stat()
    except OSError:
        return None
    return [stat.st_size, stat.st_mtime_ns]


def scan(folder: Path):
    for base, dirs, names in os.walk(folder):
        dirs[:] = [d for d in dirs if not d.startswith(".") and not (Path(base) / d).is_symlink()]
        for name in names:
            path = Path(base) / name
            if wanted(path) and (sig := signature(path)):
                yield path, sig


def category_for(path: Path, folder: Path, known: list[str]) -> str:
    parts = path.relative_to(folder).parts[:-1]
    first = parts[0].casefold() if parts else ""
    return first if first in known else "others"


class Inbox:
    """Files waiting to be imported, the ones already done, and when failed ones may be tried again."""

    def __init__(self, folder: Path, on_import: Callable[[], None] | None):
        self.folder = folder
        self.on_import = on_import
        try:
            self.done: dict[str, list[int]] = json.loads(STATE.read_text(encoding="utf8"))
        except (OSError, ValueError):
            self.done = {}
        self.pending: dict[Path, list[int] | None] = {}
        self.retry: dict[Path, tuple[int, float]] = {}
        self.lock = threading.Lock()
        self.wake = threading.Event()

    def notice(self, path: Path) -> None:
        """A file may have appeared or changed: look at it once it has stopped changing."""
        if wanted(path):
            with self.lock:
                self.pending.setdefault(path, None)
                self.retry.pop(path, None)
            self.wake.set()

    def notice_all(self) -> None:
        for path, sig in scan(self.folder):
            if self.done.get(str(path)) != sig:
                self.notice(path)

    def ready(self) -> list[Path]:
        """Pending files whose size and time match the last look; the rest wait another round."""
        now = time.monotonic()
        out = []
        with self.lock:
            for path, last in list(self.pending.items()):
                sig = signature(path)
                if sig is None or self.done.get(str(path)) == sig:
                    del self.pending[path]
                elif self.retry.get(path, (0, 0.0))[1] > now:
                    continue
                elif sig == last:
                    out.append(path)
                else:
                    self.pending[path] = sig
        return out

    def import_ready(self) -> None:
        paths = self.ready()
        known = categories()
        groups: dict[str, list[Path]] = {}
        for path in paths:
            groups.setdefault(category_for(path, self.folder, known), []).append(path)
        imported = False
        for category, items in groups.items():
            for i in range(0, len(items), BATCH):
                imported |= self.process(items[i:i + BATCH], category)
        if imported and self.on_import:
            self.on_import()

    def process(self, paths: list[Path], category: str) -> bool:
        """Import one batch; on failure try each file alone, later and later. True when anything was imported."""
        sigs = {path: signature(path) for path in paths}
        result = subprocess.run(
            [sys.executable, str(ROOT / "tools/add_stamps.py"), "--category", category, *map(str, paths)],
            cwd=ROOT, capture_output=True, encoding="utf8", errors="replace", env={**os.environ, "PYTHONUTF8": "1"},
        )
        if result.returncode:
            if len(paths) > 1:
                return any([self.process([path], category) for path in paths])
            path = paths[0]
            attempt = self.retry.get(path, (0, 0.0))[0] + 1
            self.retry[path] = (attempt, time.monotonic() + (30 if attempt == 1 else 300 if attempt == 2 else 3600))
            logging.error("Could not import %s. %s", path.name, result.stderr[-700:])
            # A ZIP with one bad file in it still adds the others.
            return any(line.startswith("Added ") and not line.startswith("Added 0,") for line in result.stdout.splitlines())
        with self.lock:
            for path in paths:
                if sigs[path]:
                    self.done[str(path)] = sigs[path]
                self.pending.pop(path, None)
                self.retry.pop(path, None)
        tmp = STATE.with_suffix(".tmp")
        tmp.write_text(json.dumps(self.done), encoding="utf8")
        tmp.replace(STATE)
        summary = next((line for line in result.stdout.splitlines() if line.startswith("Added ")), "")
        logging.info("%s %s %s", category, summary, [p.name for p in paths])
        return True

    def next_wait(self) -> float | None:
        """Seconds until something needs a look, or None to sleep until the next change."""
        with self.lock:
            if not self.pending:
                return None
            now = time.monotonic()
            due = [max(0.0, until - now) for path, (_, until) in self.retry.items() if path in self.pending]
            settling = len(self.pending) > len(due)
        return SETTLE_SECONDS if settling else min(due)


def watch(folder: Path, on_import: Callable[[], None] | None = None) -> None:
    box = Inbox(folder, on_import)
    try:
        from watchdog.events import FileSystemEventHandler
        from watchdog.observers import Observer
    except ImportError:
        Observer = None
    if Observer is not None:
        class Handler(FileSystemEventHandler):
            def on_any_event(self, event):
                if event.is_directory:
                    if event.event_type in ("created", "moved"):
                        threading.Thread(target=box.notice_all, daemon=True).start()  # a folder dropped in
                    return
                for attr in ("src_path", "dest_path"):
                    if path := getattr(event, attr, ""):
                        box.notice(Path(os.fsdecode(path)))

        observer = Observer()
        observer.schedule(Handler(), str(folder), recursive=True)
        observer.daemon = True
        observer.start()
        logging.info("Watching %s for changes", folder)
    else:
        logging.info("Checking %s every %d seconds (pip install watchdog to wait for changes instead)",
                     folder, POLL_SECONDS)
    box.notice_all()
    while True:
        try:
            box.import_ready()
            wait = box.next_wait()
            if Observer is None:
                wait = POLL_SECONDS if wait is None else min(wait, POLL_SECONDS)
            box.wake.wait(wait)
            box.wake.clear()
            if Observer is None:
                box.notice_all()
        except Exception:
            logging.exception("Inbox check failed")
            time.sleep(POLL_SECONDS)


def main(on_import: Callable[[], None] | None = None) -> None:
    folder = inbox()
    BUILD.mkdir(exist_ok=True)
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s",
                        handlers=[RotatingFileHandler(LOG, maxBytes=512000, backupCount=2, encoding="utf8"),
                                  logging.StreamHandler()])
    with exclusive(BUILD / "watch.lock", wait=False) as acquired:
        if acquired:
            watch(folder, on_import)
        else:
            logging.info("Another viewer is already watching %s", folder)


if __name__ == "__main__":
    if "--where" in sys.argv:
        print(inbox())
    else:
        main()
