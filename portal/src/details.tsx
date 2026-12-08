import { useEffect, useState, type FormEvent } from 'react'
import { api, label, post, productDate, productPhotos, type Employee, type Product } from './api'
import { PhotoThumbnails } from './gallery'
import { Modal } from './modal'
import type { WorkKind } from './work'

type Comment = { id: string; body: string; author: string; name: string; created: string; updated: string | null }

export function Details({ product, employee, onClose, onPhotos, onWork }: {
  product: Product
  employee: Employee
  onClose: () => void
  onPhotos: () => void
  onWork: (kind: WorkKind) => void
}) {
  const [comments, setComments] = useState<Comment[]>([])
  const [body, setBody] = useState('')
  const [editing, setEditing] = useState<string>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const path = `/products/${product.id}/comments`
  const photos = productPhotos(product)

  useEffect(() => {
    api<Comment[]>(path).then(setComments).catch(failure => setError(failure.message))
  }, [path])

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      if (editing) await api(`${path}/${editing}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ body })
      })
      else await post(path, { body })
      setComments(await api<Comment[]>(path))
      setBody('')
      setEditing(undefined)
    } catch (failure) {
      setError((failure as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return <Modal title={product.name} onClose={onClose}>
    <dl className="product-details">
      {[
        ['UUID', product.id], ['SKU', product.sku], ['Category', product.category], ['Color', product.color], ['Size', product.size],
        ['Stock', product.stock], ['Priority', label(product.priority)], ['Delivery', label(product.status)],
        ['Created (UTC−5)', productDate(product.created)], ['Version', product.version], ['Observations', product.observations || '—'],
        ...Object.entries(product.attributes).map(([key, value]) => [label(key), typeof value === 'string' ? value : JSON.stringify(value)])
      ].map(([title, value]) => <div key={title}><dt>{title}</dt><dd>{value}</dd></div>)}
    </dl>
    {Object.keys(photos).length > 0 && <div className="row-actions detail-actions">
      <PhotoThumbnails photos={photos} /><button className="button" onClick={onPhotos}>Open photos</button>
    </div>}
    <div className="row-actions detail-actions">
      <button className="button" onClick={() => onWork('task')}>Assign task</button>
      <button className="button" disabled={!product.stock} onClick={() => onWork('sale')}>Record sale</button>
      <button className="button" disabled={!product.stock} onClick={() => onWork('stock-out')}>Request stock out</button>
      {employee.role === 'manager' && <button className="button" onClick={() => onWork('remove')}>Request archive</button>}
    </div>
    <h3>Comments</h3>
    <form className="account-form" onSubmit={save}>
      <label>{editing ? 'Edit comment' : 'New comment'}<textarea required maxLength={1500} value={body}
        onChange={event => setBody(event.target.value)} /></label>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="row-actions">
        <button className="button primary" disabled={busy}>{editing ? 'Save comment' : 'Add comment'}</button>
        {editing && <button type="button" className="button" onClick={() => { setBody(''); setEditing(undefined) }}>Cancel edit</button>}
      </div>
    </form>
    <ul className="work-list comments">{comments.map(comment => <li key={comment.id}>
      <div className="work-item-head"><strong>{comment.name}</strong><time dateTime={comment.created}>{productDate(comment.created)}</time></div>
      <p>{comment.body}</p>
      {comment.updated && <small>Edited {productDate(comment.updated)}</small>}
      {comment.author === employee.id && <button className="button" onClick={() => { setEditing(comment.id); setBody(comment.body) }}>Edit comment</button>}
    </li>)}</ul>
  </Modal>
}
