#!/usr/bin/env python3
"""Campus Find API: Python standard library, SQLite, and the Flutter client."""

from __future__ import annotations

import base64
from contextlib import contextmanager
import hashlib
import hmac
import json
import mimetypes
import os
import re
import secrets
import sqlite3
import sys
import time
import traceback
from datetime import date
from email import policy
from email.parser import BytesParser
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Iterator
from urllib.parse import unquote, urlsplit


PROJECT_ROOT = Path(__file__).resolve().parent.parent
DATABASE_PATH = Path(
    os.environ.get("DATABASE_PATH", str(PROJECT_ROOT / "data" / "campus-find.sqlite"))
)
UPLOAD_DIRECTORY = Path(
    os.environ.get("UPLOAD_DIRECTORY", str(PROJECT_ROOT / "data" / "uploads"))
)
SESSION_COOKIE = "campus_find_session"
SESSION_SECONDS = 7 * 24 * 60 * 60
MAX_REQUEST_BYTES = 6 * 1024 * 1024
MAX_PHOTO_BYTES = 5 * 1024 * 1024
PBKDF2_ITERATIONS = 310_000
CATEGORIES = {"Electronics", "Books", "ID cards", "Bags", "Keys", "Accessories"}
ADMIN_EMAILS = {
    value.strip().lower()
    for value in os.environ.get(
        "CAMPUS_FIND_ADMIN_EMAILS", os.environ.get("ADMIN_EMAILS", "")
    ).split(",")
    if value.strip()
}
ALLOWED_ORIGINS = {
    value.strip()
    for value in os.environ.get(
        "CAMPUS_FIND_ALLOWED_ORIGINS",
        "http://localhost:5173,http://127.0.0.1:5173,"
        "http://localhost:8000,http://127.0.0.1:8000",
    ).split(",")
    if value.strip()
}

SCHEMA = """
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS students (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL COLLATE NOCASE UNIQUE,
  student_id TEXT NOT NULL COLLATE NOCASE UNIQUE,
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  account_status TEXT NOT NULL DEFAULT 'Active',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at);
CREATE TABLE IF NOT EXISTS reports (
  id INTEGER PRIMARY KEY,
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  item_name TEXT NOT NULL,
  category TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('Lost', 'Found')),
  description TEXT NOT NULL,
  item_date TEXT NOT NULL,
  item_time TEXT,
  location TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Open' CHECK (status IN ('Open', 'Claimed')),
  moderation_status TEXT NOT NULL DEFAULT 'Approved',
  claimed_by INTEGER REFERENCES students(id),
  photo_filename TEXT,
  photo_mime TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS reports_student_created ON reports(student_id, created_at DESC);
CREATE TABLE IF NOT EXISTS claim_requests (
  id INTEGER PRIMARY KEY,
  report_id INTEGER NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  requester_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'Pending'
    CHECK (status IN ('Pending', 'Approved', 'Rejected')),
  message TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  decided_at TEXT,
  decided_by INTEGER REFERENCES students(id)
);
CREATE UNIQUE INDEX IF NOT EXISTS claim_requests_one_approval
  ON claim_requests(report_id) WHERE status = 'Approved';
CREATE UNIQUE INDEX IF NOT EXISTS claim_requests_one_pending_per_student
  ON claim_requests(report_id, requester_id) WHERE status = 'Pending';
CREATE TABLE IF NOT EXISTS contact_requests (
  id INTEGER PRIMARY KEY,
  report_id INTEGER NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  requester_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  recipient_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'Pending'
    CHECK (status IN ('Pending', 'Accepted', 'Declined')),
  message TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS contact_requests_one_active_thread
  ON contact_requests(report_id, requester_id) WHERE status IN ('Pending', 'Accepted');
CREATE INDEX IF NOT EXISTS contact_requests_recipient
  ON contact_requests(recipient_id, updated_at DESC);
CREATE TABLE IF NOT EXISTS contact_messages (
  id INTEGER PRIMARY KEY,
  contact_request_id INTEGER NOT NULL REFERENCES contact_requests(id) ON DELETE CASCADE,
  sender_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  message TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS contact_messages_thread
  ON contact_messages(contact_request_id, created_at, id);
CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY,
  recipient_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('ClaimApproved', 'ClaimRejected', 'PossibleMatch')),
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  related_report_id INTEGER REFERENCES reports(id) ON DELETE SET NULL,
  event_key TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  read_at TEXT
);
CREATE INDEX IF NOT EXISTS notifications_recipient_unread
  ON notifications(recipient_id, read_at, created_at DESC);
"""


class ApiError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status
        self.message = message


@contextmanager
def connect_database() -> Iterator[sqlite3.Connection]:
    DATABASE_PATH.parent.mkdir(parents=True, exist_ok=True)
    connection = sqlite3.connect(DATABASE_PATH, timeout=10)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys = ON")
    connection.execute("PRAGMA busy_timeout = 10000")
    try:
        yield connection
        connection.commit()
    except BaseException:
        connection.rollback()
        raise
    finally:
        connection.close()


def initialize_database() -> None:
    UPLOAD_DIRECTORY.mkdir(parents=True, exist_ok=True)
    with connect_database() as connection:
        connection.executescript(SCHEMA)
        connection.execute("DELETE FROM sessions WHERE expires_at <= ?", (now_ms(),))


def now_ms() -> int:
    return int(time.time() * 1000)


def public_student(student: sqlite3.Row | dict) -> dict:
    return {
        "id": student["id"],
        "name": student["name"],
        "email": student["email"],
        "studentId": student["student_id"],
        "isAdmin": student["email"].lower() in ADMIN_EMAILS,
    }


def public_report(report: sqlite3.Row | dict) -> dict:
    return {
        "id": report["id"],
        "itemName": report["item_name"],
        "category": report["category"],
        "type": report["type"],
        "description": report["description"],
        "itemDate": report["item_date"],
        "itemTime": report["item_time"],
        "location": report["location"],
        "status": report["status"] or "Open",
        "moderationStatus": report["moderation_status"] or "Approved",
        "photoUrl": f"/api/reports/{report['id']}/photo"
        if report["photo_filename"]
        else None,
        "createdAt": report["created_at"],
    }


