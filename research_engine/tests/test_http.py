"""Exercise the real FastAPI server when its dependencies are installed."""
import importlib.util
import json
import os
import secrets
import socket
import subprocess
import sys
import time
import unittest
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen


@unittest.skipUnless(importlib.util.find_spec("fastapi") and importlib.util.find_spec("uvicorn"),
                     "FastAPI and Uvicorn are not installed")
class HttpTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        cls.url = f"http://127.0.0.1:{port}"
        cls.token = secrets.token_hex(32)
        cls.server = subprocess.Popen(
            [sys.executable, "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", str(port)],
            cwd=Path(__file__).resolve().parents[1],
            env={**os.environ, "PYTHON_ENGINE_TOKEN": cls.token},
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )
        for _ in range(100):
            try:
                with urlopen(cls.url + "/health", timeout=1) as response:
                    if response.status == 200:
                        return
            except (URLError, TimeoutError):
                time.sleep(0.1)
        cls.server.terminate()
        cls.server.wait(timeout=5)
        raise RuntimeError("FastAPI server did not start")

    @classmethod
    def tearDownClass(cls):
        cls.server.terminate()
        cls.server.wait(timeout=5)

    def test_plan_requires_token(self):
        request = Request(self.url + "/plan", data=json.dumps({"claim": "Remote work improves productivity"}).encode(),
                          headers={"Content-Type": "application/json"})
        with self.assertRaises(HTTPError) as error:
            urlopen(request, timeout=5)
        with error.exception as response:
            self.assertEqual(response.code, 401)

    def test_authenticated_plan(self):
        request = Request(self.url + "/plan", data=json.dumps({"claim": "Remote work improves productivity"}).encode(),
                          headers={"Content-Type": "application/json", "Authorization": "Bearer " + self.token})
        with urlopen(request, timeout=5) as response:
            plan = json.load(response)
        self.assertEqual(plan["claim"], "Remote work improves productivity")
        self.assertEqual(len(plan["questions"]), 3)

    def test_validation_does_not_echo_request_secrets(self):
        request = Request(self.url + "/plan", data=json.dumps({
            "claim": "Remote work improves productivity",
            "settings": {"provider": "invalid", "model": "test", "apiKey": "private-fixture"},
        }).encode(), headers={"Content-Type": "application/json",
                            "Authorization": "Bearer " + self.token})
        with self.assertRaises(HTTPError) as error:
            urlopen(request, timeout=5)
        with error.exception as response:
            self.assertEqual(response.code, 422)
            self.assertEqual(json.load(response), {"detail": "Invalid research request."})
