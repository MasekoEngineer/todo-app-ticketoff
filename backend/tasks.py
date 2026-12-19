"""Private task register, document index and append-only application audit history."""
import io
import json
import sqlite3
from datetime import datetime, timezone
from pathlib import Path

from flask import g, jsonify, request, send_file
from werkzeug.utils import secure_filename

TASK_PREFIX = "MT26"
MAX_DESCRIPTION = 200
MAX_INFO = 4000
MAX_REASON = 1000
MAX_DOCUMENTS = 5
MAX_DOCUMENT_SIZE = 5 * 1024 * 1024
ALLOWED_EXTENSIONS = {".pdf", ".doc", ".docx", ".xls", ".xlsx", ".ppt", ".pptx",
                      ".txt", ".csv", ".png", ".jpg", ".jpeg"}
MAX_SQLITE_ID = 9223372036854775807


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def init_task_schema(db: sqlite3.Connection) -> None:
    """Upgrade older Tickoff databases in place without discarding users or tasks."""
    with db:
        db.execute("BEGIN IMMEDIATE")
        columns = {row[1] for row in db.execute("PRAGMA table_info(todos)")}
        additions = {
            "additional_info": "TEXT NOT NULL DEFAULT ''",
            "completed_at": "TEXT",
            "deleted_at": "TEXT",
            "completion_reason": "TEXT",
            "edit_reason": "TEXT",
            "deletion_reason": "TEXT",
        }
        for name, definition in additions.items():
            if name not in columns:
                db.execute(f"ALTER TABLE todos ADD COLUMN {name} {definition}")
        db.execute("""
            CREATE TABLE IF NOT EXISTS task_documents (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                task_id INTEGER NOT NULL REFERENCES todos(id),
                filename TEXT NOT NULL,
                size_bytes INTEGER NOT NULL CHECK(size_bytes > 0),
                contents BLOB NOT NULL,
                uploaded_at TEXT NOT NULL
            )
        """)
        db.execute("CREATE INDEX IF NOT EXISTS task_documents_task_idx ON task_documents(task_id)")
        db.execute("""
            CREATE TABLE IF NOT EXISTS task_audit (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                task_id INTEGER NOT NULL REFERENCES todos(id),
                actor_id INTEGER NOT NULL REFERENCES users(id),
                actor_username TEXT NOT NULL,
                action TEXT NOT NULL CHECK(action IN ('created','edited','completed','reopened','deleted','imported')),
                reason TEXT,
                occurred_at TEXT NOT NULL,
                details TEXT NOT NULL
            )
        """)
        db.execute("CREATE INDEX IF NOT EXISTS task_audit_task_idx ON task_audit(task_id)")
        # Old task dates remain in their original fields; never fabricate missing history.
        stamp = now_iso()
        db.execute("""
            INSERT INTO task_audit(task_id, actor_id, actor_username, action, reason, occurred_at, details)
            SELECT t.id, t.user_id, u.username, 'imported',
                   'Existing task migrated; changes before this upgrade were not recorded.',
                   ?, '{"migration": "Previous task state preserved"}'
            FROM todos t JOIN users u ON t.user_id = u.id
            WHERE NOT EXISTS (SELECT 1 FROM task_audit a WHERE a.task_id = t.id)
        """, (stamp,))


def task_code(task_id: int) -> str:
    # AUTOINCREMENT and soft deletion ensure numbers are not reused; 01, 02, ... 100.
    return f"{TASK_PREFIX}{task_id:02d}"


def task_status(row: sqlite3.Row) -> str:
    return "deleted" if row["deleted_at"] else "completed" if row["completed"] else "pending"


def serialize_task(row: sqlite3.Row) -> dict:
    status = task_status(row)
    # For archived tasks measure creation to deletion, for completed tasks to completion.
    end = row["deleted_at"] if status == "deleted" else row["completed_at"] if status == "completed" else now_iso()
    duration = None
    if end:
        try:
            duration = max(0, int((datetime.fromisoformat(end) - datetime.fromisoformat(row["created_at"])).total_seconds()))
        except (ValueError, TypeError):
            pass
    return {
        "id": row["id"], "task_code": task_code(row["id"]),
        "description": row["title"], "additional_info": row["additional_info"],
        "completed": bool(row["completed"]), "status": status,
        "created_at": row["created_at"], "updated_at": row["updated_at"],
        "completed_at": row["completed_at"], "deleted_at": row["deleted_at"],
        "completion_reason": row["completion_reason"], "edit_reason": row["edit_reason"],
        "deletion_reason": row["deletion_reason"], "lifecycle_seconds": duration,
        "attachment_count": row["attachment_count"],
    }


