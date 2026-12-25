import base64
import hashlib
import http.client
import json
import secrets
import tempfile
import threading
import unittest
from pathlib import Path

import campus_find_api as api


class ApiIntegrationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp_directory = tempfile.TemporaryDirectory()
        root = Path(cls.temp_directory.name)
        api.DATABASE_PATH = root / "campus-find.sqlite"
        api.UPLOAD_DIRECTORY = root / "uploads"
        api.ADMIN_EMAILS = {"admin@example.edu"}
        api.initialize_database()
        cls.server = api.ThreadingHTTPServer(("127.0.0.1", 0), api.CampusFindHandler)
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()
        cls.port = cls.server.server_address[1]

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join(timeout=5)
        cls.temp_directory.cleanup()

    def setUp(self):
        with api.connect_database() as database:
            database.execute("DELETE FROM notifications")
            database.execute("DELETE FROM sessions")
            database.execute("DELETE FROM students")
        for photo in api.UPLOAD_DIRECTORY.glob("*"):
            photo.unlink()

    def request(self, method, path, payload=None, cookie=None, headers=None):
        request_headers = dict(headers or {})
        if isinstance(payload, dict):
            request_headers["Content-Type"] = "application/json"
            payload = json.dumps(payload).encode()
        if cookie:
            request_headers["Cookie"] = cookie
        connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        connection.request(method, path, body=payload, headers=request_headers)
        response = connection.getresponse()
        body = response.read()
        response_headers = dict(response.getheaders())
        connection.close()
        decoded = json.loads(body) if body and "application/json" in response_headers.get(
            "Content-Type", ""
        ) else body
        return response.status, decoded, response_headers

    def register(self, email, student_id):
        status, result, headers = self.request(
            "POST",
            "/api/auth/register",
            {
                "name": "Campus Student",
                "email": email,
                "studentId": student_id,
                "password": "campus-find-password",
                "passwordConfirmation": "campus-find-password",
            },
        )
        self.assertEqual(status, 201, result)
        return result["student"], headers["Set-Cookie"].split(";", 1)[0]

    def create_report(self, cookie, fields, photo=None):
        boundary = "campus-find-test-boundary"
        body = bytearray()
        for name, value in fields.items():
            body.extend(
                f"--{boundary}\r\nContent-Disposition: form-data; name=\"{name}\"\r\n\r\n"
                f"{value}\r\n".encode()
            )
        if photo is not None:
            body.extend(
                f"--{boundary}\r\nContent-Disposition: form-data; name=\"photo\"; "
                "filename=\"item.png\"\r\nContent-Type: image/png\r\n\r\n".encode()
            )
            body.extend(photo)
            body.extend(b"\r\n")
        body.extend(f"--{boundary}--\r\n".encode())
        status, result, _ = self.request(
            "POST",
            "/api/reports",
            bytes(body),
            cookie,
            {"Content-Type": f"multipart/form-data; boundary={boundary}"},
        )
        self.assertEqual(status, 201, result)
        return result["report"]

    def test_registration_persists_only_a_password_hash_and_login(self):
        student, cookie = self.register("student@example.edu", "S-100")
        self.assertFalse(student["isAdmin"])
        with api.connect_database() as database:
            saved = database.execute(
                "SELECT password_hash, password_salt FROM students WHERE id = ?",
                (student["id"],),
            ).fetchone()
        self.assertNotEqual(saved["password_hash"], "campus-find-password")
        self.assertNotEqual(saved["password_salt"], "campus-find-password")
        status, session, _ = self.request("GET", "/api/session", cookie=cookie)
        self.assertEqual(status, 200)
        self.assertEqual(session["student"]["email"], student["email"])

    def test_legacy_scrypt_account_is_upgraded_on_login(self):
        student, _ = self.register("legacy@example.edu", "S-108")
        password = "campus-find-password"
        salt = secrets.token_bytes(16)
        old_hash = hashlib.scrypt(
            password.encode(),
            salt=salt,
            n=32768,
            r=8,
            p=1,
            dklen=64,
            maxmem=128 * 1024 * 1024,
        )
        with api.connect_database() as database:
            database.execute(
                """UPDATE students SET password_hash = ?, password_salt = ?
                   WHERE id = ?""",
                (
                    base64.urlsafe_b64encode(old_hash).decode().rstrip("="),
                    base64.urlsafe_b64encode(salt).decode().rstrip("="),
                    student["id"],
                ),
            )
        status, result, _ = self.request(
            "POST",
            "/api/auth/login",
            {"email": "legacy@example.edu", "password": password},
        )
        self.assertEqual(status, 200, result)
        with api.connect_database() as database:
            saved = database.execute(
                "SELECT password_hash FROM students WHERE id = ?",
                (student["id"],),
            ).fetchone()
        upgraded = api.decode_base64url(saved["password_hash"])
        self.assertEqual(len(upgraded), 32)

    def test_possible_matches_notify_the_owner_of_the_lost_report(self):
        owner, owner_cookie = self.register("match-owner@example.edu", "S-109")
        finder, finder_cookie = self.register("match-finder@example.edu", "S-110")
        common = {
            "itemName": "Blue backpack",
            "category": "Bags",
            "description": "A blue backpack with a small name tag",
            "itemDate": "2026-12-25",
        }
        lost = self.create_report(
            owner_cookie,
            {
                **common,
                "type": "Lost",
                "itemTime": "08:30",
                "location": "North Library",
            },
        )
        found = self.create_report(
            finder_cookie,
            {
                **common,
                "type": "Found",
                "itemTime": "",
                "location": "Science Hall",
            },
        )
        status, result, _ = self.request(
            "GET", "/api/notifications", cookie=owner_cookie
        )
        self.assertEqual(status, 200)
        self.assertEqual(result["unreadCount"], 1)
        notification = result["notifications"][0]
        self.assertEqual(notification["type"], "PossibleMatch")
        self.assertEqual(notification["reportId"], found["id"])

    def test_found_report_photo_claim_and_approval_notification(self):
        owner, owner_cookie = self.register("owner@example.edu", "S-101")
        claimant, claimant_cookie = self.register("claimant@example.edu", "S-102")
        png = b"\x89PNG\r\n\x1a\n" + b"verified-image-bytes"
        found = self.create_report(
            owner_cookie,
            {
                "itemName": "Blue wallet",
                "category": "Accessories",
                "type": "Found",
                "description": "Found near the library desk",
                "itemDate": "2026-12-25",
                "itemTime": "",
                "location": "North Library",
            },
            png,
        )
        status, image, headers = self.request(
            "GET", found["photoUrl"], cookie=claimant_cookie
        )
        self.assertEqual(status, 200)
        self.assertEqual(image, png)
        self.assertEqual(headers["Content-Type"], "image/png")

        status, claim_result, _ = self.request(
            "POST",
            f"/api/reports/{found['id']}/claims",
            {"message": "I can identify the card stored in this wallet."},
            claimant_cookie,
        )
        self.assertEqual(status, 201, claim_result)
        claim = claim_result["claimRequest"]
        self.assertTrue(claim["isMyRequest"])
        status, decision, _ = self.request(
            "POST",
            f"/api/claims/{claim['id']}/decision",
            {"decision": "Approved"},
            owner_cookie,
        )
        self.assertEqual(status, 200, decision)
        status, notifications, _ = self.request(
            "GET", "/api/notifications", cookie=claimant_cookie
        )
        self.assertEqual(status, 200)
        self.assertEqual(notifications["unreadCount"], 1)
        self.assertEqual(
            notifications["notifications"][0]["type"], "ClaimApproved"
        )

    def test_contact_request_requires_acceptance_before_chat(self):
        owner, owner_cookie = self.register("contact-owner@example.edu", "S-103")
        visitor, visitor_cookie = self.register(
            "contact-visitor@example.edu", "S-104"
        )
        report = self.create_report(
            owner_cookie,
            {
                "itemName": "Campus keys",
                "category": "Keys",
                "type": "Lost",
                "description": "A small ring of keys with a blue tag",
                "itemDate": "2026-12-25",
                "itemTime": "10:30",
                "location": "Student Centre",
            },
        )
        status, request_result, _ = self.request(
            "POST",
            f"/api/reports/{report['id']}/contact-requests",
            {"message": "I found a set of keys near the main desk."},
            visitor_cookie,
        )
        self.assertEqual(status, 201, request_result)
        contact_id = request_result["contactRequest"]["id"]
        status, error, _ = self.request(
            "GET", f"/api/contacts/{contact_id}/messages", cookie=visitor_cookie
        )
        self.assertEqual(status, 409, error)
        status, accepted, _ = self.request(
            "POST",
            f"/api/contacts/{contact_id}/decision",
            {"decision": "Accepted"},
            owner_cookie,
        )
        self.assertEqual(status, 200, accepted)
        status, sent, _ = self.request(
            "POST",
            f"/api/contacts/{contact_id}/messages",
            {"message": "I can meet by the main desk."},
            visitor_cookie,
        )
        self.assertEqual(status, 201, sent)
        self.assertTrue(sent["message"]["isMine"])

    def test_admin_routes_are_protected_and_disable_student_sessions(self):
        student, student_cookie = self.register("user@example.edu", "S-105")
        admin, admin_cookie = self.register("admin@example.edu", "S-106")
        self.assertTrue(admin["isAdmin"])
        status, error, _ = self.request(
            "GET", "/api/admin/overview", cookie=student_cookie
        )
        self.assertEqual(status, 403, error)
        status, overview, _ = self.request(
            "GET", "/api/admin/overview", cookie=admin_cookie
        )
        self.assertEqual(status, 200)
        self.assertEqual(overview["statistics"]["students"], 2)
        status, changed, _ = self.request(
            "PATCH",
            f"/api/admin/students/{student['id']}/status",
            {"status": "Disabled"},
            admin_cookie,
        )
        self.assertEqual(status, 200, changed)
        status, error, _ = self.request(
            "GET", "/api/reports", cookie=student_cookie
        )
        self.assertEqual(status, 401, error)

    def test_profile_and_item_input_are_validated(self):
        student, cookie = self.register("profile@example.edu", "S-107")
        status, error, _ = self.request(
            "PATCH",
            "/api/profile",
            {"name": "x", "studentId": "S-107"},
            cookie,
        )
        self.assertEqual(status, 400, error)
        status, updated, _ = self.request(
            "PATCH",
            "/api/profile",
            {"name": "Updated Student", "studentId": "S-107"},
            cookie,
        )
        self.assertEqual(status, 200)
        self.assertEqual(updated["student"]["name"], "Updated Student")


if __name__ == "__main__":
    unittest.main()
