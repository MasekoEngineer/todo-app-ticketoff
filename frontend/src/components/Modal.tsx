import { useEffect, useRef, type ReactNode } from "react";

export default function Modal({ title, subtitle, children, busy, onClose, wide = false }: {
  title: string; subtitle?: string; children: ReactNode; busy?: boolean; onClose: () => void; wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => { if (dialog?.open) dialog.close(); };
  }, []);
  return <dialog ref={ref} className={wide ? "modal modal-wide" : "modal"} aria-labelledby="modal-title"
    onCancel={(event) => {event.preventDefault(); if (!busy) onClose();}}>
    <header className="modal-header">
      <div><h2 id="modal-title">{title}</h2>{subtitle && <p className="muted">{subtitle}</p>}</div>
      <button type="button" className="close-button" aria-label="Close dialog" onClick={onClose} disabled={busy}>×</button>
    </header>
    {children}
  </dialog>;
}