def read_payload() -> tuple[dict | None, list]:
    if request.mimetype == "multipart/form-data":
        if set(request.files) - {"attachments"}:
            return None, []
        # Reject ambiguous repeated text fields.
        if any(len(request.form.getlist(key)) != 1 for key in request.form):
            return None, []
        return request.form.to_dict(), request.files.getlist("attachments")
    data = request.get_json(silent=True)
    return (data if isinstance(data, dict) else None), []


def read_documents(files: list) -> list[tuple[str, bytes]]:
    if len(files) > MAX_DOCUMENTS:
        raise ValueError(f"Maximum {MAX_DOCUMENTS} documents per task")
    results = []
    for file in files:
        name = secure_filename(file.filename or "")
        if not name or len(name) > 180 or Path(name).suffix.lower() not in ALLOWED_EXTENSIONS:
            raise ValueError("Unsupported filename or file type. Use PDF, Office documents, TXT, CSV, PNG or JPEG.")
        content = file.stream.read(MAX_DOCUMENT_SIZE + 1)
        if not content:
            raise ValueError(f"{name}: file is empty")
        if len(content) > MAX_DOCUMENT_SIZE:
            raise ValueError(f"{name}: maximum file size is 5 MB")
        results.append((name, content))
    return results


def good_text(value: object, limit: int, required: bool = True) -> bool:
    return isinstance(value, str) and len(value.strip()) <= limit and (not required or bool(value.strip()))


