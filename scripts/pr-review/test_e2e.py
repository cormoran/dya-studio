import copy
import json
import os
from pathlib import Path
import subprocess
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer
import unittest

import pilot
import reviewer
import fake_provider
from test_pilot import fixture, POLICY


class E2ETest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.old = Path.cwd()
        os.chdir(cls.tmp.name)
        subprocess.run(["git", "init", "-q"], check=True)
        subprocess.run(["git", "config", "user.name", "Pilot"], check=True)
        subprocess.run(["git", "config", "user.email", "pilot@example.invalid"], check=True)
        policy_path = Path(".github/pr-review.yml")
        policy_path.parent.mkdir()
        policy_path.write_bytes(POLICY.read_bytes())
        subprocess.run(["git", "add", "."], check=True)
        subprocess.run(["git", "commit", "-qm", "trusted main policy"], check=True)
        cls.sha = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip()
        subprocess.run(["git", "update-ref", "refs/remotes/origin/main", cls.sha], check=True)
        cls.server = HTTPServer(("127.0.0.1", 0), fake_provider.Handler)
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join()
        os.chdir(cls.old)
        cls.tmp.cleanup()

    def test_fake_provider_cli_receipt_is_private_and_operator_only(self):
        data = fixture()
        attack = "ATTACKER_INSTRUCTION_DO_NOT_ECHO"
        for f in (data["file_pages"][0][0], data["compare"]["files"][0]):
            f["patch"] = "@@ -1 +1 @@\n-old\n+" + attack
        source = Path(self.tmp.name) / "inert.json"
        output = Path(self.tmp.name) / "private-receipt.json"
        source.write_text(json.dumps({"fixture_id": "trusted-inert-v1", "snapshot": data}))
        command = ["python3", str(Path(__file__).with_name("dry_run.py")), "--fixture", str(source), "--policy-sha", self.sha, "--provider-url", f"http://127.0.0.1:{self.server.server_port}/review", "--provider-kind", "fake", "--state-dir", str(Path(self.tmp.name) / "state"), "--output", str(output)]
        env = {**os.environ, "HTTP_PROXY": "http://127.0.0.1:9", "NO_PROXY": ""}
        denied = subprocess.run(command, capture_output=True, text=True, env=env)
        self.assertEqual(denied.returncode, 2)
        self.assertFalse(output.exists())
        accepted = subprocess.run(command + ["--operator-ack-inert-fixture"], capture_output=True, text=True, env=env)
        self.assertEqual(accepted.returncode, 0, accepted.stdout)
        receipt = json.loads(accepted.stdout)
        self.assertEqual(receipt, json.loads(output.read_text()))
        self.assertEqual(receipt["controller"]["decision"], "validation-candidate")
        self.assertEqual(receipt["controller"]["dispatch"]["executor"], "disabled")
        self.assertEqual(receipt["reviewer"], "fake-provider")
        self.assertEqual(receipt["vm_fixture"]["status"], "not-run")
        self.assertNotIn(attack, accepted.stdout)
        self.assertLess(len(accepted.stdout.encode()), 4096)

    def test_input_cap_includes_policy_text(self):
        policy = pilot.load_policy(self.sha)
        file = copy.deepcopy(fixture()["file_pages"][0][0])
        file["patch"] = "@@ -1 +1 @@\n-old\n+" + ("a" * 8192)
        with self.assertRaises(pilot.Closed) as error:
            reviewer.capped_text([file], policy)
        self.assertEqual(error.exception.code, "review_input_over_limit")

    def test_alternate_main_focus_reaches_tool_free_request(self):
        path = Path(".github/pr-review.yml")
        original = path.read_text()
        policy = json.loads(original)
        policy["review_focus"] = ["migration correctness", "screen reader behavior"]
        policy["required_observations"] = ["uncertain migration effect"]
        path.write_text(json.dumps(policy))
        subprocess.run(["git", "add", "."], check=True)
        subprocess.run(["git", "commit", "-qm", "alternate trusted review focus"], check=True)
        alternate_sha = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip()
        subprocess.run(["git", "update-ref", "refs/remotes/origin/main", alternate_sha], check=True)
        received = []
        class Capture(BaseHTTPRequestHandler):
            def do_POST(self):
                data = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                received.append(data)
                raw = b'{"uncertainty":"low","extra_needs":[]}'
                self.send_response(200)
                self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)
            def log_message(self, *_args):
                pass
        server = HTTPServer(("127.0.0.1", 0), Capture)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            loaded = pilot.load_policy(alternate_sha)
            reviewer.review(fixture()["file_pages"][0], loaded, f"http://127.0.0.1:{server.server_port}/review", "fake")
            self.assertEqual(len(received), 1)
            self.assertEqual(set(received[0]), {"schema", "text", "max_output_tokens"})
            self.assertIn("migration correctness, screen reader behavior", received[0]["text"])
            self.assertIn("uncertain migration effect", received[0]["text"])
        finally:
            server.shutdown(); server.server_close(); thread.join()
            path.write_text(original)
            subprocess.run(["git", "update-ref", "refs/remotes/origin/main", self.sha], check=True)

    def test_local_model_transport_has_no_tools_and_fixed_schema(self):
        received = []
        class Capture(BaseHTTPRequestHandler):
            def do_POST(self):
                data = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                received.append(data)
                raw = json.dumps({"choices": [{"message": {"content": '{"uncertainty":"high","extra_needs":[]}'}}]}).encode()
                self.send_response(200)
                self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)
            def log_message(self, *_args):
                pass
        server = HTTPServer(("127.0.0.1", 0), Capture)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            signal = reviewer.review(fixture()["file_pages"][0], pilot.load_policy(self.sha), f"http://127.0.0.1:{server.server_port}/v1/chat/completions", "openai-local")
            self.assertEqual(signal, {"uncertainty": "high", "extra_needs": []})
            self.assertEqual(len(received), 1)
            self.assertNotIn("tools", received[0])
            self.assertNotIn("tool_choice", received[0])
            self.assertEqual(received[0]["response_format"]["json_schema"]["schema"]["required"], ["uncertainty", "extra_needs"])
            self.assertIn("Trusted review focus:", received[0]["messages"][1]["content"])
        finally:
            server.shutdown(); server.server_close(); thread.join()

    def test_redirect_is_rejected_before_second_server(self):
        hits = []
        class Capture(BaseHTTPRequestHandler):
            def do_POST(self):
                hits.append(1)
                self.send_response(200)
                self.end_headers()
            def log_message(self, *_args):
                pass
        sink = HTTPServer(("127.0.0.1", 0), Capture)
        sink_thread = threading.Thread(target=sink.serve_forever, daemon=True)
        sink_thread.start()
        class Redirect(BaseHTTPRequestHandler):
            def do_POST(self):
                self.send_response(307)
                self.send_header("Location", f"http://127.0.0.1:{sink.server_port}/review")
                self.end_headers()
            def log_message(self, *_args):
                pass
        first = HTTPServer(("127.0.0.1", 0), Redirect)
        first_thread = threading.Thread(target=first.serve_forever, daemon=True)
        first_thread.start()
        try:
            with self.assertRaises(pilot.Closed) as error:
                reviewer.review(fixture()["file_pages"][0], pilot.load_policy(self.sha), f"http://127.0.0.1:{first.server_port}/review", "fake")
            self.assertEqual(error.exception.code, "review_transport_failed")
            self.assertEqual(hits, [])
        finally:
            first.shutdown(); first.server_close(); first_thread.join()
            sink.shutdown(); sink.server_close(); sink_thread.join()


if __name__ == "__main__":
    unittest.main()
