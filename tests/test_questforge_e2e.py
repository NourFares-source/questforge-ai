import io
import json
import socket
import subprocess
import time
import unittest
import urllib.error
import urllib.request
from pathlib import Path
from PIL import Image

REPO_ROOT = Path(__file__).resolve().parent.parent
PHP_API_DIR = REPO_ROOT / "php-api"


def make_png_bytes(color: tuple[int, int, int], size: tuple[int, int] = (240, 180)) -> bytes:
    img = Image.new("RGB", size, color=color)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def find_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def is_port_open(host: str, port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.settimeout(0.25)
        return s.connect_ex((host, port)) == 0


def http_json(
    url: str,
    method: str = "GET",
    payload: dict | None = None,
    headers: dict[str, str] | None = None,
) -> tuple[int, dict]:
    req_headers = dict(headers or {})
    data: bytes | None = None
    if payload is not None:
        req_headers.setdefault("Content-Type", "application/json")
        data = json.dumps(payload).encode("utf-8")

    req = urllib.request.Request(url, data=data, headers=req_headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=25) as resp:
            body = resp.read().decode("utf-8")
            return resp.status, json.loads(body)
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8")
        try:
            parsed = json.loads(body)
        except json.JSONDecodeError:
            parsed = {"raw": body}
        return exc.code, parsed


def http_multipart_photo(
    url: str,
    fields: dict[str, str],
    field_name: str,
    filename: str,
    file_bytes: bytes,
    mime_type: str = "image/png",
    headers: dict[str, str] | None = None,
) -> tuple[int, dict]:
    boundary = "----QuestForgeBoundary7MA4YWxkTrZu0gW"
    parts: list[bytes] = []

    for k, v in fields.items():
        parts.append(
            f"--{boundary}\r\n"
            f'Content-Disposition: form-data; name="{k}"\r\n\r\n'
            f"{v}\r\n".encode("utf-8")
        )

    parts.append(
        f"--{boundary}\r\n"
        f'Content-Disposition: form-data; name="{field_name}"; filename="{filename}"\r\n'
        f"Content-Type: {mime_type}\r\n\r\n".encode("utf-8")
        + file_bytes
        + b"\r\n"
    )
    parts.append(f"--{boundary}--\r\n".encode("utf-8"))
    body = b"".join(parts)

    req_headers = {"Content-Type": f"multipart/form-data; boundary={boundary}"}
    if headers:
        req_headers.update(headers)

    req = urllib.request.Request(url, data=body, headers=req_headers, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=45) as resp:
            return resp.status, json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode("utf-8")
        try:
            parsed = json.loads(raw)
        except json.JSONDecodeError:
            parsed = {"raw": raw}
        return exc.code, parsed


class QuestForgeE2ETests(unittest.TestCase):
    proc: subprocess.Popen | None = None
    api_base: str = "http://127.0.0.1:8080/api"

    @classmethod
    def setUpClass(cls) -> None:
        if is_port_open("127.0.0.1", 8080):
            cls.api_base = "http://127.0.0.1:8080/api"
        else:
            port = find_free_port()
            cls.api_base = f"http://127.0.0.1:{port}/api"
            cls.proc = subprocess.Popen(
                ["php", "-S", f"127.0.0.1:{port}"],
                cwd=str(PHP_API_DIR),
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
            )
            deadline = time.time() + 6.0
            while time.time() < deadline and not is_port_open("127.0.0.1", port):
                time.sleep(0.1)
            if not is_port_open("127.0.0.1", port):
                raise RuntimeError("Failed to start local PHP server for E2E tests.")

    @classmethod
    def tearDownClass(cls) -> None:
        if cls.proc is not None:
            cls.proc.terminate()
            cls.proc.wait(timeout=5)

    def test_01_leaderboard_and_curfew_lock(self) -> None:
        status, lb = http_json(f"{self.api_base}/leaderboard.php")
        self.assertEqual(status, 200)
        self.assertGreaterEqual(lb.get("count", 0), 1)
        self.assertLessEqual(lb.get("count", 0), 50)

        c_status, c_body = http_json(
            f"{self.api_base}/quests.php",
            method="POST",
            payload={"action": "accept", "user_id": 1, "daily_quest_id": 1},
            headers={"X-Demo-Time": "20:30"},
        )
        self.assertEqual(c_status, 403)
        self.assertEqual(c_body.get("error"), "CURFEW_LOCKED")

    def test_02_register_assign_accept_retry_and_duplicate_hash(self) -> None:
        unique_user = f"e2e_kid_{int(time.time())}"
        reg_status, reg_body = http_json(
            f"{self.api_base}/auth.php",
            method="POST",
            payload={
                "action": "register",
                "username": unique_user,
                "password": "TestPassword123!",
                "display_name": "E2E Kid",
                "age_group": "9-11",
                "avatar_emoji": "🦊",
                "demo_time": "14:00",
            },
        )
        self.assertEqual(reg_status, 201)
        user_id = int(reg_body["user"]["id"])

        q_status, q_body = http_json(
            f"{self.api_base}/quests.php?user_id={user_id}&demo_time=14:00"
        )
        self.assertEqual(q_status, 200)
        quests = q_body.get("quests", [])
        self.assertEqual(len(quests), 2)

        first_quest = quests[0]
        dq_id = int(first_quest["daily_quest_id"])

        acc_status, acc_body = http_json(
            f"{self.api_base}/quests.php",
            method="POST",
            payload={
                "action": "accept",
                "user_id": user_id,
                "daily_quest_id": dq_id,
                "demo_time": "14:00",
            },
        )
        self.assertEqual(acc_status, 200)
        self.assertEqual(acc_body.get("status"), "accepted")

        img_a = make_png_bytes((220, 90, 90))
        s1_status, s1_body = http_multipart_photo(
            f"{self.api_base}/submit.php",
            fields={"user_id": str(user_id), "daily_quest_id": str(dq_id), "demo_time": "14:00"},
            field_name="photo",
            filename="attempt1.png",
            file_bytes=img_a,
        )
        self.assertEqual(s1_status, 200)
        self.assertEqual(s1_body.get("attempt_number"), 1)
        self.assertIn(s1_body.get("status"), ["passed", "retry_pending"])

        if s1_body.get("status") == "retry_pending":
            s2_status, s2_body = http_multipart_photo(
                f"{self.api_base}/submit.php",
                fields={"user_id": str(user_id), "daily_quest_id": str(dq_id), "demo_time": "14:00"},
                field_name="photo",
                filename="attempt1_copy.png",
                file_bytes=img_a,
            )
            self.assertEqual(s2_status, 200)
            self.assertEqual(s2_body.get("attempt_number"), 2)
            self.assertTrue(s2_body.get("is_duplicate_hash"))
            self.assertEqual(s2_body.get("status"), "failed_final")

            s3_status, _ = http_multipart_photo(
                f"{self.api_base}/submit.php",
                fields={"user_id": str(user_id), "daily_quest_id": str(dq_id), "demo_time": "14:00"},
                field_name="photo",
                filename="attempt3.png",
                file_bytes=make_png_bytes((80, 200, 120)),
            )
            self.assertEqual(s3_status, 409)

        u_status, u_body = http_json(f"{self.api_base}/usage.php?user_id={user_id}")
        self.assertEqual(u_status, 200)
        self.assertGreaterEqual(u_body.get("summary", {}).get("total_calls", 0), 1)


if __name__ == "__main__":
    unittest.main(verbosity=2)