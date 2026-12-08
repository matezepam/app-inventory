import { useEffect, useRef, useState, type FormEvent } from 'react'
import { api, post, type Employee } from './api'
import { Modal } from './modal'
import { ProfileControls } from './profile'

export function TeamSettings({ employee, onSignOut, onProfileSaved }: { employee: Employee; onSignOut: () => Promise<void>; onProfileSaved: () => Promise<void> }) {
  const [employees, setEmployees] = useState<Employee[]>([])
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState('')
  const [more, setMore] = useState(false)
  const employeeRequest = useRef<AbortController>(undefined)
  const [loadingEmployees, setLoadingEmployees] = useState(false)
  const [adding, setAdding] = useState(false)
  const [password, setPassword] = useState(false)
  const [target, setTarget] = useState<Employee>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [dialogError, setDialogError] = useState('')
  const isAdmin = employee.role === 'admin'

  async function loadEmployees(query: string, after?: string) {
    const params = new URLSearchParams({ q: query, limit: '50' })
    if (after) params.set('after', after)
    employeeRequest.current?.abort()
    const request = new AbortController()
    employeeRequest.current = request
    setLoadingEmployees(true)
    try {
      const result = await api<Employee[]>(`/employees?${params}`, { signal: request.signal })
      if (request.signal.aborted) return
      setEmployees(current => after ? [...current, ...result] : result)
      setMore(result.length === 50)
    } catch (failure) {
      if (!request.signal.aborted) throw failure
    } finally {
      if (!request.signal.aborted) setLoadingEmployees(false)
    }
  }

  const refresh = () => loadEmployees(filter)
  useEffect(() => {
    if (isAdmin) void loadEmployees(filter).catch(failure => setError(failure.message))
    return () => employeeRequest.current?.abort()
  }, [isAdmin, filter])

  function open(callback: () => void) {
    setDialogError('')
    callback()
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const data = Object.fromEntries(new FormData(event.currentTarget))
    setBusy(true)
    setDialogError('')
    try {
      if (adding) {
        await post('/employees', data)
        setAdding(false)
        await refresh()
      } else if (target) {
        await api(`/employees/${target.id}`, {
          method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ active: !target.active })
        })
        setTarget(undefined)
        await refresh()
      } else {
        await post('/password', data)
        window.location.reload()
      }
    } catch (failure) {
      setDialogError((failure as Error).message)
    } finally {
      setBusy(false)
    }
  }

  function close() {
    if (busy) return
    setAdding(false)
    setPassword(false)
    setTarget(undefined)
  }

  return <>
    <section className="panel settings">
      <h2>Your account</h2>
      <p>{employee.name} <span className="muted">· {employee.username}</span></p>
      <div className="row-actions">
        <ProfileControls onSaved={onProfileSaved} />
        <button className="button" onClick={() => open(() => setPassword(true))}>Change password</button>
        <button className="button" onClick={() => { void onSignOut().catch(failure => setError(failure.message)) }}>Sign out</button>
      </div>
      {!isAdmin && error && <p role="alert" className="error">{error}</p>}
    </section>
    {isAdmin && <section className="panel">
      <div className="panel-head"><h2>Employees</h2><button className="button primary" onClick={() => open(() => setAdding(true))}>Add employee</button></div>
      {error && <p role="alert" className="error">{error}</p>}
      <form className="employee-search" onSubmit={event => { event.preventDefault(); setFilter(search.trim()) }}>
        <input aria-label="Find employee" value={search} maxLength={100} onChange={event => setSearch(event.target.value)} />
        <button className="button">Search</button>
      </form>
      <div className="table-scroll"><table>
        <thead><tr><th>Name</th><th>Role</th><th>Status</th><th>Action</th></tr></thead>
        <tbody>{employees.map(person => <tr key={person.id}>
          <td><strong>{person.name}</strong><small>{person.username}</small></td>
          <td>{person.role === 'admin' ? 'Administrator' : 'Manager'}</td>
          <td>{person.active ? 'Active' : 'Disabled'}</td>
          <td>{person.id !== employee.id && <button className="button" onClick={() => open(() => setTarget(person))}>{person.active ? 'Disable' : 'Enable'}</button>}</td>
        </tr>)}</tbody>
      </table></div>
      {more && <button className="button employee-more" disabled={loadingEmployees} onClick={() => {
        void loadEmployees(filter, employees.at(-1)?.username).catch(failure => setError(failure.message))
      }}>Load more</button>}
    </section>}
    {(adding || password || target) && <Modal title={adding ? 'Add employee' : password ? 'Change password' : target?.active ? 'Disable employee' : 'Enable employee'} onClose={close}>
      <form className="account-form" onSubmit={save}>
        {adding && <>
          <label>Full name<input name="name" required maxLength={100} /></label>
          <label>Username<input name="username" required pattern="[a-z0-9][a-z0-9\\-]{2,39}" autoComplete="off" /></label>
          <label>Role<select name="role"><option value="manager">Manager</option><option value="admin">Administrator</option></select></label>
          <label>Initial password<input name="password" type="password" required minLength={12} autoComplete="new-password" /></label>
        </>}
        {password && <>
          <label>Current password<input name="currentPassword" type="password" required autoComplete="current-password" /></label>
          <label>New password<input name="newPassword" type="password" required minLength={12} autoComplete="new-password" /></label>
        </>}
        {target && <p>{target.active ? 'Disable' : 'Enable'} access for {target.name}?</p>}
        {dialogError && <p role="alert" className="error">{dialogError}</p>}
        <footer className="modal-actions"><button type="button" className="button" disabled={busy} onClick={close}>Cancel</button>
          <button className="button primary" disabled={busy}>{busy ? 'Saving…' : 'Confirm'}</button></footer>
      </form>
    </Modal>}
  </>
}
