import type { TaskDetail as Detail, TaskDocument, TaskStatus } from "../types";
import { dateTime, duration, fileSize } from "../format";
import Spinner from "./Spinner";

export function Status({ status }: {status: TaskStatus}) {
  return <span className={`task-status status-${status}`}>{status[0].toUpperCase() + status.slice(1)}</span>;
}
const fieldLabels: Record<string, string> = {description: "Description", additional_info: "Additional information", attachments_added: "Attachments added", status: "Status", migration: "Migration"};
function readable(value: unknown): string {
  if (typeof value === "string") return value || "(empty)";
  if (Array.isArray(value)) return value.map(readable).join(", ") || "None";
  if (typeof value === "object" && value !== null && "before" in value && "after" in value) {
    return `${readable(value.before)} → ${readable(value.after)}`;
  }
  return String(value ?? "—");
}
export default function TaskDetail({ detail, loading, error, onDownload, downloading, retry }: {
  detail: Detail | null; loading: boolean; error: string | null; onDownload: (doc: TaskDocument) => void; downloading: number | null; retry: () => void;
}) {
  if (loading) return <div className="modal-body loading-panel"><Spinner label="Loading task" /> Loading task details…</div>;
  if (!detail) return <div className="modal-body"><p role="alert" className="alert alert-error">{error ?? "Task unavailable."}</p>
    <button className="btn btn-primary" onClick={retry}>Retry</button></div>;
  const task = detail.todo;
  return <div className="modal-body detail-body">
    {error && <p role="alert" className="alert alert-error">{error}</p>}
    <div className="detail-heading"><Status status={task.status}/><span className="muted">Lifecycle duration: <strong>{duration(task.lifecycle_seconds)}</strong></span></div>
    <section><h3>Additional information</h3><p className="preserve-text">{task.additional_info || "No additional information provided."}</p></section>
    <dl className="detail-facts">
      <div><dt>Created</dt><dd>{dateTime(task.created_at)}</dd></div>
      <div><dt>Last updated</dt><dd>{dateTime(task.updated_at)}</dd></div>
      <div><dt>Completed</dt><dd>{dateTime(task.completed_at)}</dd></div>
      <div><dt>Deleted / archived</dt><dd>{dateTime(task.deleted_at)}</dd></div>
      {task.edit_reason && <div><dt>Latest edit reason</dt><dd>{task.edit_reason}</dd></div>}
      {task.completion_reason && <div><dt>Completion reason</dt><dd>{task.completion_reason}</dd></div>}
      {task.deletion_reason && <div><dt>Deletion reason</dt><dd>{task.deletion_reason}</dd></div>}
    </dl>
    <section className="detail-section"><h3>Document index <span className="count-badge">{detail.documents.length}</span></h3>
      {detail.documents.length === 0 ? <p className="muted">No documents attached.</p> :
        <div className="table-scroll"><table className="data-table document-table"><thead><tr><th>Index</th><th>Document</th><th>Size</th><th>Added</th><th>Action</th></tr></thead>
        <tbody>{detail.documents.map((doc, index) => <tr key={doc.id}>
          <td>{String(index + 1).padStart(2, "0")}</td><td className="break-word">{doc.filename}</td><td>{fileSize(doc.size_bytes)}</td><td>{dateTime(doc.uploaded_at)}</td>
          <td><button type="button" className="btn btn-outline btn-small" disabled={downloading !== null} onClick={() => onDownload(doc)}>
            {downloading === doc.id ? "Downloading…" : "Download"}</button></td></tr>)}</tbody></table></div>}
    </section>
    <section className="detail-section"><h3>Audit trail <span className="count-badge">{detail.audit.length}</span></h3>
      <ol className="timeline">{detail.audit.map(event => <li key={event.id} className="audit-event">
        <div className="event-top"><strong>{event.action[0].toUpperCase() + event.action.slice(1)}</strong>
          <span className="muted">{dateTime(event.occurred_at)} · {event.actor_username}</span></div>
        {event.reason && <p className="audit-reason"><strong>Reason:</strong> {event.reason}</p>}
        {Object.entries(event.details).map(([key, value]) => <p className="audit-change" key={key}>
          <strong>{fieldLabels[key] ?? key.replace(/_/g, " ")}:</strong> {readable(value)}</p>)}
      </li>)}</ol>
    </section>
  </div>;
}
