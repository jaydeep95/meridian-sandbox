#!/usr/bin/env python3
"""Serve web/ with caching turned OFF.  python scripts/serve_web.py  -> :8078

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
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent / "web"
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8078


class NoCache(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store, must-revalidate")
        self.send_header("Pragma", "no-cache")
        self.send_header("Expires", "0")
        super().end_headers()

    def send_response(self, code, message=None):        # keep the log quiet-ish
        super().send_response(code, message)


def main() -> int:
    if not ROOT.is_dir():
        print(f"no web directory at {ROOT}", file=sys.stderr)
        return 1
    handler = functools.partial(NoCache, directory=str(ROOT))
    socketserver.TCPServer.allow_reuse_address = True
    with socketserver.TCPServer(("127.0.0.1", PORT), handler) as httpd:
        print(f"serving {ROOT} on http://localhost:{PORT}  (no-store)")
        print("the reasoning service is separate: python reasoning_server.py")
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            print("\nstopped")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
