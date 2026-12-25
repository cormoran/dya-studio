"""Inert loopback fake: asserts a tool-free request, never interprets PR text."""
import argparse
from http.server import BaseHTTPRequestHandler, HTTPServer
import json

class Handler(BaseHTTPRequestHandler):
    def do_POST(self):
        try:
            size = int(self.headers.get("Content-Length", "0"))
            data = json.loads(self.rfile.read(min(size, 10000)))
            assert self.path == "/review" and size <= 10000
            assert set(data) == {"schema", "text", "max_output_tokens"}
            assert data["schema"] == 1 and data["max_output_tokens"] == 128
            assert isinstance(data["text"], str) and len(data["text"].encode()) <= 8192
            assert "Trusted review focus: " in data["text"]
            assert "Required observations: " in data["text"]
            response = {"uncertainty": "low", "extra_needs": []}
            body = json.dumps(response).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        except (AssertionError, ValueError, TypeError):
            self.send_error(400)

    def log_message(self, *_args):
        pass

if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, required=True)
    args = parser.parse_args()
    HTTPServer(("127.0.0.1", args.port), Handler).serve_forever()
