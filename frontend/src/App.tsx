import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import './App.css'

const API_BASE = import.meta.env.VITE_API_BASE || 'http://127.0.0.1:8000'
const EMPTY_RECORDS: UsageRecord[] = []

type ServiceName =
  | 'auth-api'
  | 'payments-api'
  | 'search'
  | 'notifications'
  | 'reports'
  | 'media-resize'
  | 'web-gateway'
  | 'ledger'

interface UsageRecord {
  date: string
  service: ServiceName
  region: string
  requests: number
  errors: number
  p95_ms: number | null
  cost_usd: number
  ambiguous: boolean
  cost_valid: boolean
}

interface UsageResponse {
  records: UsageRecord[]
  ambiguous_records: number
}

interface ServiceMetrics {
  service: ServiceName
  requests: number
  errors: number
  cost: number
  latencyTotal: number
  latencyCount: number
  records: number
  invalidCosts: number
  missingLatency: number
}

const numberFormat = new Intl.NumberFormat('en-US')
const currencyFormat = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 2,
})

function formatService(service: ServiceName) {
  return service
    .split('-')
    .map((part) => part[0].toUpperCase() + part.slice(1))
    .join(' ')
}

function formatDate(date: string, options?: Intl.DateTimeFormatOptions) {
  return new Date(`${date}T00:00:00`).toLocaleDateString('en-US', options ?? {
    month: 'short',
    day: 'numeric',
  })
}

function MetricIcon({ kind }: { kind: 'requests' | 'errors' | 'cost' }) {
  if (kind === 'requests') {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M4 18h16M6 15l4-4 3 2 5-6" />
        <path d="M15 7h3v3" />
      </svg>
    )
  }
  if (kind === 'errors') {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M12 3 2.8 20h18.4L12 3Z" />
        <path d="M12 9v4m0 3h.01" />
      </svg>
    )
  }
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 2v20m5-16H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" />
    </svg>
  )
}

