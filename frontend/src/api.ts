import type {
  Credentials, LoginResponse, MessageResponse, ProtectedResponse,
  Todo, TodoListResponse, TodoResponse, TaskDetail, TaskDocument, AuditEvent,
} from "./types";

const API_URL = (import.meta.env.VITE_API_URL ?? "http://localhost:8000").replace(/\/$/, "");
export class ApiError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}
interface RequestOptions { method?: "GET" | "POST" | "PATCH" | "DELETE"; body?: unknown; token?: string }
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function isMessage(value: unknown): value is MessageResponse {
  return isRecord(value) && typeof value.message === "string";
}
function isLogin(value: unknown): value is LoginResponse {
  return isRecord(value) && typeof value.token === "string" && value.token.length > 0 && value.token_type === "Bearer";
}
function isProtected(value: unknown): value is ProtectedResponse {
  return isRecord(value) && typeof value.message === "string" && isRecord(value.user) &&
    typeof value.user.id === "number" && typeof value.user.username === "string";
}
function isNullableString(value: unknown): value is string | null { return value === null || typeof value === "string"; }
function isTodo(value: unknown): value is Todo {
  return isRecord(value) && typeof value.id === "number" && typeof value.task_code === "string" &&
    typeof value.description === "string" && typeof value.additional_info === "string" &&
    typeof value.completed === "boolean" && ["pending", "completed", "deleted"].some(s => value.status === s) &&
    typeof value.created_at === "string" && typeof value.updated_at === "string" &&
    isNullableString(value.completed_at) && isNullableString(value.deleted_at) && isNullableString(value.completion_reason) &&
    isNullableString(value.edit_reason) && isNullableString(value.deletion_reason) &&
    (value.lifecycle_seconds === null || typeof value.lifecycle_seconds === "number") && typeof value.attachment_count === "number";
}
function isTodoList(value: unknown): value is TodoListResponse {
  return isRecord(value) && Array.isArray(value.todos) && value.todos.every(isTodo);
}
function isTodoResponse(value: unknown): value is TodoResponse {
  return isRecord(value) && isTodo(value.todo);
}
function isDocument(value: unknown): value is TaskDocument {
  return isRecord(value) && typeof value.id === "number" && typeof value.filename === "string" &&
    typeof value.size_bytes === "number" && typeof value.uploaded_at === "string";
}
function isAudit(value: unknown): value is AuditEvent {
  return isRecord(value) && typeof value.id === "number" && typeof value.actor_id === "number" &&
    typeof value.actor_username === "string" && ["created", "edited", "completed", "reopened", "deleted", "imported"].some(a => a === value.action) &&
    isNullableString(value.reason) && typeof value.occurred_at === "string" && isRecord(value.details);
}
function isDetail(value: unknown): value is TaskDetail {
  return isRecord(value) && isTodo(value.todo) && Array.isArray(value.documents) && value.documents.every(isDocument) &&
    Array.isArray(value.audit) && value.audit.every(isAudit);
}

async function request<T>(path: string, validate: (value: unknown) => value is T, options: RequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (options.body !== undefined && !(options.body instanceof FormData)) headers["Content-Type"] = "application/json";
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 30000);
  try {
    const response = await fetch(`${API_URL}${path}`, {
      method: options.method ?? "GET", headers,
      body: options.body instanceof FormData ? options.body : options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: controller.signal,
    });
    let data: unknown = null;
    try { data = await response.json(); } catch { /* unexpected non-JSON */ }
    if (!response.ok) {
      const message = isRecord(data) && typeof data.error === "string" ? data.error : `Request failed (${response.status})`;
      throw new ApiError(message, response.status);
    }
    if (!validate(data)) throw new ApiError("Unexpected server response. Please try again.", 502);
    return data;
  } catch (error: unknown) {
    if (error instanceof ApiError) throw error;
    if (controller.signal.aborted) throw new ApiError("Request timed out. Refresh and check whether the change was saved.", 0);
    throw new ApiError("Cannot reach the server. Check that the backend is running.", 0);
  } finally { window.clearTimeout(timeout); }
}

async function download(token: string, taskId: number, doc: TaskDocument): Promise<void> {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 30000);
  try {
    const response = await fetch(`${API_URL}/todos/${taskId}/attachments/${doc.id}/download`, {
      headers: { Authorization: `Bearer ${token}` }, signal: controller.signal,
    });
    if (!response.ok) throw new ApiError("Unable to download the document.", response.status);
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = doc.filename;
    document.body.append(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw new ApiError("Could not download the document. Please try again.", 0);
  } finally { window.clearTimeout(timeout); }
}

export const api = {
  register: (credentials: Credentials) => request("/register", isMessage, { method: "POST", body: credentials }),
  login: (credentials: Credentials) => request("/login", isLogin, { method: "POST", body: credentials }),
  protectedInfo: (token: string) => request("/protected", isProtected, { token }),
  listTodos: (token: string) => request("/todos", isTodoList, { token }),
  detail: (token: string, id: number) => request(`/todos/${id}`, isDetail, { token }),
  createTodo: (token: string, body: FormData) => request("/todos", isTodoResponse, { method: "POST", token, body }),
  editTodo: (token: string, id: number, body: FormData) => request(`/todos/${id}`, isTodoResponse, { method: "PATCH", token, body }),
  changeStatus: (token: string, id: number, completed: boolean, reason: string) =>
    request(`/todos/${id}`, isTodoResponse, { method: "PATCH", token, body: { completed, reason } }),
  deleteTodo: (token: string, id: number, reason: string) =>
    request(`/todos/${id}`, isTodoResponse, { method: "DELETE", token, body: { reason } }),
  download,
};
