import { useState, type FormEvent } from 'react'
import { CircleUserRound } from 'lucide-react'
import { api, endpoint } from './api'
import { Modal } from './modal'

type Profile = {
  id: string
  username: string
  name: string
  phone: string | null
  address: string | null
  hasAvatar: boolean
  version: number
}

export function ProfileControls({ onSaved }: { onSaved: () => Promise<void> }) {
  const [profile, setProfile] = useState<Profile>()
  const [editing, setEditing] = useState(false)
  const [username, setUsername] = useState('')
  const [removeAvatar, setRemoveAvatar] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  async function open() {
    setError('')
    setNotice('')
    try {
      const current = await api<Profile>('/profile')
      setUsername(current.username)
      setRemoveAvatar(false)
      setProfile(current)
      setEditing(true)
    } catch (failure) {
      setError((failure as Error).message)
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!profile || busy) return
    setBusy(true)
    setError('')
    try {
      const fields = new FormData(event.currentTarget)
      const avatar = fields.get('avatar')
      const input = {
        version: profile.version, username, name: fields.get('name'), phone: fields.get('phone'),
        address: fields.get('address'), currentPassword: fields.get('currentPassword'), removeAvatar
      }
      let options: RequestInit = {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input)
      }
      if (avatar instanceof File && avatar.size) {
        const parts = new FormData()
        parts.set('input', new Blob([JSON.stringify(input)], { type: 'application/json' }))
        parts.set('avatar', avatar)
        options = { method: 'PATCH', body: parts }
      }
      const result = await api<{ profile: Profile; signInRequired: boolean }>('/profile', options)
      setProfile(result.profile)
      setEditing(false)
      await onSaved()
      if (!result.signInRequired) setNotice('Profile saved.')
    } catch (failure) {
      setError((failure as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return <div className="profile-control">
    <button className="button" onClick={() => void open()}>Edit profile</button>
    {!editing && notice && <p className="notice" role="status">{notice}</p>}
    {!editing && error && <p className="error" role="alert">{error}</p>}
    {editing && profile && <Modal title="Edit profile" onClose={() => { if (!busy) setEditing(false) }}>
      <form className="account-form" onSubmit={save}>
        <div className="row-actions">
          {profile.hasAvatar && !removeAvatar
            ? <img className="account-avatar" src={endpoint(`/profile/avatar?v=${profile.version}`)} alt="Your profile photo" />
            : <CircleUserRound size={40} aria-hidden="true" />}
          <label>Profile photo<input name="avatar" type="file" accept="image/png,image/jpeg" disabled={removeAvatar} /></label>
        </div>
        {profile.hasAvatar && <label className="profile-checkbox"><input type="checkbox" checked={removeAvatar}
          onChange={event => setRemoveAvatar(event.target.checked)} /> Remove profile photo</label>}
        <div className="form-grid">
          <label>Full name<input name="name" required maxLength={100} defaultValue={profile.name} autoComplete="name" /></label>
          <label>Username<input name="username" required maxLength={40} value={username}
            onChange={event => setUsername(event.target.value)} autoComplete="username" /></label>
        </div>
        <label>Phone<input name="phone" type="tel" maxLength={25} defaultValue={profile.phone ?? ''} autoComplete="tel" /></label>
        <label>Address<textarea name="address" maxLength={250} defaultValue={profile.address ?? ''} autoComplete="street-address" /></label>
        {username.trim().toLowerCase() !== profile.username &&
          <label>Current password<input name="currentPassword" type="password" required autoComplete="current-password" /></label>}
        {error && <p className="error" role="alert">{error}</p>}
        <footer className="modal-actions"><button className="button" type="button" disabled={busy} onClick={() => setEditing(false)}>Cancel</button>
          <button className="button primary" disabled={busy}>Save profile</button></footer>
      </form>
    </Modal>}
  </div>
}
