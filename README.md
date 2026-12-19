# Tickoff — Auditable Task Register

Tickoff is a full-stack, private task management application for the Muzukuru IT Intern competency task. It retains the original Flask authentication API and React/TypeScript frontend, and adds a complete task register with supporting documents and auditable lifecycle history.

## Features

- Register, sign in, verify a JWT on the protected route and log out.
- Auto-generated, application-wide, permanent task references: **MT2601, MT2602, MT2603 … MT26100** (fixed prefix MT26; sequence is padded to at least two digits). Existing tasks retain their internal ID, and their public reference is derived from it. Numbers are not reused when tasks are archived.
- Required description; optional additional information and supporting attachments.
- Searchable task table, status filters, document count and lifecycle duration.
- Eye/view modal with all task information, timestamps, document index, Bearer-protected file downloads and chronological audit history (newest first).
- Edit, complete, reopen and delete actions require a nonblank reason; each event is recorded with the authenticated actor, UTC timestamp and change details.
- Soft deletion: records and documents remain available under the Deleted filter. Archived tasks are read-only.
- Persistent light/dark theme toggle.
- Server-side validation, SQLite persistence, request and error logging, CORS, strict TypeScript, responsive layout and automated tests.

## Stack

Python 3.12 / Flask / PyJWT / Werkzeug / SQLite; React 18 / TypeScript / Vite / React Router / CSS.

**Recommended prerequisites:** Python 3.12 (Python 3.10+ syntax), Node.js 22 or 24, npm and Git. Verified using Python 3.12 and Node.js 24.

## Run locally (Windows PowerShell)

Extract the archive and open the `todo-app` folder. Open two terminals at the project root.

**Terminal 1 — Backend**

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe app.py
```

Leave the backend running at port 8000. You do not need to activate the virtual environment.

**Terminal 2 — Frontend**

```powershell
cd frontend
npm ci
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) in a browser. Register an account and sign in. Use the exact localhost origin, not 127.0.0.1:3000, unless you change the backend's CORS configuration.

## Run locally (macOS/Linux)

**Terminal 1**

```bash
cd backend
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python app.py
```

**Terminal 2**

```bash
cd frontend
npm ci
npm run dev
```

## Upgrade from the earlier Tickoff ZIP

1. Stop both old development servers with Ctrl+C.
2. Make a backup copy of the old `backend/users.db` file while the app is stopped.
3. Extract the new ZIP into a **different** directory.
4. If you want to keep your accounts and tasks, copy the old `users.db` into the new project's `backend` directory **before** starting the new backend. Keep your backup elsewhere.
5. Run the setup commands above in the new directory. The backend adds missing columns and the document/audit tables automatically. Sign in again.

Starting without copying a database creates an empty database. No demo accounts, task data or secrets are bundled. The old application should not be used to edit an upgraded database.

Legacy records retain their IDs, original creation and last-updated timestamps, and pending/completed status. A migration audit event is added. Earlier edits, reasons and exact completion timestamps were not recorded by the previous version and cannot be reconstructed; unknown dates/durations are not fabricated.

## Task lifecycle

| Status | Meaning | Lifecycle duration |
| --- | --- | --- |
| Pending | Open task | Time from creation to latest server read |
| Completed | Marked done with a reason | Time from creation to completion |
| Deleted | Soft-deleted / archived with a reason | Time from creation to deletion |

Completed tasks may be reopened with a reason. A reopened task becomes pending and resets current completion fields; earlier completion dates/reasons remain in its audit history. Editing a task records before/after values and its latest edit reason. A completed task may be archived later, retaining its completion and deletion information. All timestamps are stored in UTC; the UI displays local dates and times.

The application audit trail is append-only through the API and captures created, edited, completed, reopened, deleted and imported events. It is not an externally immutable or cryptographically tamper-proof log: anyone with direct write access to the SQLite file can alter its contents.

## Document index

Attach up to **5 documents per task**, each at most 5 MB. Allowed filename extensions: PDF, DOC, DOCX, XLS, XLSX, PPT, PPTX, TXT, CSV, PNG, JPG and JPEG. Empty files and unsupported extensions are rejected. Uploads are stored in SQLite alongside their sanitized name, byte count and upload time, so copying/backup of the database preserves attachments. Editing may add more documents up to the limit. Existing documents are retained for audit and are not individually removed.

