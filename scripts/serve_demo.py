"""Serve only the exported files under the same path used by GitHub Pages."""

from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


class DemoHandler(SimpleHTTPRequestHandler):
    def do_GET(self):
        if not self.path.startswith("/VoiceFlowAI/"):
            return self.send_error(404)
        self.path = self.path.removeprefix("/VoiceFlowAI")
        super().do_GET()

    def __init__(self, *args, **kwargs):
        super().__init__(
            *args, directory=str(Path(__file__).resolve().parents[1] / "web" / "out"), **kwargs
        )


if __name__ == "__main__":
    ThreadingHTTPServer(("127.0.0.1", 4173), DemoHandler).serve_forever()
