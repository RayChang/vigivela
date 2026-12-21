"""Loopback-only synthetic Responses service. No real account or API request."""
import http.server
import json
import os
from pathlib import Path
import subprocess
import sys
import threading

home = Path(os.environ["CODEX_HOME"])
requests = []

class Fixture(http.server.BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        body = b'{"data":[],"models":[]}'
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        if not self.path.endswith("/responses"):
            self.send_error(404)
            return
        request = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        requests.append(request)
        (home / "fixture-observations.json").write_text(json.dumps([
            {"tools": [tool.get("name") for tool in record.get("tools", [])],
             "containsToolResult": "fixture-call" in json.dumps(record)
             and "fixture-proof" in json.dumps(record)}
            for record in requests
        ]))
        identifier = f"fixture-response-{len(requests)}"
        if len(requests) == 1:
            item = {"type": "function_call", "call_id": "fixture-call",
                    "name": "inspect_source", "arguments": "{}"}
        else:
            item = {"type": "message", "role": "assistant", "id": "fixture-message",
                    "phase": "final_answer",
                    "content": [{"type": "output_text", "text": '{"outcome":"done","summary":"fixture-proof"}'}]}
        events = [
            {"type": "response.created", "response": {"id": identifier}},
            {"type": "response.output_item.done", "item": item},
            {"type": "response.completed", "response": {"id": identifier, "usage": {
                "input_tokens": 0, "input_tokens_details": None,
                "output_tokens": 0, "output_tokens_details": None, "total_tokens": 0}}},
        ]
        body = "".join("event: " + event["type"] + "\ndata: " + json.dumps(event) + "\n\n"
                       for event in events).encode()
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Fixture)
port = server.server_address[1]
(home / "config.toml").write_text(f'''model = "mock-model"
approval_policy = "never"
sandbox_mode = "read-only"
cli_auth_credentials_store = "file"
model_provider = "openai"
openai_base_url = "http://127.0.0.1:{port}/v1"
''')
# This key exists only in the mock process. The surrounding offline wall is
# the independent backstop against an unexpected external destination.
os.environ["OPENAI_API_KEY"] = "synthetic-local-fixture"
os.environ["OPENAI_BASE_URL"] = f"http://127.0.0.1:{port}/v1"
os.environ["NO_PROXY"] = "127.0.0.1,localhost"
os.environ["no_proxy"] = "127.0.0.1,localhost"
if sys.argv[1] == "--server-only":
    print(port, flush=True)
    server.serve_forever()
else:
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        result = subprocess.run([sys.argv[1], "app-server"], timeout=40)
        sys.exit(result.returncode)
    finally:
        server.shutdown()
        server.server_close()
