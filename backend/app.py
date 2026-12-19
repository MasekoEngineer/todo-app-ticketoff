"""Tickoff REST API: authentication and private to-do lists."""
import logging
import os
import re
import secrets
import sqlite3
import time
from contextlib import closing
from datetime import datetime, timedelta, timezone
from functools import wraps
from typing import Callable

import jwt
from flask import Flask, g, jsonify, request
from flask_cors import CORS
from werkzeug.exceptions import HTTPException
from werkzeug.security import check_password_hash, generate_password_hash

from tasks import init_task_schema, register_task_routes

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
USERNAME_RE = re.compile(r"[A-Za-z0-9_.-]{3,32}")
TOKEN_TTL_MINUTES = 60
MAX_PASSWORD_LENGTH = 256
_DUMMY_HASH = generate_password_hash("not-a-real-password")


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def create_app(test_config: dict | None = None) -> Flask:
    app = Flask(__name__)
    app.config.from_mapping(
        DATABASE=os.environ.get("DB_PATH", os.path.join(BASE_DIR, "users.db")),
        LOG_PATH=os.path.join(BASE_DIR, "app.log"),
        SECRET_KEY=os.environ.get("SECRET_KEY") or secrets.token_hex(32),
        FRONTEND_ORIGIN=os.environ.get("FRONTEND_ORIGIN", "http://localhost:3000"),
        MAX_CONTENT_LENGTH=30 * 1024 * 1024,
        MAX_FORM_MEMORY_SIZE=256 * 1024,
        MAX_FORM_PARTS=24,
    )
    if test_config is not None:
        app.config.update(test_config)
    if len(app.config["SECRET_KEY"].encode("utf-8")) < 32:
        raise ValueError("SECRET_KEY must be at least 32 bytes. Generate a strong random key.")

    # Keep logs out of responses and never log credentials or tokens.
    logger = logging.getLogger(f"tickoff.{id(app)}")
    logger.setLevel(logging.INFO)
    logger.propagate = False
    formatter = logging.Formatter("%(asctime)s %(levelname)s %(message)s")
    handler = logging.FileHandler(app.config["LOG_PATH"], encoding="utf-8")
    handler.setFormatter(formatter)
    logger.addHandler(handler)
    app.extensions["tickoff_logger"] = logger

    CORS(
        app,
        origins=[app.config["FRONTEND_ORIGIN"]],
        allow_headers=["Content-Type", "Authorization"],
        methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    )

    def connect_db() -> sqlite3.Connection:
        db = sqlite3.connect(app.config["DATABASE"], timeout=5)
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA foreign_keys = ON")
        return db

    def get_db() -> sqlite3.Connection:
        if "db" not in g:
            g.db = connect_db()
        return g.db

    @app.teardown_appcontext
    def close_db(_exc: BaseException | None) -> None:
        db = g.pop("db", None)
        if db is not None:
            db.close()

    with closing(connect_db()) as db:
        db.executescript("""
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                username TEXT NOT NULL UNIQUE COLLATE NOCASE,
                password_hash TEXT NOT NULL,
                created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS todos (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                title TEXT NOT NULL CHECK(length(title) BETWEEN 1 AND 200),
                completed INTEGER NOT NULL DEFAULT 0 CHECK(completed IN (0, 1)),
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS todos_user_id_idx ON todos(user_id);
        """)
        init_task_schema(db)
        db.commit()

    def error(message: str, status: int):
        response = jsonify({"error": message})
        response.status_code = status
        if status == 401:
            response.headers["WWW-Authenticate"] = "Bearer"
        return response

    def make_token(user: sqlite3.Row) -> str:
        now = datetime.now(timezone.utc)
        return jwt.encode(
            {
                "sub": str(user["id"]),
                "username": user["username"],
                "iat": now,
                "exp": now + timedelta(minutes=TOKEN_TTL_MINUTES),
            },
            app.config["SECRET_KEY"],
            algorithm="HS256",
        )

    def require_auth(view: Callable) -> Callable:
        @wraps(view)
        def wrapper(*args, **kwargs):
            scheme, _, token = request.headers.get("Authorization", "").partition(" ")
            if scheme.lower() != "bearer" or not token or len(token) > 4096:
                return error("Missing or malformed Authorization header", 401)
            try:
                claims = jwt.decode(
                    token,
                    app.config["SECRET_KEY"],
                    algorithms=["HS256"],
                    options={"require": ["sub", "username", "iat", "exp"]},
                )
                subject, username = claims["sub"], claims["username"]
                if (
                    not isinstance(subject, str)
                    or not re.fullmatch(r"[1-9][0-9]{0,18}", subject)
                    or int(subject) > 9223372036854775807
                    or not isinstance(username, str)
                    or not USERNAME_RE.fullmatch(username)
                    or type(claims["iat"]) is not int
                    or type(claims["exp"]) is not int
                    or claims["exp"] <= claims["iat"]
                ):
                    return error("Invalid token", 401)
            except jwt.ExpiredSignatureError:
                return error("Token has expired", 401)
            except (jwt.InvalidTokenError, ValueError, TypeError, OverflowError):
                return error("Invalid token", 401)

            user = get_db().execute(
                "SELECT id, username FROM users WHERE id = ?", (int(subject),)
            ).fetchone()
            if user is None or user["username"] != username:
                return error("Invalid token", 401)
            g.user = {"id": user["id"], "username": user["username"]}
            return view(*args, **kwargs)

        return wrapper

    def read_credentials() -> tuple[str | None, str | None]:
        data = request.get_json(silent=True)
        if not isinstance(data, dict):
            return None, None
        username, password = data.get("username"), data.get("password")
        if not isinstance(username, str) or not isinstance(password, str):
            return None, None
        return username.strip(), password

    @app.before_request
    def start_timer() -> None:
        g.start = time.perf_counter()

    @app.after_request
    def log_request(response):
        elapsed = (time.perf_counter() - g.get("start", time.perf_counter())) * 1000
        # Log both successful and failed requests without request bodies or headers.
        log = logger.warning if response.status_code >= 400 else logger.info
        log("%s %r -> %s (%.1f ms)", request.method, request.path, response.status_code, elapsed)
        if request.path in ("/login", "/protected") or request.path.startswith("/todos"):
            response.headers["Cache-Control"] = "no-store"
        response.headers["X-Content-Type-Options"] = "nosniff"
        return response

    @app.errorhandler(HTTPException)
    def handle_http_error(exc: HTTPException):
        logger.warning("HTTP error %s: %s", exc.code, exc.name)
        return error(exc.description or exc.name, exc.code or 500)

    @app.errorhandler(Exception)
    def handle_unexpected_error(exc: Exception):
        logger.exception("Unhandled error on %s %r", request.method, request.path)
        return error("Internal server error", 500)

    @app.post("/register")
    def register():
        username, password = read_credentials()
        if username is None or password is None:
            return error("Request body must be JSON with username and password", 400)
        if not USERNAME_RE.fullmatch(username):
            return error("Username must be 3-32 characters: letters, numbers, . _ -", 400)
        if not 8 <= len(password) <= MAX_PASSWORD_LENGTH:
            return error("Password must be 8-256 characters", 400)
        db = get_db()
        try:
            with db:
                db.execute(
                    "INSERT INTO users (username, password_hash, created_at) VALUES (?, ?, ?)",
                    (username, generate_password_hash(password), utc_now()),
                )
        except sqlite3.IntegrityError:
            return error("That username is already taken", 409)
        return jsonify({"message": "Account created"}), 201

    @app.post("/login")
    def login():
        username, password = read_credentials()
        if username is None or password is None:
            return error("Request body must be JSON with username and password", 400)
        if not USERNAME_RE.fullmatch(username) or not 1 <= len(password) <= MAX_PASSWORD_LENGTH:
            return error("Invalid credentials", 401)
        row = get_db().execute(
            "SELECT id, username, password_hash FROM users WHERE username = ?", (username,)
        ).fetchone()
        stored_hash = row["password_hash"] if row else _DUMMY_HASH
        if not check_password_hash(stored_hash, password) or row is None:
            return error("Invalid credentials", 401)
        return jsonify({"token": make_token(row), "token_type": "Bearer"})

    @app.get("/protected")
    @require_auth
    def protected():
        return jsonify({"message": "Token verified", "user": g.user})

    register_task_routes(app, get_db, require_auth, error)

    return app


if __name__ == "__main__":
    create_app().run(host="127.0.0.1", port=8000, debug=False)
