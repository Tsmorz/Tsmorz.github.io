"""Loopback bridge boundaries, using only fake camera replies."""

import importlib.util
import json
from pathlib import Path
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location("bridge", ROOT / "robo-task" / "camera-bridge.py")
bridge = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(bridge)


class FakeCamera(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        pass

    def do_GET(self):
        if self.path == "/identity":
            value = {"camera_id": "p4-test"}
        elif self.path == "/poses":
            value = {"seq": 1, "t_us": 1000, "objects": []}
        else:
            self.send_error(404)
            return
        payload = json.dumps(value).encode()
        self.send_response(200)
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)


class BridgeTests(unittest.TestCase):
    def test_only_local_targets_and_no_credentials_or_paths(self):
        for value in ("example.com", "https://192.168.1.2", "http://secret@192.168.1.2", "192.168.1.2/ota", "192.168.1.2?token=secret", "8.8.8.8", "p4-ir-x.local/#token"):
            with self.subTest(value=value), self.assertRaises(ValueError):
                bridge.camera_target(value)
        resolve = lambda *a, **k: [(2, 1, 6, "", ("192.168.1.2", 80))]
        target = bridge.camera_target("p4-ir-test.local", resolve)
        self.assertEqual(target["base"], "http://192.168.1.2:80")
        self.assertEqual(target["host"], "p4-ir-test.local")
        with self.assertRaises(ValueError):
            bridge.camera_target("p4-ir-test.local", lambda *a, **k: [(2, 1, 6, "", ("8.8.8.8", 80))])

    def test_proxy_reads_only_fixed_routes_and_refuses_other_origins(self):
        camera = ThreadingHTTPServer(("127.0.0.1", 0), FakeCamera)
        threading.Thread(target=camera.serve_forever, daemon=True).start()
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / "robo-task").mkdir()
            (root / "robo-task" / "index.html").write_text("robo-task")
            (root / "secret").write_text("private")
            target = bridge.camera_target("127.0.0.1:" + str(camera.server_port))
            server = bridge.serve(target, root, port=0)
            threading.Thread(target=server.serve_forever, daemon=True).start()
            base = "http://127.0.0.1:" + str(server.server_port)
            try:
                with urllib.request.urlopen(base + "/api/camera/poses") as reply:
                    self.assertEqual(json.load(reply)["seq"], 1)
                    self.assertEqual(reply.headers["Cache-Control"], "no-store")
                    self.assertIsNone(reply.headers.get("Access-Control-Allow-Origin"))
                with urllib.request.urlopen(base + "/robo-task/") as reply:
                    self.assertEqual(reply.read(), b"robo-task")
                for path, code in (("/api/camera/poses?url=http://8.8.8.8", 400), ("/api/camera/ota", 404), ("/secret", 404), ("/robo-task/%2e%2e/secret", 404)):
                    with self.subTest(path=path), self.assertRaises(urllib.error.HTTPError) as error:
                        urllib.request.urlopen(base + path)
                    self.assertEqual(error.exception.code, code)
                for headers in ({"Origin": "https://evil.example"}, {"Host": "evil.example:" + str(server.server_port)}):
                    with self.assertRaises(urllib.error.HTTPError) as error:
                        urllib.request.urlopen(urllib.request.Request(base + "/api/camera/poses", headers=headers))
                    self.assertEqual(error.exception.code, 403)
                with self.assertRaises(urllib.error.HTTPError) as error:
                    urllib.request.urlopen(urllib.request.Request(base + "/api/camera/poses", data=b"{}"))
                self.assertEqual(error.exception.code, 405)
            finally:
                server.shutdown()
                server.server_close()
        camera.shutdown()
        camera.server_close()


if __name__ == "__main__":
    unittest.main()
