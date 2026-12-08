import { useEffect, useState, type FormEvent } from 'react'
import { Boxes, LockKeyhole } from 'lucide-react'
import { App } from './app'
import { getSession, post, signIn, type Session } from './api'

export function Workspace() {
  const [session, setSession] = useState<Session>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function load() {
    try {
      setSession(await getSession())
    } catch (failure) {
      setError((failure as Error).message)
    }
  }

  useEffect(() => {
    void load()
    const expired = () => { setSession(undefined); void load() }
    window.addEventListener('session-expired', expired)
    return () => window.removeEventListener('session-expired', expired)
  }, [])

  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const values = new FormData(event.currentTarget)
    setError('')
    setBusy(true)
    try {
      setSession(await signIn(String(values.get('username')), String(values.get('password')), String(values.get('website') ?? '')))
    } catch (failure) {
      setError((failure as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function signOut() {
    await post('/logout')
    setSession(undefined)
    await load()
  }

  return session?.employee
    ? <App employee={session.employee} onSignOut={signOut} onProfileSaved={load} />
    : <main className="login-screen">
      <section className="panel login-panel">
        <span className="brand-icon"><Boxes size={25} /></span>
        <h1>Sprint</h1>
        <p className="muted">Sign in with your employee account.</p>
        <form onSubmit={login}>
          <label>Username<input name="username" required autoComplete="username" /></label>
          <label>Password<input name="password" type="password" required autoComplete="current-password" /></label>
          <div className="login-trap" aria-hidden="true">
            <label>Website<input name="website" tabIndex={-1} autoComplete="off" /></label>
          </div>
          {error && <p role="alert" className="error">{error}</p>}
          {session ? <button className="button primary" disabled={busy}><LockKeyhole size={16} /> Sign in</button>
            : <button className="button" type="button" onClick={() => void load()}>Retry connection</button>}
        </form>
      </section>
    </main>
}