All downloads require the JWT and task ownership. Downloads are served as attachments, never as executable web pages. This local demo checks name, size and extension, not document contents or malware. Production systems should use malware scanning and suitable storage/quotas.

## Configuration

| Setting | Default |
| --- | --- |
| Backend `SECRET_KEY` | Random per server process |
| Backend `DB_PATH` | `backend/users.db` |
| Backend `FRONTEND_ORIGIN` | `http://localhost:3000` |
| Frontend `VITE_API_URL` | `http://localhost:8000` |

Use at least a 32-byte persistent, securely stored secret if sessions must survive server restarts. Do not commit it. To generate one in PowerShell:

```powershell
$env:SECRET_KEY = (.\.venv\Scripts\python.exe -c "import secrets; print(secrets.token_hex(32))")
```

Reuse the same securely stored value on later runs if necessary. To change the API URL, copy `frontend/.env.example` to `frontend/.env` and edit it.

## API

Base: `http://localhost:8000`. Protected endpoints require `Authorization: Bearer <token>`. All task queries and document downloads are scoped to the authenticated owner.

| Method | Route | Input | Success |
| --- | --- | --- | --- |
| POST | `/register` | JSON username, password | 201 |
| POST | `/login` | JSON username, password | 200 token |
| GET | `/protected` | Bearer token | 200 user |
| GET | `/todos` | — | 200 {todos} |
| POST | `/todos` | JSON or multipart description, optional additional_info; repeat multipart attachments | 201 {todo} |
| GET | `/todos/<id>` | Numeric internal ID | 200 {todo, documents, audit} |
| PATCH | `/todos/<id>` | JSON or multipart description/additional_info, optional new attachments, reason | 200 {todo} |
| PATCH | `/todos/<id>` | JSON completed (boolean), reason | 200 {todo} |
| DELETE | `/todos/<id>` | JSON reason | 200 {todo, message}; retained record |
| GET | `/todos/<id>/attachments/<document_id>/download` | Bearer token | 200 bytes |

Description: 1–200 characters; additional information: up to 4,000 characters; reason: 1–1,000 characters. The server sets the task ID, actor, timestamps and status. The reference is not client-provided. The list includes all statuses; the client filters and searches it.

Common errors: 400 validation; 401 absent/invalid/expired token; 404 task/document not found or not owned; 409 duplicate registration or invalid state change; 413 upload too large.

## Architecture

```mermaid
flowchart LR
    A[React / TypeScript] -->|HTTP JSON, multipart, JWT| B[Flask API]
    B -->|Authentication and authorization| C[(SQLite)]
    C --- U[users]
    C --- T[todos]
    C --- D[task_documents]
    C --- H[task_audit]
    B --> L[app.log]
```

The backend uses parameterized SQL and transactions to keep task changes, uploaded documents and audit events together. Task references use SQLite AUTOINCREMENT, so identities are unique across users without exposing any other user's private data.

## Tests

From backend (after installing dependencies):

```powershell
.\.venv\Scripts\python.exe -m unittest discover -s tests -v
```

On macOS/Linux use `.venv/bin/python -m unittest discover -s tests -v`.

From frontend:

```bash
npm run build
```

GitHub Actions checks the API tests and frontend build. See [TEST_RESULTS.md](TEST_RESULTS.md) and [SUBMISSION_CHECKLIST.md](SUBMISSION_CHECKLIST.md).

## Screenshots

![Task register](screenshots/dashboard.png)

[Create task](screenshots/create-task.png) · [Task details and audit](screenshots/task-details.png) · [Dark mode](screenshots/dashboard-dark.png) · [Mobile register](screenshots/dashboard-mobile.png)

These are screenshots of a temporary demonstration account, not bundled data.

## Security and production scope

Passwords are salted and hashed using scrypt; password, JWT and secret values are never logged. JWTs expire after 60 minutes and require valid claims and an existing user. Logout clears the browser's localStorage token; already-issued tokens remain valid until expiry. localStorage is readable by injected scripts. In production, use a stronger session design, HTTPS, managed secrets, request rate limiting, security headers, backup/retention policies, file scanning and a production WSGI server. SQLite files, logs, environment files, virtual environments and installed npm dependencies must not be committed.

This is a local assessment application, not a production deployment.
