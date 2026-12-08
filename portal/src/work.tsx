import { useEffect, useState, type FormEvent } from 'react'
import { api, label, post, productDate, type Employee, type Product } from './api'
import { Modal } from './modal'

type Person = Pick<Employee, 'id' | 'username' | 'name'>
export type WorkKind = 'task' | 'remove' | 'stock-out' | 'sale'

const titles: Record<WorkKind, string> = { task: 'Assign task', remove: 'Request archive', 'stock-out': 'Request stock out', sale: 'Record sale' }

export type WorkItem = {
  id: string
  kind: WorkKind
  title: string
  status: 'open' | 'done' | 'rejected'
  assignee: string | null
  requester: string
  requestedby: string
  assignedto: string | null
  productname: string | null
  quantity: number | null
  seen: boolean
  requesterseen: boolean
  created: string
}

export function unread(item: WorkItem, employee: Employee) {
  return item.assignee === employee.id && !item.seen ||
    item.requester === employee.id && item.assignee !== employee.id && item.status !== 'open' && !item.requesterseen
}

export function WorkForm({ kind, product, onClose, onSaved }: {
  kind: WorkKind
  product?: Product
  onClose: () => void
  onSaved: () => void
}) {
  const [employeeQuery, setEmployeeQuery] = useState('')
  const [people, setPeople] = useState<Person[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (kind !== 'task') return
    let active = true
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams({ q: employeeQuery, limit: '50' })
      api<Person[]>(`/team?${params}`).then(result => { if (active) setPeople(result) })
        .catch(failure => { if (active) setError(failure.message) })
    }, 180)
    return () => { active = false; window.clearTimeout(timer) }
  }, [kind, employeeQuery])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const values = new FormData(event.currentTarget)
    setBusy(true)
    setError('')
    try {
      await post('/work', {
        kind, title: values.get('title'), assignee: values.get('assignee') || null,
        quantity: kind === 'stock-out' || kind === 'sale' ? Number(values.get('quantity')) : null, product: product?.id
      })
      onSaved()
      onClose()
    } catch (failure) {
      setError((failure as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const title = titles[kind]
  return <Modal title={title} onClose={() => { if (!busy) onClose() }}>
    <form className="account-form" onSubmit={submit}>
      {product && <strong>{product.name} · {product.sku}</strong>}
      <label>{kind === 'task' ? 'Task' : kind === 'sale' ? 'Sale reference' : 'Reason'}<textarea name="title" required maxLength={240} /></label>
      {kind === 'task' && <label>Find employee<input value={employeeQuery} maxLength={100}
        onChange={event => setEmployeeQuery(event.target.value)} /></label>}
      {kind === 'task' && <label>Assign to<select name="assignee" required defaultValue="">
        <option value="">Choose employee</option>
        {people.map(person => <option key={person.id} value={person.id}>{person.name} · {person.username}</option>)}
      </select></label>}
      {(kind === 'stock-out' || kind === 'sale') && <label>{kind === 'sale' ? 'Units sold' : 'Units to remove'}<input name="quantity" type="number" required min={1} max={product?.stock} /></label>}
      {error && <p className="error" role="alert">{error}</p>}
      <footer className="modal-actions"><button type="button" className="button" onClick={onClose} disabled={busy}>Cancel</button>
        <button className="button primary" disabled={busy}>{kind === 'task' ? 'Assign task' : 'Send request'}</button></footer>
    </form>
  </Modal>
}

export function WorkBoard({ items, employee, refresh }: {
  items: WorkItem[]
  employee: Employee
  refresh: () => void
}) {
  const [decision, setDecision] = useState<{ item: WorkItem; action: string }>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [mode, setMode] = useState<'all' | 'notifications'>('all')
  const visible = items.filter(item => mode === 'all' || unread(item, employee) ||
    employee.role === 'admin' && item.kind !== 'task' && item.status === 'open')

  async function update(item: WorkItem, action: string) {
    setBusy(true)
    setError('')
    try {
      await api(`/work/${item.id}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action })
      })
      setDecision(undefined)
      refresh()
    } catch (failure) {
      setError((failure as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return <section className="panel settings work-board">
    <div className="row-actions" aria-label="Work views">
      <button className="button" aria-pressed={mode === 'all'} onClick={() => setMode('all')}>Work</button>
      <button className="button" aria-pressed={mode === 'notifications'} onClick={() => setMode('notifications')}>Notifications</button>
    </div>
    {error && !decision && <p className="error" role="alert">{error}</p>}
    {visible.length === 0 && <p>{mode === 'all' ? 'No work yet.' : 'You are all caught up.'}</p>}
    <ul className="work-list">
      {visible.map(item => <li key={item.id}>
        <div className="work-item-head"><strong>{item.title}</strong><span className="badge">
          {item.status === 'done' ? item.kind === 'task' ? 'Completed' : 'Approved' : label(item.status)}
        </span></div>
        <p>{item.kind === 'remove' ? 'Archive request' : item.kind === 'stock-out' ? `Stock out · ${item.quantity} units` : item.kind === 'sale' ? `Sale · ${item.quantity} units` : 'Task'}
          {item.productname && ` · ${item.productname}`} · {item.requestedby}
          {item.assignedto && ` → ${item.assignedto}`}</p>
        <time dateTime={item.created}>{productDate(item.created)} (UTC−5)</time>
        <div className="row-actions">
          {unread(item, employee) && <button className="button" disabled={busy} onClick={() => void update(item, 'read')}>Mark read</button>}
          {item.status === 'open' && item.kind === 'task' && item.assignee === employee.id &&
            <button className="button" disabled={busy} onClick={() => void update(item, 'complete')}>Complete</button>}
          {item.status === 'open' && item.kind !== 'task' && employee.role === 'admin' &&
            ['approve', 'reject'].map(action => <button key={action} className="button" disabled={busy}
              onClick={() => { setError(''); setDecision({ item, action }) }}>{label(action)}</button>)}
        </div>
      </li>)}
    </ul>
    {decision && <Modal title={`${label(decision.action)} request`} onClose={() => { if (!busy) setDecision(undefined) }}>
      <p>{decision.item.title}</p>
      {decision.item.productname && <p>{decision.item.productname}
        {decision.item.quantity !== null && ` · ${decision.item.quantity} units`}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <footer className="modal-actions"><button className="button" disabled={busy} onClick={() => setDecision(undefined)}>Cancel</button>
        <button className="button primary" disabled={busy} onClick={() => void update(decision.item, decision.action)}>Confirm</button></footer>
    </Modal>}
  </section>
}
