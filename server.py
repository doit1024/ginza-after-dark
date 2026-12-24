#!/usr/bin/env python3
"""Minimal standard-library HTTP server for Ginza After Dark.

Usage:
  python3 server.py [--port 8765] [--allow-save]

--allow-save enables POST /api/save?path=<relative-path> so the local
scene synthesizer and preprocessing tools can write generated assets
directly into the project workspace during offline asset preparation.
"""
import argparse
import http.server
import json
import os
import posixpath
import socketserver
import urllib.parse

ROOT_DIR = os.path.dirname(os.path.abspath(__file__))


class GinzaHandler(http.server.SimpleHTTPRequestHandler):
    allow_save = False

    def translate_path(self, path):
        parsed = urllib.parse.urlsplit(path)
        clean = posixpath.normpath(urllib.parse.unquote(parsed.path))
        words = [w for w in clean.split("/") if w and w not in (".", "..")]
        full = ROOT_DIR
        for word in words:
            full = os.path.join(full, word)
        return full

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        self.send_header("Cross-Origin-Embedder-Policy", "require-corp")
        super().end_headers()

    def do_POST(self):
        if not self.allow_save:
            self.send_error(403, "Asset saving is disabled (start with --allow-save)")
            return

        parsed = urllib.parse.urlsplit(self.path)
        if parsed.path != "/api/save":
            self.send_error(404, "Unknown endpoint")
            return

        params = urllib.parse.parse_qs(parsed.query)
        rel_path = params.get("path", [""])[0]
        if not rel_path or rel_path.startswith("/") or ".." in rel_path.split("/"):
            self.send_error(400, "Invalid relative path")
            return

        allowed_prefixes = ("assets/", "screenshots/")
        if not rel_path.startswith(allowed_prefixes):
            self.send_error(403, "Path outside assets/ or screenshots/")
            return

        target = os.path.abspath(os.path.join(ROOT_DIR, rel_path))
        if not target.startswith(ROOT_DIR + os.sep):
            self.send_error(403, "Path traversal blocked")
            return

        length = int(self.headers.get("Content-Length", "0"))
        data = self.rfile.read(length)
        os.makedirs(os.path.dirname(target), exist_ok=True)
        with open(target, "wb") as f:
            f.write(data)

        resp = json.dumps({"ok": True, "path": rel_path, "bytes": len(data)}).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(resp)))
        self.end_headers()
        self.wfile.write(resp)

    def log_message(self, format, *args):
        pass


class ThreadedServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
    allow_reuse_address = True
    daemon_threads = True


def main():
    parser = argparse.ArgumentParser(description="Ginza After Dark local HTTP server")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--allow-save", action="store_true")
    args = parser.parse_args()

    GinzaHandler.allow_save = args.allow_save
    httpd = ThreadedServer((args.host, args.port), GinzaHandler)
    print(f"Serving Ginza After Dark at http://localhost:{args.port}/ (allow_save={args.allow_save})", flush=True)
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        httpd.server_close()


if __name__ == "__main__":
    main()
