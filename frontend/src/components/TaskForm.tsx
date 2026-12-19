import { useState, type FormEvent } from "react";
import type { Todo } from "../types";
import Spinner from "./Spinner";
import { fileSize } from "../format";

const ALLOWED = [".pdf", ".doc", ".docx", ".xls", ".xlsx", ".ppt", ".pptx", ".txt", ".csv", ".png", ".jpg", ".jpeg"];
export default function TaskForm({ task, busy, error, onSubmit, onCancel }: {
  task?: Todo; busy: boolean; error: string | null; onSubmit: (body: FormData) => void; onCancel: () => void;
}) {
  const [description, setDescription] = useState(task?.description ?? "");
  const [info, setInfo] = useState(task?.additional_info ?? "");
  const [reason, setReason] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [validation, setValidation] = useState<string | null>(null);
  const remaining = 5 - (task?.attachment_count ?? 0);
  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || !description.trim() || (task && !reason.trim())) return;
    const body = new FormData();
    body.append("description", description.trim());
    body.append("additional_info", info.trim());
    if (task) body.append("reason", reason.trim());
    files.forEach(file => body.append("attachments", file));
    onSubmit(body);
  };
  return <form onSubmit={handleSubmit} className="modal-form">
    {(validation || error) && <p className="alert alert-error" role="alert">{validation || error}</p>}
    <label htmlFor="description">Task description <span className="required">*</span></label>
    <input id="description" value={description} onChange={e => setDescription(e.target.value)}
      placeholder="e.g. Test live stream connectivity" required maxLength={200} disabled={busy} autoFocus />
    <label htmlFor="additional-info">Additional information</label>
    <textarea id="additional-info" value={info} onChange={e => setInfo(e.target.value)} rows={4}
      maxLength={4000} disabled={busy} placeholder="Requirements, context, or supporting details..." />
    <div className="attach-area">
      <label htmlFor="attachments">Attachments <span className="muted">(optional)</span></label>
      <p className="muted file-help">Up to 5 documents per task, 5 MB each. PDF, Office, text, CSV and images.</p>
      {task && <p className="muted file-help">{task.attachment_count} existing {task.attachment_count === 1 ? "document" : "documents"} retained. {remaining} slots available.</p>}
      <input type="file" id="attachments" accept={ALLOWED.join(",")} multiple
        disabled={busy || files.length >= remaining} onChange={e => {
          const choices = Array.from(e.target.files ?? []);
          e.target.value = "";
          if (files.length + choices.length > remaining) {
            setValidation("Maximum 5 documents per task."); return;
          }
          const invalid = choices.find(f => f.size === 0 || f.size > 5 * 1024 * 1024 ||
             !ALLOWED.some(ext => f.name.toLowerCase().endsWith(ext)));
          if (invalid) { setValidation(`${invalid.name}: unsupported type, empty file or larger than 5 MB.`); return; }
          setValidation(null); setFiles(current => [...current, ...choices]);
        }} />
      {files.length > 0 && <ul className="pending-docs">{files.map((file, index) => <li key={`${file.name}-${index}`}>
        <span>{file.name} <small>({fileSize(file.size)})</small></span>
        <button type="button" className="btn btn-outline btn-small" aria-label={`Remove ${file.name}`} disabled={busy}
          onClick={() => {setFiles(current => current.filter((_, i) => i !== index)); setValidation(null);}}>Remove</button>
      </li>)}</ul>}
    </div>
    {task && <><label htmlFor="edit-reason">Reason for editing <span className="required">*</span></label>
      <textarea id="edit-reason" rows={3} maxLength={1000} required value={reason} onChange={e => setReason(e.target.value)}
        disabled={busy} placeholder="Explain why this task is being changed..." /></>}
    <div className="modal-footer">
      <button className="btn btn-outline" type="button" disabled={busy} onClick={onCancel}>Cancel</button>
      <button className="btn btn-primary" type="submit" disabled={busy || !description.trim() || Boolean(task && !reason.trim())}>
        {busy ? <><Spinner label="Saving" /> Saving...</> : task ? "Save changes" : "Save task"}
      </button>
    </div>
  </form>;
}
