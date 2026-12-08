import { useEffect, useState } from 'react'
import { ArrowLeft, ArrowRight, BarChart3, Radio } from 'lucide-react'
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { api, endpoint } from './api'
import { Modal } from './modal'

type SalesRow = {
  id: string
  name: string
  sku: string
  size: string
  color: string
  units: number
  sales: number
  latest: string | null
  archived: boolean
}
type SalesData = {
  units: number
  sold: number
  unsold: number
  total: number
  page: number
  limit: number
  items: SalesRow[]
  trend: { day: string; units: number }[]
}

const dayFormat = new Intl.DateTimeFormat('en-EC', { month: 'short', day: 'numeric', timeZone: 'UTC' })
const formatDay = (day: string) => dayFormat.format(new Date(`${day}T00:00:00Z`))

export default function Statistics() {
  const [days, setDays] = useState(30)
  const [mode, setMode] = useState<'sold' | 'unsold'>('sold')
  const [page, setPage] = useState(1)
  const [data, setData] = useState<SalesData>()
  const [error, setError] = useState('')
  const [live, setLive] = useState(false)
  const [revision, setRevision] = useState(0)
  const [selection, setSelection] = useState<SalesRow>()

  useEffect(() => {
    const stream = new EventSource(endpoint('/statistics/events'))
    const refresh = () => {
      if (!document.hidden) setRevision(value => value + 1)
    }
    stream.addEventListener('ready', () => { setLive(true); refresh() })
    stream.addEventListener('change', refresh)
    stream.onerror = () => setLive(false)
    const timer = window.setInterval(refresh, 20000)
    window.addEventListener('focus', refresh)
    return () => {
      stream.close()
      window.clearInterval(timer)
      window.removeEventListener('focus', refresh)
    }
  }, [])

  useEffect(() => {
    const request = new AbortController()
    const query = new URLSearchParams({ days: String(days), mode, page: String(page) })
    setError('')
    api<SalesData>(`/statistics?${query}`, { signal: request.signal }).then(next => {
      if (request.signal.aborted) return
      const last = Math.max(1, Math.ceil(next.total / next.limit))
      if (page > last) setPage(last)
      else setData(next)
    }).catch(failure => { if (!request.signal.aborted) setError(failure.message) })
    return () => request.abort()
  }, [days, mode, page, revision])

  const lastPage = Math.max(1, Math.ceil((data?.total ?? 0) / (data?.limit ?? 20)))
  return <div className="sales-dashboard">
    <div className="sales-toolbar">
      <label>Sales period<select value={days} onChange={event => {
        setPage(1)
        setDays(Number(event.target.value))
      }}>{[7, 30, 90].map(period => <option key={period} value={period}>Last {period} days</option>)}</select></label>
      <span className="live-indicator" role="status"><Radio size={14} aria-hidden="true" />{live ? 'Live updates' : 'Periodic updates'}</span>
    </div>
    {error && <p role="alert" className="error">{error}</p>}
    <dl className="sales-metrics">
      {([['Units sold', data?.units], ['Variants sold', data?.sold], ['Active variants without sales', data?.unsold]] as const)
        .map(([title, value]) => <div className="panel" key={title}><dt>{title}</dt><dd>{value?.toLocaleString() ?? '—'}</dd></div>)}
    </dl>
    <section className="panel">
      <div className="panel-head"><h2>Daily sales</h2><span className="muted">Ecuador · UTC−5</span></div>
      {data ? <>
        <div className="sales-chart">
          <ResponsiveContainer width="100%" height="100%" minWidth={0}>
            <LineChart data={data.trend} margin={{ top: 12, right: 18, bottom: 8, left: 4 }} accessibilityLayer>
              <CartesianGrid vertical={false} stroke="var(--border)" />
              <XAxis dataKey="day" tickFormatter={formatDay} minTickGap={36} tick={{ fill: 'var(--muted)', fontSize: 12 }} />
              <YAxis allowDecimals={false} width={48} tick={{ fill: 'var(--muted)', fontSize: 12 }} />
              <Tooltip labelFormatter={value => formatDay(String(value))} contentStyle={{
                backgroundColor: 'var(--sales-surface)', color: 'var(--sales-text)', borderColor: 'var(--border)'
              }} />
              <Line name="Units sold" dataKey="units" stroke="var(--sales-line)" strokeWidth={3} dot={false}
                activeDot={{ r: 5 }} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
        <details className="sales-daily"><summary>View daily values</summary>
          <div className="table-scroll"><table>
            <thead><tr><th scope="col">Day</th><th scope="col">Units sold</th></tr></thead>
            <tbody>{data.trend.map(point => <tr key={point.day}><td>{formatDay(point.day)}</td><td>{point.units}</td></tr>)}</tbody>
          </table></div>
        </details>
      </> : !error && <p className="sales-empty">Loading sales…</p>}
    </section>
    <section className="panel">
      <div className="panel-head"><h2>Product performance</h2></div>
      <div className="sales-switch" aria-label="Product performance filters">
        <button className="button" aria-pressed={mode === 'sold'} onClick={() => { setPage(1); setMode('sold') }}>Best sellers</button>
        <button className="button" aria-pressed={mode === 'unsold'} onClick={() => { setPage(1); setMode('unsold') }}>Without sales</button>
      </div>
      <div className="table-scroll"><table>
        <thead><tr><th scope="col">Product</th><th scope="col">Variant</th><th scope="col">Units sold</th>
          <th scope="col">Sales</th><th scope="col">Last sale</th></tr></thead>
        <tbody>{data?.items.map(row => <tr key={row.id}>
          <td><button className="product-name" onClick={() => setSelection(row)}>{row.name}</button>
            <small>{row.sku}{row.archived && ' · Archived'}</small></td>
          <td>{row.color} · {row.size}</td><td>{row.units}</td><td>{row.sales}</td><td>{row.latest ? formatDay(row.latest) : '—'}</td>
        </tr>)}</tbody>
      </table></div>
      {data?.items.length === 0 && <p className="sales-empty"><BarChart3 size={18} aria-hidden="true" />
        {mode === 'sold' ? 'No approved sales in this period.' : 'Every active variant sold in this period.'}</p>}
      <footer className="pagination"><span>Page {page} of {lastPage}</span><div>
        <button className="button" disabled={page <= 1} onClick={() => setPage(page - 1)}><ArrowLeft size={15} /> Previous</button>
        <button className="button" disabled={page >= lastPage} onClick={() => setPage(page + 1)}>Next <ArrowRight size={15} /></button>
      </div></footer>
    </section>
    {selection && <Modal title={selection.name} onClose={() => setSelection(undefined)}>
      <dl className="product-details">
        <div><dt>SKU</dt><dd>{selection.sku}</dd></div>
        <div><dt>Variant</dt><dd>{selection.color} · {selection.size}</dd></div>
        <div><dt>Units sold</dt><dd>{selection.units}</dd></div>
        <div><dt>Approved sales</dt><dd>{selection.sales}</dd></div>
      </dl>
    </Modal>}
  </div>
}