function App() {
  const [services, setServices] = useState<ServiceName[]>([])
  const [selectedService, setSelectedService] = useState('all')
  const [usage, setUsage] = useState<UsageResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [refresh, setRefresh] = useState(0)

  const loadDashboard = useCallback(async (signal: AbortSignal) => {
    setLoading(true)
    setError(null)
    try {
      const params = new URLSearchParams()
      if (selectedService !== 'all') params.set('service', selectedService)
      const usageUrl = `${API_BASE}/api/usage${params.size ? `?${params}` : ''}`
      const [servicesResponse, usageResponse] = await Promise.all([
        fetch(`${API_BASE}/api/services`, { signal }),
        fetch(usageUrl, { signal }),
      ])
      if (!servicesResponse.ok || !usageResponse.ok) {
        throw new Error('The usage service returned an error. Please try again.')
      }
      const [serviceData, usageData] = await Promise.all([
        servicesResponse.json() as Promise<ServiceName[]>,
        usageResponse.json() as Promise<UsageResponse>,
      ])
      setServices(serviceData)
      setUsage(usageData)
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === 'AbortError') return
      setError(
        cause instanceof TypeError
          ? 'Could not connect to the API. Make sure the backend is running at 127.0.0.1:8000.'
          : cause instanceof Error
            ? cause.message
            : 'Something went wrong while loading usage data.',
      )
      setUsage(null)
    } finally {
      if (!signal.aborted) setLoading(false)
    }
  }, [selectedService])

  useEffect(() => {
    const controller = new AbortController()
    const request = window.setTimeout(() => {
      void loadDashboard(controller.signal)
    }, 0)
    return () => {
      window.clearTimeout(request)
      controller.abort()
    }
  }, [loadDashboard, refresh])

  const records = usage?.records ?? EMPTY_RECORDS
  const usableRecords = useMemo(() => records.filter((record) => !record.ambiguous), [records])
  const metrics = useMemo(() => {
    const requests = usableRecords.reduce((total, record) => total + record.requests, 0)
    const errors = usableRecords.reduce((total, record) => total + record.errors, 0)
    const validCost = usableRecords.reduce(
      (total, record) => total + (record.cost_valid ? record.cost_usd : 0),
      0,
    )
    return {
      requests,
      errorRate: requests > 0 ? (errors / requests) * 100 : null,
      validCost,
      errors,
    }
  }, [usableRecords])

  const quality = useMemo(() => ({
    ambiguous: records.filter((record) => record.ambiguous).length,
    invalidCosts: records.filter((record) => !record.cost_valid).length,
    missingLatency: records.filter((record) => record.p95_ms === null).length,
  }), [records])

  const chartData = useMemo(() => {
    const byDate = new Map<string, number>()
    usableRecords.forEach((record) => {
      byDate.set(record.date, (byDate.get(record.date) ?? 0) + record.requests)
    })
    return [...byDate.entries()]
      .sort(([dateA], [dateB]) => dateA.localeCompare(dateB))
      .map(([date, requests]) => ({
        date,
        label: formatDate(date),
        requests,
      }))
  }, [usableRecords])

  const serviceMetrics = useMemo(() => {
    const byService = new Map<ServiceName, ServiceMetrics>()
    records.forEach((record) => {
      if (!byService.has(record.service)) {
        byService.set(record.service, {
          service: record.service,
          requests: 0,
          errors: 0,
          cost: 0,
          latencyTotal: 0,
          latencyCount: 0,
          records: 0,
          invalidCosts: 0,
          missingLatency: 0,
        })
      }
      const row = byService.get(record.service)!
      if (record.ambiguous) return
      row.records += 1
      row.requests += record.requests
      row.errors += record.errors
      if (record.cost_valid) row.cost += record.cost_usd
      else row.invalidCosts += 1
      if (record.p95_ms === null) row.missingLatency += 1
      else {
        row.latencyTotal += record.p95_ms
        row.latencyCount += 1
      }
    })
    return [...byService.values()].sort((a, b) => a.service.localeCompare(b.service))
  }, [records])

  const dateRange = useMemo(() => {
    if (!records.length) return null
    const dates = records.map((record) => record.date).sort()
    return `${formatDate(dates[0], { month: 'short', day: 'numeric', year: 'numeric' })} – ${formatDate(dates[dates.length - 1], { month: 'short', day: 'numeric', year: 'numeric' })}`
  }, [records])

  const isEmpty = !loading && !error && records.length === 0

  return (
    <div className="app-shell">
      <aside className="sidebar" aria-label="Main navigation">
        <div className="brand">
          <div className="brand-mark" aria-hidden="true"><span /><span /><span /></div>
          <span>Service<span className="brand-dot"> Usage</span></span>
        </div>
        <div className="sidebar-label">WORKSPACE</div>
        <nav>
          <a className="nav-link active" href="#overview" aria-current="page">
            <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" /><rect x="3" y="14" width="7" height="7" rx="1" /><rect x="14" y="14" width="7" height="7" rx="1" /></svg>
            Overview
          </a>
        </nav>
        <div className="sidebar-bottom">
          <span className="status-indicator" />
          <span>Operations workspace</span>
        </div>
      </aside>

      <main className="main-content" id="overview">
        <header className="topbar">
          <div className="breadcrumb">Operations <span>/</span> Service usage</div>
          <div className="topbar-right"><span className="live-dot" /> Live data</div>
        </header>

        <div className="dashboard-content">
          <section className="page-heading">
            <div>
              <p className="eyebrow">OPERATIONS OVERVIEW</p>
              <h1>Service usage</h1>
              <p className="page-subtitle">Monitor traffic, reliability and spend across your services.</p>
            </div>
            <label className="filter-control">
              <span>Service</span>
              <select
                value={selectedService}
                onChange={(event) => setSelectedService(event.target.value)}
                disabled={loading && services.length === 0}
              >
                <option value="all">All services</option>
                {services.map((service) => (
                  <option key={service} value={service}>{formatService(service)}</option>
                ))}
              </select>
            </label>
          </section>

          {loading && !usage ? (
            <section className="state-card loading-state" aria-live="polite">
              <span className="spinner" />
              <div><strong>Loading service data</strong><p>Connecting to the usage API…</p></div>
            </section>
          ) : error ? (
            <section className="state-card error-state" role="alert">
              <div className="state-icon error-icon">!</div>
              <div className="state-copy"><strong>Unable to load dashboard</strong><p>{error}</p></div>
              <button className="button-secondary" onClick={() => setRefresh((value) => value + 1)}>Retry</button>
            </section>
          ) : isEmpty ? (
            <section className="state-card empty-state">
              <div className="state-icon">⌕</div>
              <div><strong>No usage records found</strong><p>Try selecting a different service.</p></div>
            </section>
          ) : (
            <>
              <div className="data-context">
                <span>{dateRange ?? 'Usage period'}</span>
                <span className="context-divider" />
                <span>{selectedService === 'all' ? `${services.length} services` : formatService(selectedService as ServiceName)}</span>
                {loading && <span className="refreshing">Updating…</span>}
              </div>

              <section className="kpi-grid" aria-label="Key performance indicators">
                <article className="card kpi-card">
                  <div className="kpi-topline"><span>Total requests</span><span className="kpi-icon blue"><MetricIcon kind="requests" /></span></div>
                  <div className="kpi-value">{numberFormat.format(metrics.requests)}</div>
                  <div className="kpi-note">Across unambiguous records</div>
                </article>
                <article className="card kpi-card">
                  <div className="kpi-topline"><span>Weighted error rate</span><span className="kpi-icon amber"><MetricIcon kind="errors" /></span></div>
                  <div className="kpi-value">{metrics.errorRate === null ? '—' : `${metrics.errorRate.toFixed(2)}%`}</div>
                  <div className="kpi-note">{numberFormat.format(metrics.errors)} errors / {numberFormat.format(metrics.requests)} requests</div>
                </article>
                <article className="card kpi-card">
                  <div className="kpi-topline"><span>Valid total cost</span><span className="kpi-icon green"><MetricIcon kind="cost" /></span></div>
                  <div className="kpi-value">{currencyFormat.format(metrics.validCost)}</div>
                  <div className="kpi-note">Invalid and ambiguous costs excluded</div>
                </article>
              </section>

              <section className="card chart-card">
                <div className="section-heading">
                  <div><h2>Daily request trend</h2><p>Request volume by day, excluding ambiguous records</p></div>
                  <span className="chart-legend"><i /> Requests</span>
                </div>
                {chartData.length ? (
                  <div className="chart-wrap">
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={chartData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                        <CartesianGrid stroke="#eef1f5" vertical={false} />
                        <XAxis dataKey="label" axisLine={false} tickLine={false} tick={{ fill: '#8792a2', fontSize: 12 }} minTickGap={28} dy={10} />
                        <YAxis axisLine={false} tickLine={false} tick={{ fill: '#8792a2', fontSize: 12 }} tickFormatter={(value: number) => `${value / 1000}k`} width={44} />
                        <Tooltip
                          cursor={{ stroke: '#dce5f0', strokeDasharray: '4 4' }}
                          formatter={(value) => [numberFormat.format(Number(value)), 'Requests']}
                          labelFormatter={(_, payload) => payload?.[0]?.payload?.date ? formatDate(payload[0].payload.date, { month: 'long', day: 'numeric', year: 'numeric' }) : ''}
                          contentStyle={{ border: '1px solid #e7ebf1', borderRadius: 10, boxShadow: '0 8px 24px rgba(31, 45, 61, .10)' }}
                        />
                        <Line type="monotone" dataKey="requests" stroke="#3978e8" strokeWidth={2.5} dot={false} activeDot={{ r: 5, fill: '#3978e8', stroke: '#fff', strokeWidth: 3 }} />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                ) : <div className="chart-empty">No unambiguous request data to plot.</div>}
              </section>

              <section className="quality-section" aria-labelledby="quality-title">
                <div className="section-heading quality-heading">
                  <div><h2 id="quality-title">Data quality</h2><p>Records that may need attention</p></div>
                </div>
                <div className="quality-grid">
                  <QualityNotice tone="purple" title="Ambiguous records" count={quality.ambiguous} detail="Excluded from operational totals" />
                  <QualityNotice tone="orange" title="Invalid costs" count={quality.invalidCosts} detail="Excluded from cost totals" />
                  <QualityNotice tone="slate" title="Missing latency" count={quality.missingLatency} detail="P95 latency unavailable" />
                </div>
              </section>

              <section className="card table-card">
                <div className="section-heading table-heading">
                  <div><h2>Service performance</h2><p>Reliability and spend by service</p></div>
                  <span className="table-count">{serviceMetrics.length} {serviceMetrics.length === 1 ? 'service' : 'services'}</span>
                </div>
                <div className="table-scroll">
                  <table>
                    <thead><tr><th>Service</th><th>Requests</th><th>Error rate</th><th>Avg daily p95</th><th>Valid cost</th></tr></thead>
                    <tbody>
                      {serviceMetrics.map((row) => {
                        const errorRate = row.requests > 0 ? (row.errors / row.requests) * 100 : null
                        const averageLatency = row.latencyCount ? row.latencyTotal / row.latencyCount : null
                        return (
                          <tr key={row.service}>
                            <td><span className="service-cell"><span className="service-dot" />{formatService(row.service)}</span></td>
                            <td className="numeric">{row.records ? numberFormat.format(row.requests) : '—'}</td>
                            <td className="numeric">{errorRate === null ? '—' : `${errorRate.toFixed(2)}%`}</td>
                            <td className="numeric">{averageLatency === null ? <span className="unavailable">Unavailable</span> : `${Math.round(averageLatency)} ms`}</td>
                            <td className="numeric">{currencyFormat.format(row.cost)}</td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
                <div className="table-footnote">Average daily p95 is the mean of available daily p95 measurements; it is not a period-wide percentile.</div>
              </section>
              <footer className="page-footer">Usage data provided by the Service Usage API<span>•</span>{dateRange ?? 'No date range'}</footer>
            </>
          )}
        </div>
      </main>
    </div>
  )
}

function QualityNotice({
  tone,
  title,
  count,
  detail,
}: {
  tone: 'purple' | 'orange' | 'slate'
  title: string
  count: number
  detail: string
}) {
  return (
    <article className={`quality-card ${tone}`}>
      <span className="quality-marker" aria-hidden="true">{count > 0 ? '!' : '✓'}</span>
      <div className="quality-copy"><span>{title}</span><strong>{count}</strong><small>{detail}</small></div>
    </article>
  )
}

export default App
