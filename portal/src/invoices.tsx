import { useEffect, useState, type FormEvent } from 'react'
import { api, endpoint, post, productDate, type Page, type Product } from './api'
import { Modal } from './modal'

type Line = { product: string; sku: string; name: string; quantity: number; price: string; tax: string }
type Draft = {
  id: string
  version: number
  buyer: string
  identification: string
  payment: string
  lines: Line[]
  total: string
  updated: string
}

export function Invoices() {
  const [drafts, setDrafts] = useState<Draft[]>([])
  const [editing, setEditing] = useState<Draft | null>()
  const [error, setError] = useState('')
  useEffect(() => {
    api<Draft[]>('/invoices').then(setDrafts).catch(failure => setError(failure.message))
  }, [])

  return <section className="panel settings work-board">
    <div className="work-item-head"><h2>Invoice drafts</h2><button className="button primary" onClick={() => setEditing(null)}>New draft</button></div>
    {error && <p className="error" role="alert">{error}</p>}
    {!drafts.length && !error && <p>No drafts yet.</p>}
    <ul className="work-list">{drafts.map(draft => <li key={draft.id}>
      <div className="work-item-head"><strong>{draft.buyer}</strong><span className="badge">Draft</span></div>
      <p>USD {draft.total} · {draft.lines.length} {draft.lines.length === 1 ? 'line' : 'lines'}</p>
      <time dateTime={draft.updated}>{productDate(draft.updated)} · UTC−5</time>
      <div className="row-actions">
        <button className="button" onClick={() => setEditing(draft)}>Edit draft</button>
        <a className="button" href={endpoint(`/invoices/${draft.id}/pdf`)}>Draft PDF</a>
      </div>
    </li>)}</ul>
    {editing !== undefined && <InvoiceEditor draft={editing} onClose={() => setEditing(undefined)} onSaved={draft => {
      setDrafts(current => [draft, ...current.filter(item => item.id !== draft.id)])
      setEditing(undefined)
    }} />}
  </section>
}

function InvoiceEditor({ draft, onClose, onSaved }: { draft: Draft | null; onClose: () => void; onSaved: (draft: Draft) => void }) {
  const [lines, setLines] = useState<Line[]>(draft?.lines ?? [])
  const [query, setQuery] = useState('')
  const [matches, setMatches] = useState<Product[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let active = true
    const timer = window.setTimeout(() => {
      const filters = new URLSearchParams({ q: query, limit: '10' })
      api<Page<Product>>(`/products?${filters}`).then(result => {
        if (active) setMatches(result.items)
      }).catch(failure => { if (active) setError(failure.message) })
    }, 200)
    return () => { active = false; window.clearTimeout(timer) }
  }, [query])

  function change(product: string, values: Partial<Line>) {
    setLines(current => current.map(line => line.product === product ? { ...line, ...values } : line))
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const payload = {
      buyer: form.get('buyer'), identification: form.get('identification'), payment: form.get('payment'),
      version: draft?.version, lines: lines.map(({ product, quantity, price, tax }) => ({ product, quantity, price, tax }))
    }
    setBusy(true)
    setError('')
    try {
      const saved = draft ? await api<Draft>(`/invoices/${draft.id}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
      }) : await post<Draft>('/invoices', payload)
      onSaved(saved)
    } catch (failure) {
      setError((failure as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return <Modal title={draft ? 'Edit invoice draft' : 'New invoice draft'} onClose={() => { if (!busy) onClose() }}>
    <form className="account-form" onSubmit={save}>
      <div className="form-grid">
        <label>Buyer name<input name="buyer" required maxLength={120} defaultValue={draft?.buyer} /></label>
        <label>Buyer identification<input name="identification" required maxLength={20} defaultValue={draft?.identification} /></label>
      </div>
      <label>Payment method<input name="payment" required maxLength={80} defaultValue={draft?.payment} /></label>
      <div className="form-grid">
        <label>Find a product<input value={query} onChange={event => setQuery(event.target.value)} /></label>
        <label>Add a product<select value="" onChange={event => {
          const product = matches.find(item => item.id === event.target.value)
          if (product) setLines(current => [...current, {
            product: product.id, sku: product.sku, name: product.name, quantity: 1, price: '', tax: ''
          }])
        }}>
          <option value="" disabled>Choose a variant</option>
          {matches.filter(product => !lines.some(line => line.product === product.id)).map(product =>
            <option key={product.id} value={product.id}>{product.name} · {product.sku}</option>)}
        </select></label>
      </div>
      <ul className="work-list">{lines.map(line => <li key={line.product}>
        <div className="work-item-head"><strong>{line.name} · {line.sku}</strong>
          <button type="button" className="button" onClick={() => setLines(current => current.filter(item => item.product !== line.product))}>Remove line</button></div>
        <div className="invoice-fields">
          <label>Quantity<input required min={1} max={10000} type="number" value={line.quantity}
            onChange={event => change(line.product, { quantity: Number(event.target.value) })} /></label>
          <label>Unit price (USD)<input required min={0} max={999999.99} step="0.01" type="number" value={line.price}
            onChange={event => change(line.product, { price: event.target.value })} /></label>
          <label>Tax (%)<input required min={0} max={100} step="0.01" type="number" value={line.tax}
            onChange={event => change(line.product, { tax: event.target.value })} /></label>
        </div>
      </li>)}</ul>
      {error && <p className="error" role="alert">{error}</p>}
      <footer className="modal-actions"><button className="button" type="button" disabled={busy} onClick={onClose}>Cancel</button>
        <button className="button primary" disabled={busy || !lines.length}>Save draft</button></footer>
    </form>
  </Modal>
}
