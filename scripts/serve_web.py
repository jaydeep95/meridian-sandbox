#!/usr/bin/env python3
"""Serve the project with caching OFF.  python scripts/serve_web.py  -> :8078

WHY THIS EXISTS. A fix to lib/chat.js was committed and verified, and the
browser kept showing the reply from two commits earlier. Nothing was wrong with
the code: `python -m http.server` sends no Cache-Control header, so the browser
falls back to HEURISTIC caching -- with only Last-Modified to go on it caches
the file for a fraction of its age. An ES module edited yesterday can therefore
keep serving yesterday's version for hours, and a hard reload fixes it exactly
once, until the next edit.

That is a bad failure to hit in front of a client, because it looks like the
engine ignoring the question rather than a stale asset. no-store costs nothing
on localhost and removes the whole class of problem.
"""
from __future__ import annotations

import functools
import http.server
import socketserver
from urllib.parse import urlparse
import sys
from pathlib import Path

# DOCUMENT ROOT IS THE REPO, NOT web/. The screens fetch "../data/fabric/..."
# relative to themselves, and SimpleHTTPRequestHandler will not serve outside
# its root -- rooted at web/, every data path 404s, loadFabric() returns false
# and the UI falls back to its drag-and-drop "load the JSON yourself" panel.
# Rooting here makes /web/qa-coverage.html resolve ../data/ to /data/, which is
# the layout the pages were written against.
ROOT = Path(__file__).resolve().parent.parent
HOME = "/web/qa-coverage.html"
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8078


class NoCache(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store, must-revalidate")
        self.send_header("Pragma", "no-cache")
        self.send_header("Expires", "0")
        super().end_headers()

    def send_response(self, code, message=None):        # keep the log quiet-ish
        super().send_response(code, message)

    def translate_path(self, path):
        """Serve /qcf-console.html as well as /web/qcf-console.html.

        Moving the document root to the repo fixed the data paths and broke
        every URL already typed or bookmarked: the pages went from / to /web/
        with no redirect, so the obvious address 404s. Where the files sit is
        an implementation detail and should not be something to remember
        mid-demo. If a path is absent at the root but present under web/,
        serve that instead.
        """
        resolved = super().translate_path(path)
        if Path(resolved).exists():
            return resolved
        clean = urlparse(path).path.lstrip("/")
        if clean and not clean.startswith(("web/", "data/")):
            candidate = ROOT / "web" / clean
            if candidate.exists():
                return str(candidate)
        return resolved

    def do_GET(self):
        if urlparse(self.path).path in ("", "/"):      # bare host -> a real screen
            self.send_response(302)
            self.send_header("Location", HOME)
            self.end_headers()
            return
        super().do_GET()

def main() -> int:
    if not (ROOT / "web").is_dir() or not (ROOT / "data").is_dir():
        print(f"expected web/ and data/ under {ROOT}", file=sys.stderr)
        return 1
    handler = functools.partial(NoCache, directory=str(ROOT))
    socketserver.TCPServer.allow_reuse_address = False
    # A raw WinError 10048 traceback is a bad way to learn the port is busy,
    # and it is the COMMON case here: the previous run is usually still up.
    try:
        httpd = socketserver.TCPServer(("127.0.0.1", PORT), handler)
    except OSError as exc:
        print(f"cannot bind 127.0.0.1:{PORT} -- {exc}", file=sys.stderr)
        print("Something already owns that port. Stop it with:", file=sys.stderr)
        print(f"  Get-NetTCPConnection -LocalPort {PORT} -State Listen | "
              f"ForEach-Object {{ Stop-Process -Id $_.OwningProcess -Force }}",
              file=sys.stderr)
        print(f"Or serve on another port:  python scripts/serve_web.py {PORT + 1}",
              file=sys.stderr)
        return 1
    with httpd:

        print(f"serving {ROOT} on http://localhost:{PORT}  (no-store)")
        print(f"open  http://localhost:{PORT}{HOME}")
        print("the reasoning service is separate: python reasoning_server.py")
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            print("\nstopped")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