def register_task_routes(app, get_db, require_auth, error) -> None:
    task_select = """SELECT t.*, (SELECT count(*) FROM task_documents d WHERE d.task_id = t.id) AS attachment_count FROM todos t"""

    def own_task(task_id):
        if not 1 <= task_id <= MAX_SQLITE_ID:
            return None
        return get_db().execute(
            task_select + " WHERE t.id = ? AND t.user_id = ?", (task_id, g.user["id"])
        ).fetchone()

    def audit(task_id, action, reason, stamp, details):
        get_db().execute(
            "INSERT INTO task_audit(task_id, actor_id, actor_username, action, reason, occurred_at, details) VALUES (?, ?, ?, ?, ?, ?, ?)",
            (task_id, g.user["id"], g.user["username"], action, reason, stamp, json.dumps(details, ensure_ascii=False)),
        )

    def save_documents(task_id, documents, stamp):
        for name, data in documents:
            get_db().execute(
                "INSERT INTO task_documents(task_id, filename, size_bytes, contents, uploaded_at) VALUES (?, ?, ?, ?, ?)",
                (task_id, name, len(data), data, stamp),
            )

    @app.get("/todos")
    @require_auth
    def list_todos():
        rows = get_db().execute(
            task_select + " WHERE t.user_id = ? ORDER BY t.id DESC", (g.user["id"],)
        ).fetchall()
        return jsonify({"todos": [serialize_task(row) for row in rows]})

    @app.get("/todos/<int:todo_id>")
    @require_auth
    def detail(todo_id):
        row = own_task(todo_id)
        if row is None:
            return error("Task not found", 404)
        db = get_db()
        documents = [dict(r) for r in db.execute(
            "SELECT id, filename, size_bytes, uploaded_at FROM task_documents WHERE task_id = ? ORDER BY id", (todo_id,)
        )]
        events = []
        for event in db.execute(
            "SELECT id, actor_id, actor_username, action, reason, occurred_at, details FROM task_audit WHERE task_id = ? ORDER BY id DESC", (todo_id,)
        ):
            data = dict(event)
            data["details"] = json.loads(data["details"])
            events.append(data)
        return jsonify({"todo": serialize_task(row), "documents": documents, "audit": events})

    @app.post("/todos")
    @require_auth
    def create_todo():
        data, files = read_payload()
        if data is None or set(data) - {"description", "additional_info"}:
            return error("Provide description, optional additional information and attachments", 400)
        if not good_text(data.get("description"), MAX_DESCRIPTION):
            return error("Description must be 1-200 characters", 400)
        if not good_text(data.get("additional_info", ""), MAX_INFO, False):
            return error("Additional information must be at most 4000 characters", 400)
        try:
            docs = read_documents(files)
        except ValueError as exc:
            return error(str(exc), 400)
        stamp = now_iso()
        db = get_db()
        with db:
            cursor = db.execute(
                "INSERT INTO todos (user_id, title, additional_info, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
                (g.user["id"], data["description"].strip(), data.get("additional_info", "").strip(), stamp, stamp),
            )
            task_id = cursor.lastrowid
            save_documents(task_id, docs, stamp)
            audit(task_id, "created", None, stamp, {
                "description": data["description"].strip(),
                "additional_info": data.get("additional_info", "").strip(),
                "attachments_added": [name for name, _ in docs],
            })
            row = own_task(task_id)
        return jsonify({"todo": serialize_task(row)}), 201

    @app.patch("/todos/<int:todo_id>")
    @require_auth
    def update_todo(todo_id):
        data, files = read_payload()
        if data is None or not good_text(data.get("reason"), MAX_REASON):
            return error("A reason of 1-1000 characters is required", 400)
        reason = data["reason"].strip()
        status_change = "completed" in data
        if status_change:
            if set(data) != {"completed", "reason"} or files or type(data["completed"]) is not bool:
                return error("Provide a boolean completed value and reason only", 400)
            docs = []
        else:
            if set(data) - {"description", "additional_info", "reason"} or (not files and not ({"description", "additional_info"} & set(data))):
                return error("Provide changed task details or attachments and a reason", 400)
            if "description" in data and not good_text(data["description"], MAX_DESCRIPTION):
                return error("Description must be 1-200 characters", 400)
            if "additional_info" in data and not good_text(data["additional_info"], MAX_INFO, False):
                return error("Additional information must be at most 4000 characters", 400)
            try:
                docs = read_documents(files)
            except ValueError as exc:
                return error(str(exc), 400)
        db = get_db()
        with db:
            db.execute("BEGIN IMMEDIATE")
            previous = own_task(todo_id)
            if previous is None:
                return error("Task not found", 404)
            if previous["deleted_at"]:
                return error("Archived tasks are read-only", 409)
            stamp = now_iso()
            if status_change:
                target = data["completed"]
                if bool(previous["completed"]) == target:
                    return error("Task already has this status", 409)
                action = "completed" if target else "reopened"
                db.execute(
                    "UPDATE todos SET completed=?, completed_at=?, completion_reason=?, updated_at=? WHERE id=? AND user_id=?",
                    (int(target), stamp if target else None, reason if target else None, stamp, todo_id, g.user["id"]),
                )
                audit(todo_id, action, reason, stamp, {"status": {"before": task_status(previous), "after": "completed" if target else "pending"}})
            else:
                description = data.get("description", previous["title"]).strip()
                info = data.get("additional_info", previous["additional_info"]).strip()
                if previous["attachment_count"] + len(docs) > MAX_DOCUMENTS:
                    return error(f"Maximum {MAX_DOCUMENTS} documents per task", 400)
                changes = {}
                if description != previous["title"]:
                    changes["description"] = {"before": previous["title"], "after": description}
                if info != previous["additional_info"]:
                    changes["additional_info"] = {"before": previous["additional_info"], "after": info}
                if docs:
                    changes["attachments_added"] = [name for name, _ in docs]
                if not changes:
                    return error("No changes to save", 400)
                db.execute(
                    "UPDATE todos SET title=?, additional_info=?, edit_reason=?, updated_at=? WHERE id=? AND user_id=?",
                    (description, info, reason, stamp, todo_id, g.user["id"]),
                )
                save_documents(todo_id, docs, stamp)
                audit(todo_id, "edited", reason, stamp, changes)
            row = own_task(todo_id)
        return jsonify({"todo": serialize_task(row)})

    @app.delete("/todos/<int:todo_id>")
    @require_auth
    def delete_todo(todo_id):
        data = request.get_json(silent=True)
        if not isinstance(data, dict) or set(data) != {"reason"} or not good_text(data["reason"], MAX_REASON):
            return error("A deletion reason of 1-1000 characters is required", 400)
        reason = data["reason"].strip()
        db = get_db()
        with db:
            db.execute("BEGIN IMMEDIATE")
            previous = own_task(todo_id)
            if previous is None:
                return error("Task not found", 404)
            if previous["deleted_at"]:
                return error("Task is already archived", 409)
            stamp = now_iso()
            db.execute(
                "UPDATE todos SET deleted_at=?, deletion_reason=?, updated_at=? WHERE id=? AND user_id=?",
                (stamp, reason, stamp, todo_id, g.user["id"]),
            )
            audit(todo_id, "deleted", reason, stamp, {"status": {"before": task_status(previous), "after": "deleted"}})
            row = own_task(todo_id)
        return jsonify({"message": "Task archived", "todo": serialize_task(row)})

    @app.get("/todos/<int:todo_id>/attachments/<int:attachment_id>/download")
    @require_auth
    def download_document(todo_id, attachment_id):
        if not 1 <= todo_id <= MAX_SQLITE_ID or not 1 <= attachment_id <= MAX_SQLITE_ID:
            return error("Document not found", 404)
        row = get_db().execute("""
            SELECT d.filename, d.contents FROM task_documents d JOIN todos t ON t.id=d.task_id
            WHERE d.id=? AND d.task_id=? AND t.user_id=?
        """, (attachment_id, todo_id, g.user["id"])).fetchone()
        if row is None:
            return error("Document not found", 404)
        # Always download bytes; never expose arbitrary uploads as executable web content.
        return send_file(io.BytesIO(row["contents"]), mimetype="application/octet-stream",
                         as_attachment=True, download_name=row["filename"], max_age=0)
