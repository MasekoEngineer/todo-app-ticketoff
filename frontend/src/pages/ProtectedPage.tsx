
import { useCallback, useEffect, useState, type FormEvent } from "react";
import Spinner from "../components/Spinner";
import Brand from "../components/Brand";
import Modal from "../components/Modal";
import ThemeToggle from "../components/ThemeToggle";
import TaskForm from "../components/TaskForm";
import TaskDetail, { Status } from "../components/TaskDetail";
import { dateTime, duration } from "../format";
import { api, ApiError } from "../api";
import { useAuth } from "../context/AuthContext";
import type {
  Todo,
  User,
  TaskDetail as Detail,
  TaskDocument,
} from "../types";

type Filter = "all" | "pending" | "completed" | "deleted";

type Dialog =
  | { kind: "create" }
  | {
      kind: "view" | "edit" | "complete" | "reopen" | "delete";
      task: Todo;
    };

const filters: { value: Filter; label: string }[] = [
  { value: "all", label: "All tasks" },
  { value: "pending", label: "Pending" },
  { value: "completed", label: "Completed" },
  { value: "deleted", label: "Deleted" },
];

function Eye() {
  return (
    <svg
      width="19"
      height="19"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

export default function ProtectedPage() {
  const { token, signOut } = useAuth();

  const [user, setUser] = useState<User | null>(null);
  const [todos, setTodos] = useState<Todo[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);

  const [filter, setFilter] = useState<Filter>("all");
  const [search, setSearch] = useState("");

  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailRetry, setDetailRetry] = useState(0);

  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState("");
  const [downloading, setDownloading] = useState<number | null>(null);

  const handleError = useCallback(
    (err: unknown): string | null => {
      if (err instanceof ApiError && err.status === 401) {
        signOut(true);
        return null;
      }

      return err instanceof ApiError
        ? err.message
        : "Something went wrong. Please try again.";
    },
    [signOut]
  );

  // Verify authentication and load the task register.
  useEffect(() => {
    if (!token) return;

    let cancelled = false;

    setIsLoading(true);
    setLoadError(null);

    async function load(activeToken: string) {
      try {
        const verified = await api.protectedInfo(activeToken);
        const result = await api.listTodos(activeToken);

        if (!cancelled) {
          setUser(verified.user);
          setTodos(result.todos);
        }
      } catch (err) {
        if (!cancelled) {
          setLoadError(handleError(err));
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    }

    void load(token);

    return () => {
      cancelled = true;
    };
  }, [token, handleError, retry]);

  // Load task details, documents and audit history.
  const viewedId =
    dialog?.kind === "view" ? dialog.task.id : null;

  useEffect(() => {
    if (!token || viewedId === null) return;

    let cancelled = false;

    setDetailLoading(true);
    setDetail(null);
    setError(null);

    api
      .detail(token, viewedId)
      .then((result) => {
        if (!cancelled) {
          setDetail(result);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(handleError(err));
        }
      })
      .finally(() => {
        if (!cancelled) {
          setDetailLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [token, viewedId, handleError, detailRetry]);

  const open = (next: Dialog) => {
    // Completed and deleted tasks cannot open the edit form.
    if (
      next.kind === "edit" &&
      next.task.status !== "pending"
    ) {
      return;
    }

    setError(null);
    setNotice(null);
    setReason("");
    setDetail(null);

    if (next.kind === "view") {
      setDetailLoading(true);
    }

    setDialog(next);
  };

  const close = () => {
    if (!busy && downloading === null) {
      setDialog(null);
      setError(null);
    }
  };

  // Create or edit a task.
  const submitForm = async (body: FormData) => {
    if (
      !token ||
      !dialog ||
      busy ||
      (dialog.kind !== "create" && dialog.kind !== "edit")
    ) {
      return;
    }

    if (
      dialog.kind === "edit" &&
      dialog.task.status !== "pending"
    ) {
      setError("Reopen the task before editing it.");
      return;
    }

    setBusy(true);
    setError(null);

    try {
      const creating = dialog.kind === "create";

      const result = creating
        ? await api.createTodo(token, body)
        : await api.editTodo(token, dialog.task.id, body);

      setTodos((current) =>
        creating
          ? [result.todo, ...current]
          : current.map((t) =>
              t.id === result.todo.id ? result.todo : t
            )
      );

      if (creating) {
        setFilter("all");
        setSearch("");
      }

      setNotice(
        `${result.todo.task_code} ${
          creating ? "created" : "updated"
        } successfully.`
      );

      setDialog(null);
    } catch (err) {
      setError(handleError(err));
    } finally {
      setBusy(false);
    }
  };

  // Complete, reopen or archive a task.
  const submitReason = async (
    event: FormEvent<HTMLFormElement>
  ) => {
    event.preventDefault();

    if (
      !token ||
      !dialog ||
      busy ||
      !reason.trim() ||
      !("task" in dialog)
    ) {
      return;
    }

    if (
      !["complete", "reopen", "delete"].includes(dialog.kind)
    ) {
      return;
    }

    setBusy(true);
    setError(null);

    try {
      const result =
        dialog.kind === "delete"
          ? await api.deleteTodo(
              token,
              dialog.task.id,
              reason.trim()
            )
          : await api.changeStatus(
              token,
              dialog.task.id,
              dialog.kind === "complete",
              reason.trim()
            );

      setTodos((current) =>
        current.map((t) =>
          t.id === result.todo.id ? result.todo : t
        )
      );

      setFilter("all");
      setSearch("");

      setNotice(
        `${result.todo.task_code} ${
          dialog.kind === "delete"
            ? "archived"
            : dialog.kind === "complete"
            ? "completed"
            : "reopened"
        } successfully.`
      );

      setDialog(null);
    } catch (err) {
      setError(handleError(err));
    } finally {
      setBusy(false);
    }
  };

  // Download an attachment.
  const download = async (doc: TaskDocument) => {
    if (!token || !detail || downloading !== null) return;

    setDownloading(doc.id);
    setError(null);

    try {
      await api.download(token, detail.todo.id, doc);
    } catch (err) {
      setError(handleError(err));
    } finally {
      setDownloading(null);
    }
  };

  // Calculate task statistics and filter the register.
  const count = (status: Filter) =>
    status === "all"
      ? todos.length
      : todos.filter((t) => t.status === status).length;

  const query = search.trim().toLowerCase();

  const visible = todos.filter(
    (t) =>
      (filter === "all" || t.status === filter) &&
      (!query ||
        [t.task_code, t.description, t.additional_info].some(
          (text) => text.toLowerCase().includes(query)
        ))
  );

  const actionTitle =
    dialog && "task" in dialog
      ? dialog.kind === "complete"
        ? "Complete task"
        : dialog.kind === "reopen"
        ? "Reopen task"
        : "Delete task"
      : "";

  const reasonLabel =
    dialog?.kind === "complete"
      ? "Reason for completing"
      : dialog?.kind === "reopen"
      ? "Reason for reopening"
      : "Reason for deleting";

  return (
    <div className="app-shell">
      {/* Navigation */}
      <header className="topbar">
        <div className="topbar-inner register-width">
          <Brand />

          <div className="account-actions">
            {user && (
              <span className="user-name">
                <span className="avatar" aria-hidden="true">
                  {user.username[0].toUpperCase()}
                </span>
                {user.username}
              </span>
            )}

            <ThemeToggle />

            <button
              type="button"
              className="btn btn-outline"
              onClick={() => signOut()}
            >
              Log out
            </button>
          </div>
        </div>
      </header>

      <main className="dashboard register-width">
        {/* Loading state */}
        {isLoading && (
          <div className="panel loading-panel" role="status">
            <Spinner label="Loading" />
            Loading your task register…
          </div>
        )}

        {/* Error state */}
        {loadError && (
          <div className="panel load-error">
            <p className="alert alert-error" role="alert">
              {loadError}
            </p>

            <button
              className="btn btn-primary"
              onClick={() => setRetry((v) => v + 1)}
            >
              Try again
            </button>
          </div>
        )}

        {!isLoading && !loadError && user && (
          <>
            {/* Dashboard heading */}
            <div className="dashboard-heading">
              <div>
                <h1>Task register</h1>
                <p className="muted">
                  Track tasks, documents and their lifecycle.
                </p>
              </div>

              <button
                type="button"
                className="btn btn-primary"
                onClick={() => open({ kind: "create" })}
              >
                + New task
              </button>
            </div>

            {/* Task statistics */}
            <section
              className="stats register-stats"
              aria-label="Task overview"
            >
              {filters.map((f) => (
                <div
                  className={`stat ${
                    f.value === "completed"
                      ? "stat-completed"
                      : ""
                  }`}
                  key={f.value}
                >
                  <span>
                    {f.value === "all"
                      ? "Total registered"
                      : f.value === "deleted"
                      ? "Deleted / archived"
                      : f.label}
                  </span>

                  <strong>{count(f.value)}</strong>
                </div>
              ))}
            </section>

            {notice && (
              <p className="alert alert-ok notice" role="status">
                {notice}
              </p>
            )}

            <section className="panel register-panel">
              {/* Filters and search */}
              <div className="register-toolbar">
                <nav
                  className="filters register-filters"
                  aria-label="Filter tasks"
                >
                  {filters.map((f) => (
                    <button
                      key={f.value}
                      type="button"
                      className={
                        filter === f.value
                          ? "filter active"
                          : "filter"
                      }
                      aria-pressed={filter === f.value}
                      onClick={() => setFilter(f.value)}
                    >
                      {f.label}
                    </button>
                  ))}
                </nav>

                <div className="search-wrap">
                  <label
                    className="sr-only"
                    htmlFor="search-task"
                  >
                    Search tasks
                  </label>

                  <input
                    id="search-task"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search ID or task…"
                  />
                </div>

                <button
                  className="btn btn-outline"
                  type="button"
                  onClick={() => setRetry((v) => v + 1)}
                >
                  Refresh
                </button>
              </div>

              {/* Task register */}
              {visible.length === 0 ? (
                <div className="empty-state">
                  <span
                    className="empty-icon"
                    aria-hidden="true"
                  >
                    ✓
                  </span>

                  <h3>
                    {todos.length
                      ? "No matching tasks"
                      : "Your register is empty"}
                  </h3>

                  <p className="muted">
                    {todos.length
                      ? "Try a different filter or search."
                      : "Create your first task to get started."}
                  </p>
                </div>
              ) : (
                <div className="table-scroll">
                  <table className="data-table task-register">
                    <thead>
                      <tr>
                        <th>Task ID</th>
                        <th>Description</th>
                        <th>Docs</th>
                        <th>Status</th>
                        <th>Created</th>
                        <th>Lifecycle duration</th>
                        <th>Actions</th>
                      </tr>
                    </thead>

                    <tbody>
                      {visible.map((task) => (
                        <tr
                          key={task.id}
                          className={
                            task.status === "deleted"
                              ? "archived-row"
                              : ""
                          }
                        >
                          <td>
                            <button
                              className="id-button"
                              onClick={() =>
                                open({ kind: "view", task })
                              }
                            >
                              {task.task_code}
                            </button>
                          </td>

                          <td className="description-cell">
                            <span className="cell-preview">
                              {task.description}
                            </span>
                          </td>

                          <td className="numeric-cell">
                            {task.attachment_count}
                          </td>

                          <td>
                            <Status status={task.status} />
                          </td>

                          <td className="date-cell">
                            {dateTime(task.created_at)}
                          </td>

                          <td className="date-cell">
                            {duration(task.lifecycle_seconds)}
                          </td>

                          <td>
                            <div className="register-actions">
                              {/* All tasks can be viewed. */}
                              <button
                                className="btn btn-outline btn-small icon-button"
                                title="View task"
                                aria-label={`View ${task.task_code}`}
                                onClick={() =>
                                  open({ kind: "view", task })
                                }
                              >
                                <Eye />
                              </button>

                              {task.status !== "deleted" && (
                                <>
                                  {/* Edit only pending tasks. */}
                                  {task.status === "pending" && (
                                    <button
                                      className="btn btn-outline btn-small"
                                      onClick={() =>
                                        open({
                                          kind: "edit",
                                          task,
                                        })
                                      }
                                    >
                                      Edit
                                    </button>
                                  )}

                                  {/* Completed tasks must be reopened. */}
                                  <button
                                    className="btn btn-outline btn-small"
                                    onClick={() =>
                                      open({
                                        kind:
                                          task.status ===
                                          "completed"
                                            ? "reopen"
                                            : "complete",
                                        task,
                                      })
                                    }
                                  >
                                    {task.status === "completed"
                                      ? "Reopen"
                                      : "Done"}
                                  </button>

                                  {/* Soft deletion / archiving. */}
                                  <button
                                    className="btn btn-quiet-danger btn-small"
                                    onClick={() =>
                                      open({
                                        kind: "delete",
                                        task,
                                      })
                                    }
                                  >
                                    Delete
                                  </button>
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <div className="register-count">
                {visible.length} of {todos.length} tasks
              </div>
            </section>
          </>
        )}
      </main>

      {/* Create task modal */}
      {dialog?.kind === "create" && (
        <Modal
          title="Create task"
          subtitle="The task ID is assigned automatically when you save."
          busy={busy}
          onClose={close}
        >
          <TaskForm
            busy={busy}
            error={error}
            onSubmit={(body) => void submitForm(body)}
            onCancel={close}
          />
        </Modal>
      )}

      {/* Edit task modal: pending tasks only */}
      {dialog?.kind === "edit" &&
        dialog.task.status === "pending" && (
          <Modal
            title={`Edit ${dialog.task.task_code}`}
            subtitle={dialog.task.description}
            busy={busy}
            onClose={close}
          >
            <TaskForm
              task={dialog.task}
              busy={busy}
              error={error}
              onSubmit={(body) => void submitForm(body)}
              onCancel={close}
            />
          </Modal>
        )}

      {/* Task details, documents and audit trail */}
      {dialog?.kind === "view" && (
        <Modal
          title={`${dialog.task.task_code} · ${dialog.task.description}`}
          wide
          busy={downloading !== null}
          onClose={close}
        >
          <TaskDetail
            detail={detail}
            loading={detailLoading}
            error={error}
            downloading={downloading}
            onDownload={(doc) => void download(doc)}
            retry={() => setDetailRetry((v) => v + 1)}
          />
        </Modal>
      )}

      {/* Complete, reopen and delete modal */}
      {dialog &&
        (dialog.kind === "complete" ||
          dialog.kind === "reopen" ||
          dialog.kind === "delete") && (
          <Modal
            title={`${actionTitle} · ${dialog.task.task_code}`}
            subtitle={dialog.task.description}
            busy={busy}
            onClose={close}
          >
            <form
              className="modal-form"
              onSubmit={submitReason}
            >
              {dialog.kind === "delete" && (
                <p className="alert alert-neutral">
                  This task will be marked deleted. Its
                  details, documents and audit history will
                  be retained, and it will become read-only.
                </p>
              )}

              {error && (
                <p className="alert alert-error" role="alert">
                  {error}
                </p>
              )}

              <label htmlFor="action-reason">
                {reasonLabel}{" "}
                <span className="required">*</span>
              </label>

              <textarea
                id="action-reason"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                rows={4}
                required
                autoFocus
                maxLength={1000}
                disabled={busy}
                placeholder="Explain the reason for this action…"
              />

              <div className="modal-footer">
                <button
                  className="btn btn-outline"
                  type="button"
                  onClick={close}
                  disabled={busy}
                >
                  Cancel
                </button>

                <button
                  type="submit"
                  className={`btn ${
                    dialog.kind === "delete"
                      ? "btn-danger"
                      : "btn-primary"
                  }`}
                  disabled={busy || !reason.trim()}
                >
                  {busy ? (
                    <>
                      <Spinner label="Saving" />
                      Saving…
                    </>
                  ) : dialog.kind === "delete" ? (
                    "Archive task"
                  ) : dialog.kind === "complete" ? (
                    "Mark complete"
                  ) : (
                    "Reopen task"
                  )}
                </button>
              </div>
            </form>
          </Modal>
        )}
    </div>
  );
}
