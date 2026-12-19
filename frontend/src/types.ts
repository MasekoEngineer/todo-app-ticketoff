export interface User { id: number; username: string }
export interface Credentials { username: string; password: string }
export interface LoginResponse { token: string; token_type: string }
export interface MessageResponse { message: string }
export interface ProtectedResponse { message: string; user: User }
export type TaskStatus = "pending" | "completed" | "deleted";

export interface Todo {
  id: number;
  task_code: string;
  description: string;
  additional_info: string;
  completed: boolean;
  status: TaskStatus;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
  deleted_at: string | null;
  completion_reason: string | null;
  edit_reason: string | null;
  deletion_reason: string | null;
  lifecycle_seconds: number | null;
  attachment_count: number;
}
export interface TodoListResponse { todos: Todo[] }
export interface TodoResponse { todo: Todo }
export interface TaskDocument {
  id: number;
  filename: string;
  size_bytes: number;
  uploaded_at: string;
}
export type AuditAction = "created" | "edited" | "completed" | "reopened" | "deleted" | "imported";
export interface AuditEvent {
  id: number;
  actor_id: number;
  actor_username: string;
  action: AuditAction;
  reason: string | null;
  occurred_at: string;
  details: Record<string, unknown>;
}
export interface TaskDetail {
  todo: Todo;
  documents: TaskDocument[];
  audit: AuditEvent[];
}
