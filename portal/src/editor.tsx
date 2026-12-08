import { useState, type FormEvent } from 'react'
import { ArrowRight } from 'lucide-react'
import { api, categories, colors, label, priorities, productPhotos, statuses, type Draft, type PhotoSlot, type Product, type Review } from './api'
import { PhotoInputs, PhotoThumbnails } from './gallery'
import { Modal } from './modal'

const blank: Draft = {
  name: '', sku: '', category: '', color: '', size: '', stock: 0,
  priority: 'medium', status: 'pending', images: {}, observations: '', attributes: {}
}

export function Editor({ product, busy, onClose, onReview }: {
  product: Product | null
  busy: boolean
  onClose: () => void
  onReview: (data: Draft) => Promise<void>
}) {
  const [draft, setDraft] = useState<Draft>(() => product ? { ...product, images: productPhotos(product) } : blank)
  const [files, setFiles] = useState<Partial<Record<PhotoSlot, File>>>({})
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState('')
  const locked = busy || uploading
  const change = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft(current => ({ ...current, [key]: value }))

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (locked) return
    setError('')
    setUploading(true)
    try {
      const images = { ...draft.images }
      for (const [key, file] of Object.entries(files)) {
        if (!file) continue
        const slot = key as PhotoSlot
        const form = new FormData()
        form.set('file', file)
        images[slot] = (await api<{ id: string }>('/images', { method: 'POST', body: form })).id
        change('images', { ...images })
        setFiles(current => ({ ...current, [slot]: undefined }))
      }
      await onReview({ ...draft, images })
    } catch (failure) {
      setError((failure as Error).message)
    } finally {
      setUploading(false)
    }
  }

  return <Modal title={product ? 'Edit product' : 'Add product'} onClose={() => { if (!locked) onClose() }}>
    <form onSubmit={submit}>
      <div className="form-grid">
        <label>Product name<input required maxLength={120} value={draft.name} onChange={event => change('name', event.target.value)} /></label>
        <label>SKU<input required maxLength={50} value={draft.sku} onChange={event => change('sku', event.target.value)} /></label>
        <label>Category<input required maxLength={80} list="categories" value={draft.category} onChange={event => change('category', event.target.value)} /><datalist id="categories">{categories.map(item => <option key={item} value={item} />)}</datalist></label>
        <label>Color<input required maxLength={80} list="colors" value={draft.color} onChange={event => change('color', event.target.value)} /><datalist id="colors">{colors.map(item => <option key={item} value={item} />)}</datalist></label>
        <label>Size<input required maxLength={30} value={draft.size} onChange={event => change('size', event.target.value)} /></label>
        <label>In stock<input required type="number" min={0} max={1000000} value={Number.isNaN(draft.stock) ? '' : draft.stock} onChange={event => change('stock', event.target.valueAsNumber)} /></label>
        <label>Priority<select value={draft.priority} onChange={event => change('priority', event.target.value as Draft['priority'])}>{priorities.map(item => <option key={item} value={item}>{label(item)}</option>)}</select></label>
        <label>Delivery status<select value={draft.status} onChange={event => change('status', event.target.value as Draft['status'])}>{statuses.map(item => <option key={item} value={item}>{label(item)}</option>)}</select></label>
      </div>
      <label className="observation-field">Observations<textarea value={draft.observations ?? ''} maxLength={1000}
        onChange={event => change('observations', event.target.value)} /></label>
      <PhotoInputs photos={draft.images} files={files} disabled={locked}
        onSelect={(slot, file) => setFiles(current => ({ ...current, [slot]: file }))}
        onRemove={slot => {
          const images = { ...draft.images }
          delete images[slot]
          change('images', images)
          setFiles(current => ({ ...current, [slot]: undefined }))
        }} />
      {error && <p role="alert" className="error">{error}</p>}
      <footer className="modal-actions"><button type="button" className="button" disabled={locked} onClick={onClose}>Cancel</button><button className="button primary" disabled={locked}>Review change <ArrowRight size={16} /></button></footer>
    </form>
  </Modal>
}

export function Confirmation({ review, busy, error, onClose, onConfirm }: {
  review: Review
  busy: boolean
  error: string
  onClose: () => void
  onConfirm: () => void
}) {
  const fields = ['name', 'sku', 'category', 'color', 'size', 'stock', 'priority', 'status', 'observations', 'images', 'attributes'] as const
  const value = (draft: Draft | null, field: typeof fields[number]) => {
    if (field === 'images') return <PhotoThumbnails photos={productPhotos(draft)} />
    const entry = draft?.[field]
    if (entry == null) return '—'
    return typeof entry === 'object' ? JSON.stringify(entry) : String(entry)
  }
  return <Modal title="Confirm change" onClose={() => { if (!busy) onClose() }}>
    <p className="muted">{label(review.action)} · {review.after?.name ?? review.before?.name}</p>
    <div className="table-scroll review-table"><table><thead><tr><th>Field</th><th>Before</th><th>After</th></tr></thead>
      <tbody>{fields.map(field => <tr key={field}><th>{label(field)}</th><td>{value(review.before, field)}</td><td>{value(review.after, field)}</td></tr>)}</tbody>
    </table></div>
    {error && <p role="alert" className="error">{error}</p>}
    <footer className="modal-actions"><button className="button" disabled={busy} onClick={onClose}>Back</button><button disabled={busy} className="button primary" onClick={onConfirm}>{busy ? 'Saving…' : 'Confirm change'}</button></footer>
  </Modal>
}
