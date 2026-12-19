"""Run with python -m unittest discover -s tests -v from backend/."""
import io
import os
import sqlite3
import tempfile
import unittest
from datetime import datetime, timedelta, timezone

import jwt
from werkzeug.security import generate_password_hash

from app import create_app


class ApiTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.db_path = os.path.join(self.temp.name, "test.db")
        self.log_path = os.path.join(self.temp.name, "app.log")
        self.secret = "test-only-key-" + "a" * 48
        self.app = create_app({
            "TESTING": True,
            "DATABASE": self.db_path,
            "LOG_PATH": self.log_path,
            "SECRET_KEY": self.secret,
        })
        self.client = self.app.test_client()
        self.addCleanup(self.close_logs, self.app)

    @staticmethod
    def close_logs(app):
        logger = app.extensions["tickoff_logger"]
        for handler in logger.handlers[:]:
            handler.close()
            logger.removeHandler(handler)

    def register(self, username="alice", password="strong-password"):
        return self.client.post("/register", json={"username": username, "password": password})

    def login(self, username="alice", password="strong-password"):
        return self.client.post("/login", json={"username": username, "password": password})

    def auth(self, username="alice"):
        self.assertEqual(self.register(username).status_code, 201)
        response = self.login(username)
        self.assertEqual(response.status_code, 200)
        return {"Authorization": "Bearer " + response.json["token"]}

    def test_registration_and_hashed_password(self):
        self.assertEqual(self.register().status_code, 201)
        with sqlite3.connect(self.db_path) as db:
            saved = db.execute("SELECT password_hash FROM users").fetchone()[0]
        self.assertTrue(saved.startswith("scrypt:"))
        self.assertNotIn("strong-password", saved)

    def test_duplicate_case_insensitive_username(self):
        self.register()
        self.assertEqual(self.register("ALICE").status_code, 409)

    def test_invalid_registration(self):
        for username, password in [("ab", "strong-password"), ("space name", "strong-password"),
                                   ("valid", "short"), ("valid", "x" * 257)]:
            with self.subTest(username=username):
                self.assertEqual(self.register(username, password).status_code, 400)

    def test_invalid_json(self):
        for path in ["/register", "/login"]:
            self.assertEqual(self.client.post(path, json=["alice"]).status_code, 400)
            self.assertEqual(self.client.post(path, data="bad", content_type="application/json").status_code, 400)

    def test_login_and_verified_user(self):
        headers = self.auth()
        response = self.client.get("/protected", headers=headers)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json["user"]["username"], "alice")
        self.assertEqual(response.headers["Cache-Control"], "no-store")

    def test_wrong_password_and_unknown_user(self):
        self.register()
        for name, password in [("alice", "wrong"), ("unknown", "strong-password")]:
            response = self.login(name, password)
            self.assertEqual(response.status_code, 401)
            self.assertEqual(response.json["error"], "Invalid credentials")

    def test_missing_and_malformed_tokens(self):
        for headers in [{}, {"Authorization": "foo"}, {"Authorization": "Bearer invalid"}]:
            self.assertEqual(self.client.get("/protected", headers=headers).status_code, 401)

    def signed(self, claims):
        return {"Authorization": "Bearer " + jwt.encode(claims, self.secret, algorithm="HS256")}

    def test_expired_token(self):
        auth = self.auth()
        claims = jwt.decode(auth["Authorization"].split()[1], self.secret, algorithms=["HS256"])
        claims["exp"] = int((datetime.now(timezone.utc) - timedelta(minutes=1)).timestamp())
        claims["iat"] = claims["exp"] - 60
        response = self.client.get("/protected", headers=self.signed(claims))
        self.assertEqual(response.status_code, 401)
        self.assertEqual(response.json["error"], "Token has expired")

    def test_missing_claims(self):
        headers = self.auth()
        full = jwt.decode(headers["Authorization"].split()[1], self.secret, algorithms=["HS256"])
        for key in full:
            claims = {k: v for k, v in full.items() if k != key}
            self.assertEqual(self.client.get("/protected", headers=self.signed(claims)).status_code, 401)

    def test_wrong_claim_types_and_unknown_user(self):
        headers = self.auth()
        full = jwt.decode(headers["Authorization"].split()[1], self.secret, algorithms=["HS256"])
        for patch in [{"sub": "bad"}, {"sub": "999"}, {"username": 12},
                      {"username": "other"}, {"iat": str(full["iat"])},
                      {"exp": str(full["exp"])}]:
            with self.subTest(patch=patch):
                response = self.client.get("/protected", headers=self.signed({**full, **patch}))
                self.assertEqual(response.status_code, 401)

    def test_tampered_token(self):
        headers = self.auth()
        token = headers["Authorization"].split()[1]
        head, payload, sig = token.split(".")
        modified = ("A" if sig[0] != "A" else "B") + sig[1:]
        self.assertEqual(self.client.get("/protected", headers={
            "Authorization": "Bearer " + ".".join([head, payload, modified])
        }).status_code, 401)

    def test_all_todo_routes_require_auth(self):
        for method, path in [("GET", "/todos"), ("POST", "/todos"), ("GET", "/todos/1"),
                             ("PATCH", "/todos/1"), ("DELETE", "/todos/1"),
                             ("GET", "/todos/1/attachments/1/download")]:
            self.assertEqual(self.client.open(path, method=method).status_code, 401)

    def create(self, headers, description="Study Flask", info="Details"):
        result = self.client.post("/todos", headers=headers, json={
            "description": description, "additional_info": info,
        })
        self.assertEqual(result.status_code, 201, result.json)
        return result.json["todo"]

    def detail(self, headers, todo):
        result = self.client.get(f"/todos/{todo['id']}", headers=headers)
        self.assertEqual(result.status_code, 200)
        return result.json

    def test_task_lifecycle_and_audit(self):
        headers = self.auth()
        self.assertEqual(self.client.get("/todos", headers=headers).json, {"todos": []})
        todo = self.create(headers, "  Study Flask  ")
        self.assertEqual(todo["task_code"], "MT2601")
        self.assertEqual(todo["description"], "Study Flask")
        self.assertEqual(todo["status"], "pending")
        path = f"/todos/{todo['id']}"
        edit = self.client.patch(path, headers=headers, json={
            "description": "Study Flask and React", "additional_info": "New details", "reason": "Correct scope"
        })
        self.assertEqual(edit.status_code, 200)
        self.assertEqual(edit.json["todo"]["edit_reason"], "Correct scope")
        done = self.client.patch(path, headers=headers, json={"completed": True, "reason": "Tests passed"})
        self.assertEqual(done.status_code, 200)
        self.assertEqual(done.json["todo"]["status"], "completed")
        self.assertIsNotNone(done.json["todo"]["completed_at"])
        self.assertIsNotNone(done.json["todo"]["lifecycle_seconds"])
        deleted = self.client.delete(path, headers=headers, json={"reason": "Duplicate record"})
        self.assertEqual(deleted.status_code, 200)
        self.assertEqual(deleted.json["todo"]["status"], "deleted")
        self.assertIsNotNone(deleted.json["todo"]["deleted_at"])
        self.assertEqual(deleted.json["todo"]["completion_reason"], "Tests passed")
        self.assertEqual(deleted.json["todo"]["deletion_reason"], "Duplicate record")
        stored = self.client.get("/todos", headers=headers).json["todos"]
        self.assertEqual(len(stored), 1)
        self.assertEqual(stored[0]["status"], "deleted")
        detail = self.detail(headers, todo)
        self.assertEqual([e["action"] for e in detail["audit"]], ["deleted", "completed", "edited", "created"])
        self.assertEqual(detail["audit"][2]["details"]["description"]["before"], "Study Flask")
        self.assertEqual(detail["audit"][2]["details"]["description"]["after"], "Study Flask and React")
        self.assertTrue(all(e["actor_username"] == "alice" and e["occurred_at"] for e in detail["audit"]))
        self.assertEqual(self.client.patch(path, headers=headers, json={"description": "Forbidden", "reason": "Attempt"}).status_code, 409)
        self.assertEqual(self.client.delete(path, headers=headers, json={"reason": "Again"}).status_code, 409)
        self.assertEqual(len(self.detail(headers, todo)["audit"]), 4)
        self.assertEqual(self.create(headers)["task_code"], "MT2602")

    def test_lifecycle_duration_is_frozen_at_terminal_events(self):
        headers = self.auth()
        task = self.create(headers)
        earlier = (datetime.now(timezone.utc) - timedelta(hours=1, minutes=2)).isoformat()
        with sqlite3.connect(self.db_path) as db:
            db.execute("UPDATE todos SET created_at=? WHERE id=?", (earlier, task["id"]))
        self.assertGreaterEqual(self.detail(headers, task)["todo"]["lifecycle_seconds"], 3720)
        path = f"/todos/{task['id']}"
        done = self.client.patch(path, headers=headers, json={"completed": True, "reason": "Finished"}).json["todo"]
        self.assertEqual(done["lifecycle_seconds"], self.detail(headers, task)["todo"]["lifecycle_seconds"])
        archived = self.client.delete(path, headers=headers, json={"reason": "Retain for records"}).json["todo"]
        self.assertGreaterEqual(archived["lifecycle_seconds"], done["lifecycle_seconds"])
        self.assertEqual(archived["lifecycle_seconds"], self.detail(headers, task)["todo"]["lifecycle_seconds"])
        self.assertEqual(archived["completed_at"], done["completed_at"])

    def test_global_id_sequence_and_no_reuse(self):
        alice, bob = self.auth("alice"), self.auth("bob")
        a = self.create(alice)
        b = self.create(bob)
        self.assertEqual(a["task_code"], "MT2601")
        self.assertEqual(b["task_code"], "MT2602")
        self.client.delete(f"/todos/{a['id']}", headers=alice, json={"reason":"Archive"})
        self.assertEqual(self.create(alice)["task_code"], "MT2603")

    def test_user_isolation(self):
        alice, bob = self.auth("alice"), self.auth("bob")
        task = self.create(alice, "Private task")
        path = f"/todos/{task['id']}"
        self.assertEqual(self.client.get("/todos", headers=bob).json["todos"], [])
        self.assertEqual(self.client.get(path, headers=bob).status_code, 404)
        self.assertEqual(self.client.patch(path, headers=bob, json={"completed": True, "reason": "Attempt"}).status_code, 404)
        self.assertEqual(self.client.delete(path, headers=bob, json={"reason": "Attempt"}).status_code, 404)
        self.assertFalse(self.detail(alice, task)["todo"]["completed"])

    def test_invalid_task_input(self):
        headers = self.auth()
        for data in [{"description": ""}, {"description": " "}, {"description": "x"*201},
                     {"description": 2}, {"description": "Test", "user_id": 1},
                     {"description": "Test", "additional_info": "x"*4001}, []]:
            self.assertEqual(self.client.post("/todos", headers=headers, json=data).status_code, 400)
        for data in [{}, {"completed": "true", "reason": "test"}, {"description": " ", "reason": "test"},
                     {"user_id": 2, "reason": "test"}]:
            self.assertEqual(self.client.patch("/todos/1", headers=headers, json=data).status_code, 400)
        self.assertEqual(self.client.patch("/todos/999", headers=headers, json={"completed": True, "reason": "test"}).status_code, 404)

    def test_change_reasons_required(self):
        headers = self.auth()
        task = self.create(headers)
        path = f"/todos/{task['id']}"
        for data in [{"completed": True}, {"completed": True, "reason": " "},
                     {"description": "Changed"}, {"description": "Changed", "reason": "x"*1001}]:
            self.assertEqual(self.client.patch(path, headers=headers, json=data).status_code, 400)
        for data in [{}, {"reason": ""}, {"reason": 1}]:
            self.assertEqual(self.client.delete(path, headers=headers, json=data).status_code, 400)
        self.assertEqual(len(self.detail(headers, task)["audit"]), 1)

    def test_reopen_keeps_historical_completion(self):
        headers = self.auth()
        task = self.create(headers)
        path = f"/todos/{task['id']}"
        self.client.patch(path, headers=headers, json={"completed": True, "reason": "Finished"})
        r = self.client.patch(path, headers=headers, json={"completed": False, "reason": "New findings"})
        self.assertEqual(r.json["todo"]["status"], "pending")
        self.assertIsNone(r.json["todo"]["completed_at"])
        detail = self.detail(headers, task)
        self.assertEqual(detail["audit"][0]["action"], "reopened")
        self.assertEqual(detail["audit"][1]["reason"], "Finished")

    def test_documents_download_and_archive(self):
        alice, bob = self.auth("alice"), self.auth("bob")
        created = self.client.post("/todos", headers=alice, data={
            "description": "Report", "additional_info": "Supporting document",
            "attachments": [(io.BytesIO(b"hello world"), "report.txt"), (io.BytesIO(b"a,b"), "stats.csv")],
        })
        self.assertEqual(created.status_code, 201, created.json)
        task = created.json["todo"]
        self.assertEqual(task["attachment_count"], 2)
        details = self.detail(alice, task)
        doc = details["documents"][0]
        self.assertEqual(doc["filename"], "report.txt")
        path = f"/todos/{task['id']}/attachments/{doc['id']}/download"
        download = self.client.get(path, headers=alice)
        self.assertEqual(download.status_code, 200)
        self.assertEqual(download.data, b"hello world")
        self.assertIn("attachment", download.headers["Content-Disposition"])
        self.assertEqual(download.headers["X-Content-Type-Options"], "nosniff")
        self.assertEqual(self.client.get(path, headers=bob).status_code, 404)
        other = self.create(alice)
        self.assertEqual(self.client.get(f"/todos/{other['id']}/attachments/{doc['id']}/download", headers=alice).status_code, 404)
        edited = self.client.patch(f"/todos/{task['id']}", headers=alice, data={
            "reason": "Include revised report", "attachments": (io.BytesIO(b"extra"), "revision.txt"),
        })
        self.assertEqual(edited.status_code, 200)
        self.assertEqual(edited.json["todo"]["attachment_count"], 3)
        self.client.delete(f"/todos/{task['id']}", headers=alice, json={"reason": "Archived"})
        self.assertEqual(self.client.get(path, headers=alice).data, b"hello world")
        self.assertEqual(self.detail(alice, task)["todo"]["attachment_count"], 3)

    def test_invalid_attachments_are_atomic(self):
        headers = self.auth()
        for name, content in [("malicious.exe", b"x"), ("empty.txt", b"")]:
            r = self.client.post("/todos", headers=headers, data={
                "description": "Bad file", "attachments": (io.BytesIO(content), name),
            })
            self.assertEqual(r.status_code, 400, r.json)
            r.close()
        # Raw multipart keeps the test client from creating an unclosed temporary request stream.
        body = (b'--test-boundary\r\nContent-Disposition: form-data; name="description"\r\n\r\nBad file\r\n'
                b'--test-boundary\r\nContent-Disposition: form-data; name="attachments"; filename="large.txt"\r\n'
                b'Content-Type: text/plain\r\n\r\n' + b"x" * (5*1024*1024+1) + b'\r\n--test-boundary--\r\n')
        oversized = self.client.post("/todos", headers=headers, data=body,
                                     content_type="multipart/form-data; boundary=test-boundary")
        self.assertEqual(oversized.status_code, 400)
        oversized.close()
        self.assertEqual(self.client.get("/todos", headers=headers).json["todos"], [])
        task = self.create(headers)
        r = self.client.patch(f"/todos/{task['id']}", headers=headers, data={"description":"Changed", "reason":"New info",
                                  "attachments": (io.BytesIO(b"x"), "bad.html")})
        self.assertEqual(r.status_code, 400)
        self.assertEqual(self.detail(headers, task)["todo"]["description"], "Study Flask")
        self.assertEqual(len(self.detail(headers, task)["audit"]), 1)

    def test_attachment_limit(self):
        headers = self.auth()
        result = self.client.post("/todos", headers=headers, data={
            "description": "Five docs", "attachments": [(io.BytesIO(b"x"), f"{n}.txt") for n in range(5)],
        })
        self.assertEqual(result.status_code, 201)
        todo = result.json["todo"]
        extra = self.client.patch(f"/todos/{todo['id']}", headers=headers, data={
            "reason":"More files", "attachments": (io.BytesIO(b"x"), "extra.txt"),
        })
        self.assertEqual(extra.status_code, 400)
        self.assertEqual(self.detail(headers, todo)["todo"]["attachment_count"], 5)

    def test_persistence_across_app_instances(self):
        headers = self.auth()
        task = self.create(headers, "Persist me")
        second = create_app(self.app.config)
        self.addCleanup(self.close_logs, second)
        response = second.test_client().get("/todos", headers=headers)
        self.assertEqual(response.json["todos"][0]["description"], "Persist me")
        self.assertEqual(len(second.test_client().get(f"/todos/{task['id']}", headers=headers).json["audit"]), 1)

    def test_migrate_legacy_database_without_losing_data(self):
        legacy_path = os.path.join(self.temp.name, "legacy.db")
        with sqlite3.connect(legacy_path) as db:
            db.executescript("""
              CREATE TABLE users(id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL UNIQUE COLLATE NOCASE,
                  password_hash TEXT NOT NULL, created_at TEXT NOT NULL);
              CREATE TABLE todos(id INTEGER PRIMARY KEY AUTOINCREMENT,user_id INTEGER NOT NULL REFERENCES users(id),
                  title TEXT NOT NULL, completed INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
            """)
            stamp = "2026-01-01T09:00:00+00:00"
            db.execute("INSERT INTO users VALUES (1,?,?,?)", ("legacy", generate_password_hash("strong-password"), stamp))
            db.execute("INSERT INTO todos VALUES (7,1,?,1,?,?)", ("Previous task", stamp, stamp))
        app = create_app({**self.app.config, "DATABASE":legacy_path})
        self.addCleanup(self.close_logs, app)
        client = app.test_client()
        login = client.post("/login", json={"username":"legacy","password":"strong-password"})
        headers = {"Authorization":"Bearer " + login.json["token"]}
        detail = client.get("/todos/7", headers=headers).json
        self.assertEqual(detail["todo"]["task_code"], "MT2607")
        self.assertEqual(detail["todo"]["description"], "Previous task")
        self.assertEqual(detail["todo"]["status"], "completed")
        self.assertIsNone(detail["todo"]["completed_at"])
        self.assertIsNone(detail["todo"]["lifecycle_seconds"])
        self.assertEqual(detail["audit"][0]["action"], "imported")
        next_task = client.post("/todos", headers=headers, json={"description":"New"})
        self.assertEqual(next_task.json["todo"]["task_code"], "MT2608")

    def test_cors_preflight(self):
        response = self.client.options("/todos/1", headers={
            "Origin": "http://localhost:3000",
            "Access-Control-Request-Method": "PATCH",
            "Access-Control-Request-Headers": "Authorization, Content-Type",
        })
        self.assertEqual(response.headers["Access-Control-Allow-Origin"], "http://localhost:3000")
        self.assertIn("PATCH", response.headers["Access-Control-Allow-Methods"])
        self.assertIn("Authorization", response.headers["Access-Control-Allow-Headers"])
        response = self.client.get("/protected", headers={"Origin": "https://example.com"})
        self.assertNotIn("Access-Control-Allow-Origin", response.headers)

    def test_logging_without_passwords_or_tokens(self):
        headers = self.auth()
        self.client.get("/protected", headers=headers)
        self.login(password="bad-password")
        with open(self.log_path, encoding="utf-8") as log:
            data = log.read()
        self.assertIn("POST '/register' -> 201", data)
        self.assertIn("POST '/login' -> 401", data)
        self.assertIn("GET '/protected' -> 200", data)
        self.assertNotIn("strong-password", data)
        self.assertNotIn(headers["Authorization"], data)
        self.assertNotIn("bad-password", data)


if __name__ == "__main__":
    unittest.main()