def matching_words(value: str) -> set[str]:
    ignored = {
        "and", "for", "from", "item", "lost", "near", "the", "with",
        "found", "campus", "building", "hall",
    }
    return {
        word for word in re.split(r"[^a-z0-9]+", value.lower())
        if len(word) >= 3 and word not in ignored
    }


def add_notification(
    connection: sqlite3.Connection,
    recipient_id: int,
    kind: str,
    title: str,
    message: str,
    report_id: int | None,
    event_key: str,
) -> None:
    connection.execute(
        """INSERT OR IGNORE INTO notifications
           (recipient_id, type, title, message, related_report_id, event_key)
           VALUES (?, ?, ?, ?, ?, ?)""",
        (recipient_id, kind, title, message, report_id, event_key),
    )


class CampusFindHandler(BaseHTTPRequestHandler):
    server_version = "CampusFindPython/1.0"
    sys_version = ""

    def log_message(self, format_string: str, *args) -> None:
        sys.stderr.write(
            "%s - %s\n" % (self.address_string(), format_string % args)
        )

    def _headers(self) -> None:
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cache-Control", "no-store")
        origin = self.headers.get("Origin")
        if self._origin_allowed(origin):
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Access-Control-Allow-Credentials", "true")
            self.send_header("Vary", "Origin")
        self.send_header(
            "Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS"
        )
        self.send_header(
            "Access-Control-Allow-Headers", "Content-Type, Authorization"
        )
        self.send_header("Access-Control-Max-Age", "600")

    @staticmethod
    def _origin_allowed(origin: str | None) -> bool:
        if not origin:
            return False
        if origin in ALLOWED_ORIGINS:
            return True
        parsed = urlsplit(origin)
        return (
            parsed.scheme == "http"
            and parsed.hostname in {"localhost", "127.0.0.1"}
            and parsed.port is not None
            and not parsed.path
            and not parsed.query
            and not parsed.fragment
        )

    def _error(self, status: int, message: str) -> None:
        self._send(status, {"error": message})

    def _read_body(self) -> bytes:
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError as error:
            raise ApiError(400, "Invalid request length.") from error
        if length < 0 or length > MAX_REQUEST_BYTES:
            raise ApiError(413, "The request is too large.")
        return self.rfile.read(length) if length else b""

    def _json_body(self) -> dict:
        content_type = self.headers.get("Content-Type", "").split(";", 1)[0].lower()
        if content_type != "application/json":
            raise ApiError(415, "Requests must use JSON or multipart form data.")
        try:
            value = json.loads(self._read_body() or b"{}")
        except (UnicodeDecodeError, json.JSONDecodeError) as error:
            raise ApiError(400, "Request body must contain valid JSON.") from error
        if not isinstance(value, dict):
            raise ApiError(400, "Request body must be a JSON object.")
        return value

    def _multipart_body(self) -> tuple[dict, tuple[bytes, str] | None]:
        content_type = self.headers.get("Content-Type", "")
        if not content_type.lower().startswith("multipart/form-data;"):
            raise ApiError(415, "Requests must use JSON or multipart form data.")
        raw = (
            b"Content-Type: "
            + content_type.encode("ascii", "strict")
            + b"\r\nMIME-Version: 1.0\r\n\r\n"
            + self._read_body()
        )
        message = BytesParser(policy=policy.default).parsebytes(raw)
        fields: dict[str, str] = {}
        photo = None
        for part in message.iter_parts():
            disposition = part.get_content_disposition()
            name = part.get_param("name", header="content-disposition")
            payload = part.get_payload(decode=True) or b""
            if disposition != "form-data" or not name:
                continue
            filename = part.get_filename()
            if name == "photo" and filename:
                if len(payload) > MAX_PHOTO_BYTES:
                    raise ApiError(413, "Photos must be 5 MB or smaller.")
                photo = (payload, filename)
            elif len(payload) <= 10_000:
                fields[name] = payload.decode("utf-8", "replace")
        return fields, photo

    def _cookie_token(self) -> str:
        for entry in self.headers.get("Cookie", "").split(";"):
            name, separator, value = entry.strip().partition("=")
            if separator and name == SESSION_COOKIE:
                return value
        return ""

    def _current_student(self, connection: sqlite3.Connection) -> dict | None:
        token = self._cookie_token()
        if not token:
            return None
        row = connection.execute(
            """SELECT students.*, sessions.expires_at
               FROM sessions JOIN students ON students.id = sessions.student_id
               WHERE sessions.token_hash = ?""",
            (hashlib.sha256(token.encode("ascii", "ignore")).hexdigest(),),
        ).fetchone()
        if not row or row["expires_at"] <= now_ms():
            if row:
                connection.execute(
                    "DELETE FROM sessions WHERE token_hash = ?",
                    (hashlib.sha256(token.encode("ascii", "ignore")).hexdigest(),),
                )
            return None
        if row["account_status"] != "Active":
            raise ApiError(
                403,
                "Your account is currently disabled. Contact a campus administrator.",
            )
        return public_student(row)

    def _require_student(self, connection: sqlite3.Connection) -> dict:
        student = self._current_student(connection)
        if not student:
            raise ApiError(401, "Please sign in to continue.")
        return student

    def _require_admin(self, student: dict) -> None:
        if not student["isAdmin"]:
            raise ApiError(403, "Administrator access is required.")

    def _set_session(self, connection: sqlite3.Connection, student_id: int) -> None:
        token = secrets.token_urlsafe(32)
        token_hash = hashlib.sha256(token.encode("ascii")).hexdigest()
        connection.execute(
            "INSERT INTO sessions (token_hash, student_id, expires_at) VALUES (?, ?, ?)",
            (token_hash, student_id, now_ms() + SESSION_SECONDS * 1000),
        )
        self._session_cookie(
            f"{SESSION_COOKIE}={token}; Path=/; HttpOnly; SameSite=Lax; "
            f"Max-Age={SESSION_SECONDS}"
        )

    def _session_cookie(self, value: str) -> None:
        self._cookie_to_send = value

    def _respond(self, status: int, value=None, content_type="application/json") -> None:
        self.send_response(status)
        self._headers()
        if hasattr(self, "_cookie_to_send"):
            self.send_header("Set-Cookie", self._cookie_to_send)
            del self._cookie_to_send
        if content_type == "application/json":
            body = b"" if value is None else json.dumps(
                value, ensure_ascii=False
            ).encode("utf-8")
        elif isinstance(value, str):
            body = value.encode("utf-8")
        else:
            body = value or b""
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        if body:
            self.wfile.write(body)

    def _route(self) -> None:
        try:
            self._dispatch()
        except ApiError as error:
            self._respond(error.status, {"error": error.message})
        except (BrokenPipeError, ConnectionResetError):
            return
        except Exception:
            traceback.print_exc()
            self._respond(500, {"error": "Something went wrong. Please try again."})

    def _dispatch(self) -> None:
        method = self.command
        path = unquote(urlsplit(self.path).path)
        origin = self.headers.get("Origin")
        if origin and not self._origin_allowed(origin):
            raise ApiError(403, "Request origin is not allowed.")
        with connect_database() as connection:
            if method == "OPTIONS":
                self._respond(HTTPStatus.NO_CONTENT)
                return
            if method == "GET" and path == "/api/config":
                self._respond(200, {"storageMode": "python-sqlite"})
                return
            if method == "POST" and path == "/api/auth/register":
                self._register(connection)
                return
            if method == "POST" and path == "/api/auth/login":
                self._login(connection)
                return
            if method == "POST" and path == "/api/auth/logout":
                token = self._cookie_token()
                if token:
                    connection.execute(
                        "DELETE FROM sessions WHERE token_hash = ?",
                        (hashlib.sha256(token.encode("ascii", "ignore")).hexdigest(),),
                    )
                self._session_cookie(
                    f"{SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0"
                )
                self._respond(HTTPStatus.NO_CONTENT)
                return
            if method == "GET" and path == "/api/session":
                student = self._current_student(connection)
                self._respond(200, {"student": student})
                return
            if not path.startswith("/api/"):
                raise ApiError(404, "API endpoint not found.")
            student = self._require_student(connection)
            segments = path.strip("/").split("/")
            self._dispatch_authenticated(connection, method, segments, student)

    def _register(self, connection: sqlite3.Connection) -> None:
        body = self._json_body()
        name = clean_string(body.get("name"))
        email = clean_string(body.get("email")).lower()
        student_id = clean_string(body.get("studentId"))
        password = body.get("password")
        confirmation = body.get("passwordConfirmation")
        if not 2 <= len(name) <= 80:
            raise ApiError(400, "Enter a name between 2 and 80 characters.")
        if len(email) > 254 or not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", email):
            raise ApiError(400, "Enter a valid college email address.")
        if not 2 <= len(student_id) <= 40:
            raise ApiError(400, "Enter a student ID between 2 and 40 characters.")
        if not isinstance(password, str) or not 10 <= len(password) <= 128:
            raise ApiError(400, "Your password must be between 10 and 128 characters.")
        if password != confirmation:
            raise ApiError(400, "The passwords do not match.")
        salt = secrets.token_bytes(16)
        password_hash = hashlib.pbkdf2_hmac(
            "sha256", password.encode("utf-8"), salt, PBKDF2_ITERATIONS
        )
        try:
            cursor = connection.execute(
                """INSERT INTO students
                   (name, email, student_id, password_hash, password_salt)
                   VALUES (?, ?, ?, ?, ?)""",
                (
                    name,
                    email,
                    student_id,
                    base64.urlsafe_b64encode(password_hash).decode("ascii"),
                    base64.urlsafe_b64encode(salt).decode("ascii"),
                ),
            )
        except sqlite3.IntegrityError as error:
            raise ApiError(
                409, "That college email or student ID is already registered."
            ) from error
        student = connection.execute(
            "SELECT * FROM students WHERE id = ?", (cursor.lastrowid,)
        ).fetchone()
        self._set_session(connection, cursor.lastrowid)
        self._respond(201, {"student": public_student(student)})

    def _login(self, connection: sqlite3.Connection) -> None:
        body = self._json_body()
        email = clean_string(body.get("email")).lower()
        password = body.get("password")
        student = connection.execute(
            "SELECT * FROM students WHERE email = ?", (email,)
        ).fetchone()
        if not isinstance(password, str) or len(password) > 128 or not student:
            hashlib.pbkdf2_hmac(
                "sha256", b"invalid-password", b"campus-find-dummy", PBKDF2_ITERATIONS
            )
            raise ApiError(401, "Email or password is incorrect.")
        salt = decode_base64url(student["password_salt"])
        expected = decode_base64url(student["password_hash"])
        if len(expected) == 64:
            actual = hashlib.scrypt(
                password.encode("utf-8"),
                salt=salt,
                n=32768,
                r=8,
                p=1,
                dklen=64,
                maxmem=128 * 1024 * 1024,
            )
            if not hmac.compare_digest(actual, expected):
                raise ApiError(401, "Email or password is incorrect.")
            replacement_salt = secrets.token_bytes(16)
            replacement_hash = hashlib.pbkdf2_hmac(
                "sha256",
                password.encode("utf-8"),
                replacement_salt,
                PBKDF2_ITERATIONS,
            )
            connection.execute(
                """UPDATE students SET password_hash = ?, password_salt = ?
                   WHERE id = ?""",
                (
                    base64.urlsafe_b64encode(replacement_hash).decode("ascii"),
                    base64.urlsafe_b64encode(replacement_salt).decode("ascii"),
                    student["id"],
                ),
            )
        else:
            actual = hashlib.pbkdf2_hmac(
                "sha256", password.encode("utf-8"), salt, PBKDF2_ITERATIONS
            )
            if not hmac.compare_digest(actual, expected):
                raise ApiError(401, "Email or password is incorrect.")
        if student["account_status"] != "Active":
            raise ApiError(
                403,
                "Your account is currently disabled. Contact a campus administrator.",
            )
        self._set_session(connection, student["id"])
        self._respond(200, {"student": public_student(student)})

    def _dispatch_authenticated(
        self,
        connection: sqlite3.Connection,
        method: str,
        segments: list[str],
        student: dict,
    ) -> None:
        path = "/" + "/".join(segments)
        if method == "GET" and path == "/api/dashboard":
            self._respond(200, {"student": student})
        elif method == "PATCH" and path == "/api/profile":
            self._update_profile(connection, student)
        elif method == "GET" and path in {
            "/api/reports",
            "/api/community/reports",
        }:
            self._list_reports(connection, path, student)
        elif method == "POST" and path == "/api/reports":
            self._create_report(connection, student)
        elif method == "GET" and path == "/api/claims":
            self._list_claims(connection, student)
        elif method == "POST" and len(segments) == 4 and segments[:2] == ["api", "reports"] and segments[3] == "claims":
            self._create_claim(connection, segments[2], student)
        elif method == "POST" and len(segments) == 4 and segments[:2] == ["api", "claims"] and segments[3] == "decision":
            self._decide_claim(connection, segments[2], student)
        elif method == "GET" and path == "/api/notifications":
            self._list_notifications(connection, student)
        elif method == "POST" and path == "/api/notifications/read-all":
            connection.execute(
                "UPDATE notifications SET read_at = CURRENT_TIMESTAMP WHERE recipient_id = ? AND read_at IS NULL",
                (student["id"],),
            )
            self._respond(HTTPStatus.NO_CONTENT)
        elif method == "PATCH" and len(segments) == 4 and segments[:2] == ["api", "notifications"] and segments[3] == "read":
            self._read_notification(connection, segments[2], student)
        elif method == "GET" and path == "/api/contacts":
            self._list_contacts(connection, student)
        elif method == "POST" and len(segments) == 4 and segments[:2] == ["api", "reports"] and segments[3] == "contact-requests":
            self._create_contact(connection, segments[2], student)
        elif method == "POST" and len(segments) == 4 and segments[:2] == ["api", "contacts"] and segments[3] == "decision":
            self._decide_contact(connection, segments[2], student)
        elif len(segments) == 4 and segments[:2] == ["api", "contacts"] and segments[3] == "messages":
            self._contact_messages(connection, method, segments[2], student)
        elif method == "GET" and len(segments) == 4 and segments[:2] == ["api", "reports"] and segments[3] == "photo":
            self._report_photo(connection, segments[2])
        elif method == "GET" and path == "/api/admin/overview":
            self._admin_overview(connection, student)
        elif method == "PATCH" and len(segments) == 5 and segments[:3] == ["api", "admin", "reports"] and segments[4] == "moderation":
            self._moderate_report(connection, segments[3], student)
        elif method == "DELETE" and len(segments) == 4 and segments[:3] == ["api", "admin", "reports"]:
            self._delete_report(connection, segments[3], student)
        elif method == "PATCH" and len(segments) == 5 and segments[:3] == ["api", "admin", "students"] and segments[4] == "status":
            self._update_student_status(connection, segments[3], student)
        else:
            raise ApiError(404, "API endpoint not found.")

    def _update_profile(self, connection: sqlite3.Connection, student: dict) -> None:
        body = self._json_body()
        name = clean_string(body.get("name"))
        student_id = clean_string(body.get("studentId"))
        if not 2 <= len(name) <= 80:
            raise ApiError(400, "Enter a name between 2 and 80 characters.")
        if not 2 <= len(student_id) <= 40:
            raise ApiError(400, "Enter a student ID between 2 and 40 characters.")
        try:
            connection.execute(
                "UPDATE students SET name = ?, student_id = ? WHERE id = ?",
                (name, student_id, student["id"]),
            )
        except sqlite3.IntegrityError as error:
            raise ApiError(409, "That student ID is already in use.") from error
        row = connection.execute(
            "SELECT * FROM students WHERE id = ?", (student["id"],)
        ).fetchone()
        self._respond(200, {"student": public_student(row)})

    def _list_reports(
        self, connection: sqlite3.Connection, path: str, student: dict
    ) -> None:
        if path == "/api/reports":
            rows = connection.execute(
                """SELECT * FROM reports WHERE student_id = ?
                   ORDER BY created_at DESC, id DESC""",
                (student["id"],),
            ).fetchall()
            self._respond(200, {"reports": [public_report(row) for row in rows]})
            return
        rows = connection.execute(
            """SELECT reports.*, students.name AS student_name
               FROM reports JOIN students ON students.id = reports.student_id
               WHERE reports.moderation_status = 'Approved'
               ORDER BY reports.created_at DESC, reports.id DESC LIMIT 100"""
        ).fetchall()
        self._respond(
            200,
            {
                "reports": [
                    {**public_report(row), "studentName": row["student_name"]}
                    for row in rows
                ]
            },
        )

    def _create_report(self, connection: sqlite3.Connection, student: dict) -> None:
        fields, photo = self._multipart_body()
        item_name = fields.get("itemName", "").strip()
        category = fields.get("category", "")
        item_type = fields.get("type", "")
        description = fields.get("description", "").strip()
        item_date = fields.get("itemDate", "")
        item_time = fields.get("itemTime", "").strip()
        location = fields.get("location", "").strip()
        if not 2 <= len(item_name) <= 70:
            raise ApiError(400, "Item name must be between 2 and 70 characters.")
        if category not in CATEGORIES:
            raise ApiError(400, "Choose a valid item category.")
        if item_type not in {"Lost", "Found"}:
            raise ApiError(400, "Choose whether the item was lost or found.")
        if not 5 <= len(description) <= 1000:
            raise ApiError(400, "Description must be between 5 and 1,000 characters.")
        try:
            if date.fromisoformat(item_date).isoformat() != item_date:
                raise ValueError
        except ValueError as error:
            raise ApiError(400, "Enter a valid date and time.") from error
        if item_type == "Lost" and not item_time:
            raise ApiError(400, "Enter a valid date and time.")
        if item_time and not re.fullmatch(r"(?:[01]\d|2[0-3]):[0-5]\d", item_time):
            raise ApiError(400, "Enter a valid date and time.")
        if not 2 <= len(location) <= 120:
            raise ApiError(400, "Campus location must be between 2 and 120 characters.")

        filename = None
        mime = None
        if photo:
            photo_bytes, _original_name = photo
            mime = image_mime(photo_bytes)
            if not mime:
                raise ApiError(
                    400,
                    "That file is not a supported image. Upload a JPG, PNG, or WebP photo.",
                )
            suffix = mimetypes.guess_extension(mime) or ".img"
            filename = secrets.token_hex(20) + suffix
            UPLOAD_DIRECTORY.mkdir(parents=True, exist_ok=True)
            (UPLOAD_DIRECTORY / filename).write_bytes(photo_bytes)
        try:
            cursor = connection.execute(
                """INSERT INTO reports
                   (student_id, item_name, category, type, description, item_date,
                    item_time, location, photo_filename, photo_mime)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (
                    student["id"], item_name, category, item_type, description,
                    item_date, item_time or None, location, filename, mime,
                ),
            )
            report_id = cursor.lastrowid
            self._find_possible_matches(connection, report_id)
            row = connection.execute(
                "SELECT * FROM reports WHERE id = ?", (report_id,)
            ).fetchone()
        except Exception:
            if filename:
                (UPLOAD_DIRECTORY / filename).unlink(missing_ok=True)
            raise
        self._respond(201, {"report": public_report(row)})

    def _find_possible_matches(
        self, connection: sqlite3.Connection, report_id: int
    ) -> None:
        report = connection.execute(
            "SELECT * FROM reports WHERE id = ?", (report_id,)
        ).fetchone()
        if not report or report["moderation_status"] != "Approved":
            return
        counterpart = "Found" if report["type"] == "Lost" else "Lost"
        candidates = connection.execute(
            """SELECT * FROM reports WHERE type = ? AND status = 'Open'
               AND moderation_status = 'Approved' AND id != ?""",
            (counterpart, report_id),
        ).fetchall()
        for candidate in candidates:
            if (
                candidate["student_id"] == report["student_id"]
                or candidate["category"] != report["category"]
            ):
                continue
            name_overlap = matching_words(report["item_name"]) & matching_words(
                candidate["item_name"]
            )
            location_overlap = matching_words(report["location"]) & matching_words(
                candidate["location"]
            )
            if not name_overlap and not location_overlap:
                continue
            lost_report = report if report["type"] == "Lost" else candidate
            found_report = report if report["type"] == "Found" else candidate
            add_notification(
                connection,
                lost_report["student_id"],
                "PossibleMatch",
                "A possible item match was found",
                f"A matching {found_report['category'].lower()} report may be "
                f"related to your {lost_report['item_name']} report.",
                found_report["id"],
                f"match:{lost_report['id']}:{found_report['id']}",
            )

    def _claim_row(self, connection: sqlite3.Connection, claim_id: int):
        return connection.execute(
            """SELECT claims.*, reports.item_name, reports.type AS item_type,
                      reports.status AS item_status, reports.student_id AS reporter_id,
                      requester.name AS requester_name, reporter.name AS reporter_name
               FROM claim_requests AS claims
               JOIN reports ON reports.id = claims.report_id
               JOIN students AS requester ON requester.id = claims.requester_id
               JOIN students AS reporter ON reporter.id = reports.student_id
               WHERE claims.id = ?""",
            (claim_id,),
        ).fetchone()

    def _public_claim(self, row: sqlite3.Row, student: dict) -> dict:
        return {
            "id": row["id"],
            "reportId": row["report_id"],
            "itemName": row["item_name"],
            "itemType": row["item_type"],
            "itemStatus": row["item_status"],
            "requesterName": row["requester_name"],
            "reporterName": row["reporter_name"],
            "message": row["message"],
            "status": row["status"],
            "createdAt": row["created_at"],
            "decidedAt": row["decided_at"],
            "isMyRequest": row["requester_id"] == student["id"],
            "canDecide": student["isAdmin"] or row["reporter_id"] == student["id"],
        }

    def _list_claims(self, connection: sqlite3.Connection, student: dict) -> None:
        rows = connection.execute(
            """SELECT id FROM claim_requests WHERE requester_id = ?
               UNION
               SELECT claims.id FROM claim_requests AS claims
               JOIN reports ON reports.id = claims.report_id
               WHERE reports.student_id = ?
               ORDER BY id DESC""",
            (student["id"], student["id"]),
        ).fetchall()
        claims = [
            self._claim_row(connection, row["id"])
            for row in rows
        ]
        claims = [row for row in claims if row is not None]
        claims.sort(key=lambda row: (row["created_at"], row["id"]), reverse=True)
        self._respond(
            200,
            {"claims": [self._public_claim(row, student) for row in claims]},
        )

    def _create_claim(
        self, connection: sqlite3.Connection, report_id_text: str, student: dict
    ) -> None:
        report_id = integer_id(report_id_text, "Item not found.")
        body = self._json_body()
        report = connection.execute(
            "SELECT * FROM reports WHERE id = ?", (report_id,)
        ).fetchone()
        if not report:
            raise ApiError(404, "Item not found.")
        if report["type"] != "Found":
            raise ApiError(409, "Claim requests are only available for found items.")
        if report["student_id"] == student["id"]:
            raise ApiError(403, "You can't request your own found item.")
        if report["status"] != "Open" or report["moderation_status"] != "Approved":
            raise ApiError(409, "This item is no longer available to claim.")
        message = clean_string(body.get("message"))
        if not 10 <= len(message) <= 500:
            raise ApiError(
                400, "Add a message between 10 and 500 characters to support your claim."
            )
        try:
            cursor = connection.execute(
                """INSERT INTO claim_requests (report_id, requester_id, message)
                   VALUES (?, ?, ?)""",
                (report_id, student["id"], message),
            )
        except sqlite3.IntegrityError as error:
            raise ApiError(
                409, "You already have a pending request for this item."
            ) from error
        row = self._claim_row(connection, cursor.lastrowid)
        self._respond(201, {"claimRequest": self._public_claim(row, student)})

    def _decide_claim(
        self, connection: sqlite3.Connection, claim_id_text: str, student: dict
    ) -> None:
        claim_id = integer_id(claim_id_text, "Claim request not found.")
        decision = self._json_body().get("decision")
        if decision not in {"Approved", "Rejected"}:
            raise ApiError(400, "Choose approve or reject for this claim request.")
        claim = self._claim_row(connection, claim_id)
        if not claim:
            raise ApiError(404, "Claim request not found.")
        if not student["isAdmin"] and claim["reporter_id"] != student["id"]:
            raise ApiError(
                403,
                "Only the item reporter or an authorized administrator can review this request.",
            )
        if claim["status"] != "Pending":
            raise ApiError(409, "This claim request has already been reviewed.")
        try:
            connection.execute("BEGIN IMMEDIATE")
            if decision == "Approved":
                changed = connection.execute(
                    """UPDATE reports SET status = 'Claimed', claimed_by = ?
                       WHERE id = ? AND type = 'Found' AND status = 'Open'""",
                    (claim["requester_id"], claim["report_id"]),
                ).rowcount
                if changed != 1:
                    raise ApiError(409, "This item has already been claimed.")
            connection.execute(
                """UPDATE claim_requests SET status = ?, decided_at = CURRENT_TIMESTAMP,
                   decided_by = ? WHERE id = ? AND status = 'Pending'""",
                (decision, student["id"], claim_id),
            )
            if decision == "Approved":
                siblings = connection.execute(
                    """SELECT id, requester_id FROM claim_requests
                       WHERE report_id = ? AND id != ? AND status = 'Pending'""",
                    (claim["report_id"], claim_id),
                ).fetchall()
                connection.execute(
                    """UPDATE claim_requests SET status = 'Rejected',
                       decided_at = CURRENT_TIMESTAMP, decided_by = ?
                       WHERE report_id = ? AND id != ? AND status = 'Pending'""",
                    (student["id"], claim["report_id"], claim_id),
                )
                for sibling in siblings:
                    add_notification(
                        connection,
                        sibling["requester_id"],
                        "ClaimRejected",
                        "Claim request closed",
                        f"Your claim request for {claim['item_name']} was closed "
                        "because another claim was approved.",
                        claim["report_id"],
                        f"claim:{sibling['id']}:Rejected",
                    )
            outcome = decision.lower()
            add_notification(
                connection,
                claim["requester_id"],
                "ClaimApproved" if decision == "Approved" else "ClaimRejected",
                f"Claim {outcome}",
                f"Your claim request for {claim['item_name']} was {outcome}.",
                claim["report_id"],
                f"claim:{claim_id}:{decision}",
            )
        except Exception:
            connection.rollback()
            raise
        updated = self._claim_row(connection, claim_id)
        self._respond(200, {"claimRequest": self._public_claim(updated, student)})

    def _list_notifications(
        self, connection: sqlite3.Connection, student: dict
    ) -> None:
        rows = connection.execute(
            """SELECT id, type, title, message, related_report_id, created_at, read_at
               FROM notifications WHERE recipient_id = ?
               ORDER BY created_at DESC, id DESC LIMIT 50""",
            (student["id"],),
        ).fetchall()
        count = connection.execute(
            """SELECT COUNT(*) AS count FROM notifications
               WHERE recipient_id = ? AND read_at IS NULL""",
            (student["id"],),
        ).fetchone()["count"]
        self._respond(
            200,
            {
                "unreadCount": count,
                "notifications": [
                    {
                        "id": row["id"],
                        "type": row["type"],
                        "title": row["title"],
                        "message": row["message"],
                        "reportId": row["related_report_id"],
                        "createdAt": row["created_at"],
                        "readAt": row["read_at"],
                    }
                    for row in rows
                ],
            },
        )

    def _read_notification(
        self, connection: sqlite3.Connection, notification_id_text: str, student: dict
    ) -> None:
        notification_id = integer_id(notification_id_text, "Notification not found.")
        row = connection.execute(
            "SELECT id FROM notifications WHERE id = ? AND recipient_id = ?",
            (notification_id, student["id"]),
        ).fetchone()
        if not row:
            raise ApiError(404, "Notification not found.")
        connection.execute(
            """UPDATE notifications SET read_at = CURRENT_TIMESTAMP
               WHERE id = ? AND recipient_id = ? AND read_at IS NULL""",
            (notification_id, student["id"]),
        )
        self._respond(HTTPStatus.NO_CONTENT)

    def _contact_row(self, connection: sqlite3.Connection, contact_id: int):
        return connection.execute(
            """SELECT contacts.*, reports.item_name, reports.type AS item_type,
                      reports.status AS item_status, requester.name AS requester_name,
                      recipient.name AS recipient_name
               FROM contact_requests AS contacts
               JOIN reports ON reports.id = contacts.report_id
               JOIN students AS requester ON requester.id = contacts.requester_id
               JOIN students AS recipient ON recipient.id = contacts.recipient_id
               WHERE contacts.id = ?""",
            (contact_id,),
        ).fetchone()

    def _public_contact(self, row: sqlite3.Row, student: dict) -> dict:
        return {
            "id": row["id"],
            "reportId": row["report_id"],
            "itemName": row["item_name"],
            "itemType": row["item_type"],
            "itemStatus": row["item_status"],
            "requesterName": row["requester_name"],
            "recipientName": row["recipient_name"],
            "message": row["message"],
            "status": row["status"],
            "createdAt": row["created_at"],
            "updatedAt": row["updated_at"],
            "isOutgoing": row["requester_id"] == student["id"],
            "canDecide": row["recipient_id"] == student["id"]
            and row["status"] == "Pending",
        }

    def _list_contacts(self, connection: sqlite3.Connection, student: dict) -> None:
        rows = connection.execute(
            """SELECT id FROM contact_requests
               WHERE requester_id = ? OR recipient_id = ?
               ORDER BY updated_at DESC, id DESC LIMIT 100""",
            (student["id"], student["id"]),
        ).fetchall()
        contacts = [
            self._contact_row(connection, row["id"])
            for row in rows
        ]
        contacts = [row for row in contacts if row is not None]
        self._respond(
            200,
            {"contacts": [self._public_contact(row, student) for row in contacts]},
        )

    def _create_contact(
        self, connection: sqlite3.Connection, report_id_text: str, student: dict
    ) -> None:
        report_id = integer_id(report_id_text, "Item not found.")
        body = self._json_body()
        report = connection.execute(
            "SELECT * FROM reports WHERE id = ?", (report_id,)
        ).fetchone()
        if not report:
            raise ApiError(404, "Item not found.")
        if report["student_id"] == student["id"]:
            raise ApiError(403, "You can't contact yourself about your own item.")
        if report["status"] != "Open" or report["moderation_status"] != "Approved":
            raise ApiError(409, "This item is no longer open for contact requests.")
        message = clean_string(body.get("message"))
        if not 10 <= len(message) <= 500:
            raise ApiError(400, "Write a message between 10 and 500 characters.")
        try:
            cursor = connection.execute(
                """INSERT INTO contact_requests
                   (report_id, requester_id, recipient_id, message)
                   VALUES (?, ?, ?, ?)""",
                (report_id, student["id"], report["student_id"], message),
            )
        except sqlite3.IntegrityError as error:
            raise ApiError(
                409, "You already have an active contact request for this item."
            ) from error
        contact_id = cursor.lastrowid
        connection.execute(
            """INSERT INTO contact_messages
               (contact_request_id, sender_id, message) VALUES (?, ?, ?)""",
            (contact_id, student["id"], message),
        )
        row = self._contact_row(connection, contact_id)
        self._respond(201, {"contactRequest": self._public_contact(row, student)})

    def _decide_contact(
        self, connection: sqlite3.Connection, contact_id_text: str, student: dict
    ) -> None:
        contact_id = integer_id(contact_id_text, "Contact request not found.")
        decision = self._json_body().get("decision")
        if decision not in {"Accepted", "Declined"}:
            raise ApiError(400, "Choose accept or decline for this contact request.")
        row = self._contact_row(connection, contact_id)
        if not row:
            raise ApiError(404, "Contact request not found.")
        if row["recipient_id"] != student["id"]:
            raise ApiError(
                403, "Only the item reporter can respond to this contact request."
            )
        if row["status"] != "Pending":
            raise ApiError(409, "This contact request has already been answered.")
        changed = connection.execute(
            """UPDATE contact_requests SET status = ?, updated_at = CURRENT_TIMESTAMP
               WHERE id = ? AND status = 'Pending'""",
            (decision, contact_id),
        ).rowcount
        if changed != 1:
            raise ApiError(409, "This contact request has already been answered.")
        updated = self._contact_row(connection, contact_id)
        self._respond(200, {"contactRequest": self._public_contact(updated, student)})

    def _contact_messages(
        self,
        connection: sqlite3.Connection,
        method: str,
        contact_id_text: str,
        student: dict,
    ) -> None:
        if method not in {"GET", "POST"}:
            raise ApiError(404, "API endpoint not found.")
        contact_id = integer_id(contact_id_text, "Conversation not found.")
        contact = self._contact_row(connection, contact_id)
        if not contact:
            raise ApiError(404, "Conversation not found.")
        if student["id"] not in {contact["requester_id"], contact["recipient_id"]}:
            raise ApiError(403, "You don't have access to this conversation.")
        if contact["status"] != "Accepted":
            raise ApiError(
                409,
                "Messages are available after the reporter accepts the request.",
            )
        if method == "GET":
            rows = connection.execute(
                """SELECT messages.*, students.name AS sender_name
                   FROM contact_messages AS messages
                   JOIN students ON students.id = messages.sender_id
                   WHERE messages.contact_request_id = ?
                   ORDER BY messages.created_at, messages.id""",
                (contact_id,),
            ).fetchall()
            self._respond(
                200,
                {
                    "messages": [
                        {
                            "id": row["id"],
                            "senderName": row["sender_name"],
                            "message": row["message"],
                            "createdAt": row["created_at"],
                            "isMine": row["sender_id"] == student["id"],
                        }
                        for row in rows
                    ]
                },
            )
            return
        message = clean_string(self._json_body().get("message"))
        if not 1 <= len(message) <= 1000:
            raise ApiError(400, "Messages must be between 1 and 1,000 characters.")
        cursor = connection.execute(
            """INSERT INTO contact_messages
               (contact_request_id, sender_id, message) VALUES (?, ?, ?)""",
            (contact_id, student["id"], message),
        )
        connection.execute(
            "UPDATE contact_requests SET updated_at = CURRENT_TIMESTAMP WHERE id = ?",
            (contact_id,),
        )
        row = connection.execute(
            """SELECT messages.*, students.name AS sender_name
               FROM contact_messages AS messages
               JOIN students ON students.id = messages.sender_id
               WHERE messages.id = ?""",
            (cursor.lastrowid,),
        ).fetchone()
        self._respond(
            201,
            {
                "message": {
                    "id": row["id"],
                    "senderName": row["sender_name"],
                    "message": row["message"],
                    "createdAt": row["created_at"],
                    "isMine": True,
                }
            },
        )

    def _report_photo(self, connection: sqlite3.Connection, report_id_text: str) -> None:
        report_id = integer_id(report_id_text, "Photo not found.")
        report = connection.execute(
            "SELECT photo_filename, photo_mime FROM reports WHERE id = ?",
            (report_id,),
        ).fetchone()
        if not report or not report["photo_filename"]:
            raise ApiError(404, "Photo not found.")
        path = (UPLOAD_DIRECTORY / report["photo_filename"]).resolve()
        if path.parent != UPLOAD_DIRECTORY.resolve() or not path.is_file():
            raise ApiError(404, "Photo not found.")
        self._respond(
            200,
            path.read_bytes(),
            report["photo_mime"] or "application/octet-stream",
        )

    def _admin_overview(
        self, connection: sqlite3.Connection, student: dict
    ) -> None:
        self._require_admin(student)
        rows = connection.execute(
            """SELECT reports.*, students.name AS student_name
               FROM reports JOIN students ON students.id = reports.student_id
               ORDER BY reports.created_at DESC, reports.id DESC"""
        ).fetchall()
        reports = [
            {**public_report(row), "studentName": row["student_name"]}
            for row in rows
        ]
        students = []
        for row in connection.execute(
            "SELECT * FROM students ORDER BY created_at DESC, id DESC"
        ):
            public = public_student(row)
            public.update(
                {
                    "accountStatus": row["account_status"],
                    "createdAt": row["created_at"],
                }
            )
            students.append(public)
        report_stats = connection.execute(
            """SELECT COUNT(*) AS total,
                 SUM(type = 'Lost') AS lost, SUM(type = 'Found') AS found,
                 SUM(status = 'Claimed') AS claimed,
                 SUM(moderation_status = 'Rejected') AS rejected
               FROM reports"""
        ).fetchone()
        claim_stats = connection.execute(
            """SELECT COUNT(*) AS total, SUM(status = 'Pending') AS pending,
                 SUM(status = 'Approved') AS approved, SUM(status = 'Rejected') AS rejected
               FROM claim_requests"""
        ).fetchone()
        active = sum(item["accountStatus"] == "Active" for item in students)
        stats = {
            "reports": report_stats["total"],
            "lostReports": report_stats["lost"] or 0,
            "foundReports": report_stats["found"] or 0,
            "claimedReports": report_stats["claimed"] or 0,
            "rejectedReports": report_stats["rejected"] or 0,
            "students": len(students),
            "activeStudents": active,
            "disabledStudents": len(students) - active,
            "claimRequests": claim_stats["total"],
            "pendingClaims": claim_stats["pending"] or 0,
            "approvedClaims": claim_stats["approved"] or 0,
            "rejectedClaims": claim_stats["rejected"] or 0,
        }
        self._respond(
            200, {"statistics": stats, "reports": reports, "students": students}
        )

    def _moderate_report(
        self, connection: sqlite3.Connection, report_id_text: str, student: dict
    ) -> None:
        self._require_admin(student)
        report_id = integer_id(report_id_text, "Report not found.")
        status = self._json_body().get("status")
        if status not in {"Approved", "Rejected"}:
            raise ApiError(400, "Choose approve or reject for this report.")
        report = connection.execute(
            "SELECT id, item_name FROM reports WHERE id = ?", (report_id,)
        ).fetchone()
        if not report:
            raise ApiError(404, "Report not found.")
        connection.execute(
            "UPDATE reports SET moderation_status = ? WHERE id = ?",
            (status, report_id),
        )
        if status == "Rejected":
            claims = connection.execute(
                """SELECT id, requester_id FROM claim_requests
                   WHERE report_id = ? AND status = 'Pending'""",
                (report_id,),
            ).fetchall()
            connection.execute(
                """UPDATE claim_requests SET status = 'Rejected',
                   decided_at = CURRENT_TIMESTAMP, decided_by = ?
                   WHERE report_id = ? AND status = 'Pending'""",
                (student["id"], report_id),
            )
            for claim in claims:
                add_notification(
                    connection, claim["requester_id"], "ClaimRejected",
                    "Claim request closed",
                    f"Your claim request for {report['item_name']} was closed "
                    "because the listing was removed by an administrator.",
                    report_id, f"claim:{claim['id']}:Rejected",
                )
            connection.execute(
                """UPDATE contact_requests SET status = 'Declined',
                   updated_at = CURRENT_TIMESTAMP
                   WHERE report_id = ? AND status = 'Pending'""",
                (report_id,),
            )
        self._respond(200, {"status": status})

    def _delete_report(
        self, connection: sqlite3.Connection, report_id_text: str, student: dict
    ) -> None:
        self._require_admin(student)
        report_id = integer_id(report_id_text, "Report not found.")
        report = connection.execute(
            "SELECT id, item_name, photo_filename FROM reports WHERE id = ?",
            (report_id,),
        ).fetchone()
        if not report:
            raise ApiError(404, "Report not found.")
        claims = connection.execute(
            """SELECT id, requester_id FROM claim_requests
               WHERE report_id = ? AND status = 'Pending'""",
            (report_id,),
        ).fetchall()
        for claim in claims:
            add_notification(
                connection, claim["requester_id"], "ClaimRejected",
                "Claim request closed",
                f"Your claim request for {report['item_name']} was closed "
                "because the listing was deleted by an administrator.",
                report_id, f"claim:{claim['id']}:Rejected",
            )
        connection.execute("DELETE FROM reports WHERE id = ?", (report_id,))
        if report["photo_filename"]:
            (UPLOAD_DIRECTORY / report["photo_filename"]).unlink(missing_ok=True)
        self._respond(HTTPStatus.NO_CONTENT)

    def _update_student_status(
        self, connection: sqlite3.Connection, student_id_text: str, admin: dict
    ) -> None:
        self._require_admin(admin)
        student_id = integer_id(student_id_text, "Student account not found.")
        status = self._json_body().get("status")
        if status not in {"Active", "Disabled"}:
            raise ApiError(
                400, "Choose activate or disable for this student account."
            )
        row = connection.execute(
            "SELECT id, email FROM students WHERE id = ?", (student_id,)
        ).fetchone()
        if not row:
            raise ApiError(404, "Student account not found.")
        if row["id"] == admin["id"]:
            raise ApiError(409, "You can't disable your own administrator account.")
        if row["email"].lower() in ADMIN_EMAILS:
            raise ApiError(
                403, "Administrator accounts can't be changed from this dashboard."
            )
        connection.execute(
            "UPDATE students SET account_status = ? WHERE id = ?",
            (status, student_id),
        )
        if status == "Disabled":
            connection.execute("DELETE FROM sessions WHERE student_id = ?", (student_id,))
        self._respond(200, {"studentId": student_id, "accountStatus": status})

    def do_GET(self) -> None:
        self._route()

    def do_POST(self) -> None:
        self._route()

    def do_PATCH(self) -> None:
        self._route()

    def do_DELETE(self) -> None:
        self._route()

    def do_OPTIONS(self) -> None:
        self._route()


def clean_string(value) -> str:
    return value.strip() if isinstance(value, str) else ""


def decode_base64url(value: str) -> bytes:
    return base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))


def integer_id(value: str, error_message: str) -> int:
    if not value.isdigit() or len(value) > 18:
        raise ApiError(404, error_message)
    result = int(value)
    if result < 1:
        raise ApiError(404, error_message)
    return result


def image_mime(contents: bytes) -> str | None:
    if contents.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if contents.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if (
        len(contents) >= 12
        and contents[:4] == b"RIFF"
        and contents[8:12] == b"WEBP"
    ):
        return "image/webp"
    return None


def serve() -> None:
    initialize_database()
    host = os.environ.get("HOST", "0.0.0.0")
    port = int(os.environ.get("PORT", "3001"))
    server = ThreadingHTTPServer((host, port), CampusFindHandler)
    print(
        f"Campus Find Python API listening on http://{host}:{port} "
        f"(SQLite: {DATABASE_PATH})",
        flush=True,
    )
    print(
        "Demo-mode data is stored locally. Do not expose this development server "
        "to the public internet.",
        flush=True,
    )
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nCampus Find API stopped.", flush=True)
    finally:
        server.server_close()


if __name__ == "__main__":
    serve()
