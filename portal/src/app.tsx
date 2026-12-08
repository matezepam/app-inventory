import { lazy, Suspense, useEffect, useState, type FormEvent } from 'react'
import {
  ArrowDown, ArrowLeft, ArrowRight, BarChart3, Bell, Boxes, CircleAlert, Clock3, Download, FileText, LayoutDashboard, Package,
  Pencil, Plus, RotateCcw, Search, Settings, Shirt, SlidersHorizontal, Sparkles, Trash2, Truck
} from 'lucide-react'
import { api, endpoint, label, post, priorities, productDate, slug, statuses, type Draft, type Employee, type Event, type Page, type Product, type Review, type ReviewRequest, type Summary } from './api'
import { Confirmation, Editor } from './editor'
import { TeamSettings } from './team'
import { Gallery, ProductCover } from './gallery'
import { Details } from './details'
import { Invoices } from './invoices'
import { Appearance } from './appearance'
import { WorkBoard, WorkForm, unread, type WorkItem, type WorkKind } from './work'

const Statistics = lazy(() => import('./statistics'))

const views = [
  { path: '/inventory', name: 'Inventory', icon: LayoutDashboard },
  { path: '/products', name: 'Products', icon: Shirt },
  { path: '/new-arrivals', name: 'New arrivals', icon: Sparkles },
  { path: '/statistics', name: 'Statistics', icon: BarChart3 },
  { path: '/activity', name: 'Activity', icon: Clock3 },
  { path: '/work', name: 'Work', icon: Bell },
  { path: '/billing', name: 'Billing', icon: FileText },
  { path: '/settings', name: 'Settings', icon: Settings }
]
const actions = { create: 'Created', edit: 'Updated', delete: 'Deleted', revert: 'Reverted' }
const zones = ['America/Guayaquil', 'Pacific/Galapagos', 'UTC']
export function App({ employee, onSignOut, onProfileSaved }: { employee: Employee; onSignOut: () => Promise<void>; onProfileSaved: () => Promise<void> }) {
  const view = views.find(item => item.path === location.pathname) ?? views[0]
  const isActivity = view.path === '/activity'
  const isSettings = view.path === '/settings'
  const isWork = view.path === '/work'
  const isBilling = view.path === '/billing'
  const isStatistics = view.path === '/statistics'
  const showCatalog = !isActivity && !isSettings && !isWork && !isBilling && !isStatistics
  const isInventory = view.path === '/inventory'
  const [query, setQuery] = useState(location.search)
  const [pageSize, setPageSize] = useState(() => Number(localStorage.getItem('page-size')) || 8)
  const [zone, setZone] = useState(() => {
    const saved = localStorage.getItem('timezone')
    return zones.find(item => item === saved) ?? zones[0]
  })
  const [work, setWork] = useState<WorkItem[]>([])
  const [workError, setWorkError] = useState('')
  const [workRevision, setWorkRevision] = useState(0)
  const [workForm, setWorkForm] = useState<{ kind: WorkKind; product?: Product }>()
  const [detail, setDetail] = useState<Product>()
  const [products, setProducts] = useState<Page<Product>>()
  const [events, setEvents] = useState<Page<Event>>()
  const [summary, setSummary] = useState<Summary>()
  const [editing, setEditing] = useState<Product | null>()
  const [gallery, setGallery] = useState<Product>()
  const [showFilters, setShowFilters] = useState(Boolean(location.search))
  const [review, setReview] = useState<Review>()
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [saveError, setSaveError] = useState('')
  const [notice, setNotice] = useState('')
  const [revision, setRevision] = useState(0)
  const params = new URLSearchParams(query)
  const exportParams = new URLSearchParams(query)
  exportParams.delete('page')
  if (view.path === '/new-arrivals') exportParams.set('new', 'true')
  const unreadCount = work.filter(item => unread(item, employee) ||
    employee.role === 'admin' && item.status === 'open' && item.kind !== 'task').length
  const page = Math.max(1, Number(params.get('page')) || 1)
  const listing = isActivity ? events : products
  const pageCount = Math.max(1, Math.ceil((listing?.total ?? 0) / pageSize))

  useEffect(() => {
    const back = () => setQuery(location.search)
    window.addEventListener('popstate', back)
    return () => window.removeEventListener('popstate', back)
  }, [])

  useEffect(() => {
    if (isSettings || isWork || isBilling || isStatistics) return
    let active = true
    const filters = new URLSearchParams(query)
    filters.set('limit', String(pageSize))
    if (view.path === '/new-arrivals') filters.set('new', 'true')
    setLoading(true)
    setError('')
    const request = isActivity
      ? api<Page<Event>>(`/audit?${filters}`).then(data => { if (active) setEvents(data) })
      : api<Page<Product>>(`/products?${filters}`).then(data => { if (active) setProducts(data) })
    const requests = [request]
    if (isInventory) requests.push(api<Summary>('/summary').then(data => { if (active) setSummary(data) }))
    Promise.all(requests).catch(failure => {
      if (active) setError(failure.message)
    }).finally(() => {
      if (active) setLoading(false)
    })
    return () => { active = false }
  }, [query, pageSize, revision, view.path, isActivity, isInventory, isSettings, isWork, isBilling, isStatistics])

  useEffect(() => {
    if (isSettings || isWork || isBilling || isStatistics) return
    const refresh = () => {
      if (!document.hidden && editing === undefined && !gallery && !detail && !workForm && !review && !busy) setRevision(value => value + 1)
    }
    const timer = window.setInterval(refresh, 30000)
    window.addEventListener('focus', refresh)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', refresh)
    }
  }, [isSettings, isWork, isBilling, isStatistics, editing, gallery, detail, workForm, review, busy])

  useEffect(() => {
    let active = true
    const refresh = () => {
      if (document.hidden) return
      void api<WorkItem[]>('/work').then(items => {
        if (active) { setWork(items); setWorkError('') }
      }).catch(failure => { if (active) setWorkError(failure.message) })
    }
    refresh()
    const timer = window.setInterval(refresh, 30000)
    window.addEventListener('focus', refresh)
    return () => {
      active = false
      window.clearInterval(timer)
      window.removeEventListener('focus', refresh)
    }
  }, [workRevision])

  function refreshWork() {
    setWorkRevision(value => value + 1)
  }

  async function exportInventory(format: 'pdf' | 'xlsx') {
    setError('')
    exportParams.set('format', format)
    try {
      const response = await fetch(endpoint(`/export?${exportParams}`), { cache: 'no-store' })
      if (!response.ok) {
        const body = await response.json().catch(() => null)
        throw new Error(body?.message ?? 'Export failed.')
      }
      const url = URL.createObjectURL(await response.blob())
      const link = document.createElement('a')
      link.href = url
      link.download = `inventory.${format}`
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (failure) {
      setError((failure as Error).message)
    }
  }

  function navigateFilters(next: URLSearchParams) {
    const search = next.size ? `?${next}` : ''
    history.pushState(null, '', `${view.path}${search}`)
    setQuery(search)
  }

  function applyFilters(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const next = new URLSearchParams()
    for (const [key, value] of new FormData(event.currentTarget)) {
      const input = String(value).trim()
      if (input) next.set(key, ['category', 'color'].includes(key) ? slug(input) : input)
    }
    navigateFilters(next)
  }

  function goToPage(number: number) {
    const next = new URLSearchParams(query)
    if (number <= 1) next.delete('page')
    else next.set('page', String(number))
    navigateFilters(next)
  }

  async function prepare(request: ReviewRequest) {
    setBusy(true)
    setSaveError('')
    try {
      setReview(await post<Review>('/review', request))
    } finally {
      setBusy(false)
    }
  }

  function queue(request: ReviewRequest) {
    setError('')
    void prepare(request).catch(failure => setError(failure.message))
  }

  async function confirm() {
    if (!review || busy) return
    setBusy(true)
    setSaveError('')
    try {
      await post<Product>(`/confirm/${review.token}`)
      setNotice(`Product change saved. ${actions[review.action]} successfully.`)
      setReview(undefined)
      setEditing(undefined)
      if (page > 1) goToPage(1)
      setRevision(value => value + 1)
      if (isActivity) window.setTimeout(() => setRevision(value => value + 1), 2300)
    } catch (failure) {
      setSaveError((failure as Error).message)
    } finally {
      setBusy(false)
    }
  }

  function actionsFor(product: Product) {
    return <div className="row-actions">
      <button className="icon" title="Edit product" aria-label={`Edit ${product.name}`}
        onClick={() => setEditing(product)}><Pencil size={16} /></button>
      <button className="icon danger" disabled={busy} title={employee.role === 'admin' ? 'Archive product' : 'Request archive'}
        aria-label={`${employee.role === 'admin' ? 'Archive' : 'Request archive for'} ${product.name}`}
        onClick={() => employee.role === 'admin' ? queue({ action: 'delete', id: product.id, version: product.version })
          : setWorkForm({ kind: 'remove', product })}><Trash2 size={16} /></button>
    </div>
  }

  const displayTime = (time: string) => new Intl.DateTimeFormat('en-EC', {
    dateStyle: 'medium', timeStyle: 'medium', timeZone: zone
  }).format(new Date(time))

  return <div className="shell">
    <aside className="sidebar">
      <a className="brand" href="/inventory"><span className="brand-icon"><Boxes size={25} /></span><span>Sprint<small>INVENTORY</small></span></a>
      <nav aria-label="Main navigation">{views.filter(item => item.path !== '/billing' || employee.role === 'admin').map(item =>
        <a className={item.path === '/billing' ? 'billing-nav' : undefined} href={item.path} key={item.path} aria-current={view === item ? 'page' : undefined}><item.icon size={19} /><span>{item.name}</span>{item.path === '/work' && unreadCount > 0 &&
        <span className="nav-count" aria-label={`${unreadCount} notifications`}>{unreadCount}</span>}</a>)}</nav>
      <div className="sidebar-foot">
        <span className="flag" />
        <div><strong>{employee.name}</strong><small>{employee.role === 'admin' ? 'Administrator' : 'Manager'}</small></div>
        <button className="button" onClick={() => { void onSignOut().catch(failure => setError(failure.message)) }}>Sign out</button>
      </div>
    </aside>
    <main>
      <header className="page-header">
        <h1>{view.name}</h1>
        {showCatalog && <button className="button primary" onClick={() => { setNotice(''); setEditing(null) }}><Plus size={19} /> Add product</button>}
        {isWork && <button className="button primary" onClick={() => setWorkForm({ kind: 'task' })}><Plus size={19} /> Assign task</button>}
      </header>
      {isInventory && <section className="metrics" aria-label="Inventory overview">
        {[
          { title: 'Total products', value: summary?.products, icon: Shirt, color: 'blue' },
          { title: 'Units in stock', value: summary?.units, icon: Package, color: 'yellow' },
          { title: 'Low stock', value: summary?.low, icon: CircleAlert, color: 'red' },
          { title: 'In transit', value: summary?.transit, icon: Truck, color: 'green' }
        ].map(metric => <article key={metric.title}><span className={`metric-icon ${metric.color}`}><metric.icon size={20} /></span><span>{metric.title}<strong>{metric.value?.toLocaleString() ?? '—'}</strong></span></article>)}
      </section>}
      {notice && <p role="status" className="notice">{notice}</p>}
      {error && <p role="alert" className="error">{error} <button className="button" onClick={() => setRevision(value => value + 1)}>Refresh</button></p>}
      {isStatistics ? <Suspense fallback={<p role="status">Loading statistics…</p>}><Statistics /></Suspense>
        : isBilling ? employee.role === 'admin' ? <Invoices /> : <p role="alert" className="error">Administrator access required.</p> : isWork ? <>
        {workError && <p className="error" role="alert">{workError} <button className="button" onClick={refreshWork}>Refresh</button></p>}
        <WorkBoard items={work} employee={employee} refresh={refreshWork} />
      </> : isSettings ? <div className="settings-stack"><section className="panel settings"><h2>Display</h2>
        <label>Items per page<select value={pageSize} onChange={event => {
          setPageSize(Number(event.target.value))
          localStorage.setItem('page-size', event.target.value)
        }}>{[8, 16, 32, 64].map(value => <option key={value}>{value}</option>)}</select></label>
        <label>Activity time zone<select value={zone} onChange={event => {
          setZone(event.target.value)
          localStorage.setItem('timezone', event.target.value)
        }}>{zones.map(value => <option key={value}>{value}</option>)}</select></label>
        {employee.role === 'admin' && <div className="row-actions">
          <a className="button" href="/billing"><FileText size={16} /> Invoice drafts</a>
          <a className="button" href={endpoint('/catalog-transfer')}><Download size={16} /> Catalog transfer</a>
        </div>}
      </section><Appearance /><TeamSettings employee={employee} onSignOut={onSignOut} onProfileSaved={onProfileSaved} /></div> : <section className="panel" aria-busy={loading}>
        <div className="panel-head"><div><h2>{isActivity ? 'Change history' : 'Product catalog'}</h2><p className="muted">{listing?.total ?? 0} {isActivity ? listing?.total === 1 ? 'event' : 'events' : listing?.total === 1 ? 'product' : 'products'}</p></div>
          {isActivity ? <button className="button" onClick={() => setRevision(value => value + 1)}><RotateCcw size={15} /> Refresh</button>
            : <div className="row-actions export-actions">
              <button className="button mobile-filters" aria-expanded={showFilters} aria-controls="catalog-filters"
                onClick={() => setShowFilters(value => !value)}><SlidersHorizontal size={15} /> Filters</button>
              <button className="button" onClick={() => exportInventory('pdf')} aria-label="Export PDF"><Download size={15} /> PDF</button>
              <button className="button" onClick={() => exportInventory('xlsx')} aria-label="Export Excel"><Download size={15} /> Excel</button>
            </div>}</div>
        {isActivity && <form className="filters audit-filter" onSubmit={applyFilters} key={query}>
          <input aria-label="Changed by username" name="user" placeholder="Username or employee ID" defaultValue={params.get('user') ?? ''} />
          <button className="button"><SlidersHorizontal size={15} /> Filter</button>
          {query && <button type="button" className="button" onClick={() => navigateFilters(new URLSearchParams())}>Clear</button>}
        </form>}
        {!isActivity && <form id="catalog-filters" className={`filters${showFilters ? " expanded" : ""}`} onSubmit={applyFilters} key={query}>
          <label className="search"><Search size={17} /><input aria-label="Search products" name="q" defaultValue={params.get('q') ?? ''} placeholder="Search name, SKU, or ID" /></label>
          <input aria-label="Category" name="category" placeholder="Category" defaultValue={params.get('category') ?? ''} />
          <input aria-label="Color" name="color" placeholder="Color" defaultValue={params.get('color') ?? ''} />
          <select aria-label="Priority" name="priority" defaultValue={params.get('priority') ?? ''}><option value="">All priorities</option>{priorities.map(item => <option key={item} value={item}>{label(item)}</option>)}</select>
          <select aria-label="Delivery status" name="status" defaultValue={params.get('status') ?? ''}><option value="">All statuses</option>{statuses.map(item => <option key={item} value={item}>{label(item)}</option>)}</select>
          <select aria-label="Sort order" name="sort" defaultValue={params.get('sort') ?? ''}><option value="">Newest</option><option value="oldest">Oldest</option><option value="name">Name</option><option value="stock">Lowest stock</option></select>
          <button className="button"><SlidersHorizontal size={15} /> Filter</button>
          {query && <button type="button" className="button text-button" onClick={() => navigateFilters(new URLSearchParams())}>Clear</button>}
        </form>}
        <div className={isActivity ? "table-scroll" : "table-scroll desktop-catalog"}><table>
          <thead>{isActivity
            ? <tr><th scope="col">Product</th><th scope="col">Change</th><th scope="col">Time <ArrowDown size={13} /></th><th scope="col">Changed by</th><th scope="col">Version</th><th scope="col">Actions</th></tr>
            : <tr><th scope="col">Product</th><th scope="col">Category</th><th scope="col">Color</th><th scope="col">Size</th><th scope="col">Stock</th><th scope="col">Priority</th><th scope="col">Delivery</th><th scope="col">Created (UTC−5)</th><th scope="col">Actions</th></tr>}
          </thead>
          <tbody>{isActivity ? events?.items.map(event => <tr key={event.id}>
            <td><strong>{event.after.name}</strong><small>{event.after.sku}</small></td>
            <td><span className="badge">{actions[event.action]}</span></td><td>{displayTime(event.happened)}</td>
            <td>{event.actor?.name ?? "Legacy entry"}</td><td>{event.after.version}</td><td><button className="button" disabled={busy} onClick={() => queue({ action: 'revert', event: event.id })}><RotateCcw size={15} /> Revert</button></td>
          </tr>) : products?.items.map(product => <tr key={product.id}>
            <td><div className="product-cell">
              <ProductCover product={product} onOpen={() => setGallery(product)} />
              <span><button className="product-name" onClick={() => setDetail(product)}>{product.name}</button><small title={product.id}>{product.sku} · {product.id.slice(0, 8)}</small></span>
            </div></td>
            <td>{product.category}</td><td><span className="color-label"><i data-color={slug(product.color)} />{product.color}</span></td><td>{product.size}</td>
            <td><strong className={product.stock <= 5 ? 'low-stock' : ''}>{product.stock}</strong></td>
            <td><span className={`badge ${product.priority}`}>{label(product.priority)}</span></td>
            <td><span className={`badge ${product.status}`}>{label(product.status)}</span></td>
            <td><time dateTime={product.created}>{productDate(product.created)}</time>
              {product.observations && <small className="observation-preview" title={product.observations}>{product.observations}</small>}</td>
            <td>{actionsFor(product)}</td>
          </tr>)}</tbody>
        </table></div>
        {!isActivity && <ul className="mobile-catalog" aria-label="Products">
          {products?.items.map(product => <li key={product.id}>
            <ProductCover product={product} onOpen={() => setGallery(product)} />
            <div className="mobile-product-body">
              <h3><button className="product-name" onClick={() => setDetail(product)}>{product.name}</button></h3>
              <p className="muted">{product.sku} · {product.category}</p>
              <p className="mobile-product-detail"><span className="color-label"><i data-color={slug(product.color)} />{product.color}</span>
                <span>Size {product.size}</span><strong className={product.stock <= 5 ? 'low-stock' : ''}>{product.stock} in stock</strong></p>
              <time className="mobile-created" dateTime={product.created}>{productDate(product.created)} · UTC−5</time>
              {product.observations && <p className="observation-preview">{product.observations}</p>}
              <div className="mobile-product-footer">
                <div><span className={`badge ${product.priority}`}>{label(product.priority)}</span>
                  <span className={`badge ${product.status}`}>{label(product.status)}</span></div>
                {actionsFor(product)}
              </div>
            </div>
          </li>)}
        </ul>}
        {!listing?.items.length && <div className="empty"><Package size={30} /><strong>{loading ? 'Loading…' : isActivity ? 'No changes recorded' : 'No products found'}</strong>
          {!loading && !isActivity && !query && <button className="button" onClick={() => setEditing(null)}><Plus size={16} /> Add your first product</button>}</div>}
        <footer className="pagination"><span>Page {page} of {pageCount}</span><div><button className="button" disabled={loading || page <= 1} onClick={() => goToPage(page - 1)}><ArrowLeft size={15} /> Previous</button><button className="button" disabled={loading || page >= pageCount} onClick={() => goToPage(page + 1)}>Next <ArrowRight size={15} /></button></div></footer>
      </section>}
    </main>
    {editing !== undefined && <Editor product={editing} busy={busy} onClose={() => setEditing(undefined)}
      onReview={(data: Draft) => prepare(editing ? { action: 'edit', id: editing.id, version: editing.version, data } : { action: 'create', data })} />}
    {detail && <Details product={detail} employee={employee} onClose={() => setDetail(undefined)}
      onPhotos={() => setGallery(detail)} onWork={kind => setWorkForm({ kind, product: detail })} />}
    {workForm && <WorkForm kind={workForm.kind} product={workForm.product} onClose={() => setWorkForm(undefined)}
      onSaved={() => { setNotice('Work item saved.'); refreshWork() }} />}
    {gallery && <Gallery product={gallery} onClose={() => setGallery(undefined)} />}
    {review && <Confirmation review={review} busy={busy} error={saveError} onClose={() => setReview(undefined)} onConfirm={confirm} />}
  </div>
}
