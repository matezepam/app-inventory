import { useEffect, useId, useRef, type ReactNode } from 'react'
import { X } from 'lucide-react'

export function Modal({ title, onClose, children, className }: { title: string; onClose: () => void; children: ReactNode; className?: string }) {
  const id = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    dialog.current?.showModal()
  }, [])
  return <dialog ref={dialog} className={className} aria-labelledby={id} onCancel={event => { event.preventDefault(); onClose() }}>
    <header className="modal-head"><h2 id={id}>{title}</h2><button className="icon" onClick={onClose} aria-label="Close"><X size={20} aria-hidden="true" /></button></header>
    {children}
  </dialog>
}
