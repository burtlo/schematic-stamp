#!/usr/bin/env python3
"""The built viewer's server: stamps come from the library, everything else from web/dist."""
from __future__ import annotations

import http.client
import os
import tempfile
import threading
import unittest
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest import mock

import open_viewer


class LibraryFilesTest(unittest.TestCase):
    def setUp(self) -> None:
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.write("library/houses/red one/schematic.schem", b"blocks")
        self.write("library/houses/red one/thumb.webp", b"old")
        self.write("build/library/houses/red one/thumb.webp", b"picture")
        self.write("build/library-private/secret.txt", b"secret")
        self.write("secret.txt", b"secret")
        self.write("web/dist/index.html", b"page")
        patch = mock.patch.multiple(open_viewer, REPO=self.root, ROOT=self.root / "web/dist")
        patch.start()
        self.addCleanup(patch.stop)
        server = ThreadingHTTPServer(("127.0.0.1", 0), open_viewer.Viewer)
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.address = server.server_address

    def write(self, name: str, data: bytes) -> None:
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)

    def ask(self, path: str, method: str = "GET", headers: dict[str, str] | None = None) -> tuple[http.client.HTTPResponse, bytes]:
        connection = http.client.HTTPConnection(*self.address, timeout=10)
        self.addCleanup(connection.close)
        connection.request(method, path, headers=headers or {})
        response = connection.getresponse()
        return response, response.read()

    def test_a_stamp_is_read_from_the_library(self) -> None:
        response, body = self.ask("/library/houses/red%20one/schematic.schem")
        self.assertEqual((response.status, body), (200, b"blocks"))
        self.assertEqual(response.getheader("Content-Length"), "6")

    def test_the_generated_copy_wins(self) -> None:
        response, body = self.ask("/library/houses/red%20one/thumb.webp?v=7")
        self.assertEqual((response.status, body), (200, b"picture"))
        self.assertEqual(response.getheader("Content-Type"), "image/webp")

    def test_an_unchanged_picture_is_not_sent_again(self) -> None:
        path = "/library/houses/red%20one/thumb.webp"
        first, _ = self.ask(path)
        self.assertEqual(first.headers.get_all("Cache-Control"), ["no-cache"])
        seen = {"If-Modified-Since": first.getheader("Last-Modified")}
        again, body = self.ask(path, headers=seen)
        self.assertEqual((again.status, body), (304, b""))
        file = self.root / "build/library/houses/red one/thumb.webp"
        self.write("build/library/houses/red one/thumb.webp", b"newer")
        os.utime(file, (file.stat().st_atime, file.stat().st_mtime + 5))
        self.assertEqual(self.ask(path, headers=seen)[1], b"newer")

    def test_head_gives_the_size_alone(self) -> None:
        response, body = self.ask("/library/houses/red%20one/thumb.webp", "HEAD")
        self.assertEqual((response.status, response.getheader("Content-Length"), body), (200, "7", b""))

    def test_nothing_else_is_served(self) -> None:
        outside = (self.root / "secret.txt").as_posix()
        for path in ("/library/", "/library/houses", "/library/houses/", "/library/nope.png", "/library/../secret.txt", "/library/..%2fsecret.txt",
                     "/library/..%5c..%5csecret.txt", "/library/..%2flibrary-private%2fsecret.txt", f"/library/{outside}", f"/library//{outside}", "/library/a%00b"):
            with self.subTest(path):
                response, body = self.ask(path)
                self.assertEqual(response.status, 404)
                self.assertNotIn(b"secret", body.replace(path.encode(), b""))

    def test_other_places_are_not_even_looked_at(self) -> None:
        looked: list[Path] = []
        with mock.patch.object(Path, "is_file", lambda path: looked.append(path)), mock.patch.object(Path, "resolve", lambda path, strict=False: looked.append(path) or path):
            for path in ("/library///server/share/a.png", "/library/%5c%5cserver%5cshare%5ca.png", "/library/C:/a.png", "/library/%5ca.png", "/library/houses/a.png"):
                self.ask(path)
        self.assertEqual({path.name for path in looked}, {"a.png"})
        self.assertEqual({path.parent for path in looked}, {self.root / "build/library/houses", self.root / "library/houses"})

    def test_the_page_still_comes_from_the_build(self) -> None:
        self.assertEqual(self.ask("/")[1], b"page")
        self.assertEqual(self.ask("/missing.js")[0].status, 404)


if __name__ == "__main__":
    unittest.main()
