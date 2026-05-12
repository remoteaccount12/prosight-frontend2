// src/components/NewsPage.jsx
// Fixes in this version:
//  1. Anomaly markers  — triangles ▼ drop / ▲ spike, per-series colour
//  2. Bands always     — lo + bandWidth per series, works for any number of series
//  3. Period focus     — chart data filtered to [rStart, rEnd]
//  4. L0 visible      — shown first, qualifiedOnly never hides it from the picker
//  5. Hierarchy in cards — direct child series listed by dim matching
//  6. Attention view  — toggle shows driver-feature importance for selected period

import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ComposedChart, Area, Line,
  XAxis, YAxis, Tooltip, ReferenceLine,
  CartesianGrid, ResponsiveContainer,
} from 'recharts'

const URL    = '/prosight_news.json'
const COLORS = ['#2563eb','#dc2626','#16a34a','#d97706','#7c3aed','#0891b2','#be185d','#84cc16','#9a3412','#0e7490']
const LEVELS = ['L0_total','L1_single','L2_pair','L3_full']

// ── formatters ────────────────────────────────────────────────────────────────
const fmt  = v => v == null ? '—' : Math.round(v).toLocaleString('en-IN')
const fmtP = v => v == null ? '—' : (v >= 0 ? '+' : '') + v.toFixed(1) + '%'
const abbr = v => Math.abs(v) >= 1e6 ? `${(v/1e6).toFixed(1)}M` : Math.abs(v) >= 1000 ? `${(v/1000).toFixed(0)}k` : String(Math.round(v))
const lvlS = l => ({ L0_total:'L0', L1_single:'L1', L2_pair:'L2', L3_full:'L3' }[l] ?? l)
const mmdd = d => d?.slice(5) ?? ''

function seriesLabel(dims, level) {
  if (level === 'L0_total') return 'L0 — Total (all series)'
  const parts = Object.entries(dims || {})
    .filter(([, v]) => v && !['nan','None',''].includes(String(v)))
  if (!parts.length) return 'Total'
  return parts.slice(0, 4).map(([k, v]) => `${k}: ${v}`).join(' · ') + (parts.length > 4 ? '…' : '')
}

// ── direct children by dim-subset matching ────────────────────────────────────
function directChildren(dims, level, allSeries) {
  const i = LEVELS.indexOf(level)
  if (i < 0 || i >= LEVELS.length - 1) return []
  const nextLevel = LEVELS[i + 1]
  const parentEntries = Object.entries(dims || {})
  return allSeries.filter(s => {
    if (s.level !== nextLevel) return false
    if (level === 'L0_total') return true                     // L0 → all L1
    return parentEntries.every(([k, v]) => s.dims?.[k] === v) // parent dims ⊆ child dims
  })
}

// ── series accuracy stats (from timeseries) ─────────────────────────────────
function computeSeriesStats(pts) {
  if (!pts || !pts.length) return null
  const n = pts.length
  const smape = pts.reduce((s, p) => {
    const denom = Math.abs(p.actual) + Math.abs(p.predicted)
    return s + (denom > 0 ? 2 * Math.abs(p.actual - p.predicted) / denom * 100 : 0)
  }, 0) / n
  const rmse = Math.sqrt(pts.reduce((s, p) => s + (p.actual - p.predicted) ** 2, 0) / n)
  const mae  = pts.reduce((s, p) => s + Math.abs(p.actual - p.predicted), 0) / n
  const mean = pts.reduce((s, p) => s + p.actual, 0) / n
  const anomPts = pts.filter(p => p.is_anomaly && p.qualified)
  return {
    smape:     smape.toFixed(1) + '%',
    rmse:      Math.round(rmse).toLocaleString('en-IN'),
    mae:       Math.round(mae).toLocaleString('en-IN'),
    meanActual:Math.round(mean).toLocaleString('en-IN'),
    qualified: pts.some(p => p.qualified),
    anomDays:  anomPts.length,
  }
}

// ── filter predicate ──────────────────────────────────────────────────────────
function matchRow(row, F) {
  if (F.qualifiedOnly && !row.qualified) return false
  if (F.dir !== 'all' && row.direction !== F.dir) return false
  if (row.score < F.minScore) return false
  if (!F.levels.has(row.level)) return false
  if (F.bu && row.dims?.bu !== F.bu) return false
  return true
}

// ── driver explanation lookup ────────────────────────────────────────────────
const FEAT_EXP = {
  'Returns/refund GMV': {
    up:   'Higher returns eat into fulfilled GMV — a key drop trigger.',
    down: 'Fewer returns improved net fulfilled GMV.',
  },
  'Delivered GMV': {
    up:   'Core GMV strong — directly supports the metric.',
    down: 'Core delivered GMV fell, dragging the metric down.',
  },
  'Delivered orders': {
    up:   'More orders fulfilled — direct positive driver.',
    down: 'Fewer delivered orders — main output metric fell.',
  },
  'Units sold': {
    up:   'Higher unit sales boosted output.',
    down: 'Fewer units sold — reduced fulfilment volume.',
  },
  'Coupon discount': {
    up:   'Heavier discounting — indicates promotional demand.',
    down: 'Lower coupon utilisation — reduced order incentives.',
  },
  'Cancellations': {
    up:   'Cancellations surged — net fulfilment dropped.',
    down: 'Fewer cancellations improved net delivered orders.',
  },
}

function explainDriver(driverText) {
  if (!driverText || driverText === '—') return null
  const explanations = driverText.split(' · ').slice(0, 2).map(part => {
    for (const [feat, desc] of Object.entries(FEAT_EXP)) {
      if (part.includes(feat)) {
        return part.includes(' up ') ? desc.up : desc.down
      }
    }
    return null
  }).filter(Boolean)
  return explanations.length ? explanations.join(' ') : null
}

const arrowColor  = dir => dir === 'drop' ? '#dc2626' : '#f59e0b'
const arrowSymbol = dir => dir === 'drop' ? '↓' : '↑'

// ── OpenAI summary helpers ─────────────────────────────────────────────────
// Add to prosight-ui/.env:   VITE_OPENAI_API_KEY=sk-...
let _oaKey = ''
try { _oaKey = import.meta.env?.VITE_OPENAI_API_KEY ?? '' } catch {}
const OPENAI_KEY = _oaKey

async function callOpenAI(apiKey, fullCtx) {
  const { today, long_term } = fullCtx
  const userMsg = [
    'Analyze this anomaly detection data and write exactly two sections:',
    '',
    `## Today's Briefing (${today.date})`,
    '2-3 sentences. Cover: which specific segments dropped/spiked, exact order magnitude, root cause from driver data.',
    '',
    `## Long-Term Pattern (${long_term.period})`,
    '2-3 sentences. Cover: which series are chronic, the overall trend, and the dominant root cause across the period.',
    '',
    'Rules: use specific numbers and segment names, plain business language, no bullet points.',
    '',
    'DATA:',
    JSON.stringify(fullCtx, null, 2),
  ].join('\n')

  const resp = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
    body: JSON.stringify({
      model: 'gpt-4o-mini',
      max_tokens: 500,
      messages: [
        {
          role: 'system',
          content: "You are a senior ops analyst at 1mg (Tata Health), India's largest online pharmacy. You interpret TFT model anomaly data and write clear, actionable briefings for the ops and growth team.",
        },
        { role: 'user', content: userMsg },
      ],
    }),
  })
  const d = await resp.json()
  if (d.error) throw new Error(d.error.message)
  return d.choices[0].message.content
}

function parseSummaryResponse(text) {
  const tm = text.match(/##\s*Today[^\n]*\n([\s\S]*?)(?=##|$)/i)
  const lm = text.match(/##\s*Long[^\n]*\n([\s\S]*?)(?=##|$)/i)
  return {
    today:    tm ? tm[1].trim() : text.trim(),
    longTerm: lm ? lm[1].trim() : '',
  }
}

function buildFullSummaryCtx(displayCards, allDatesInRange, rStart, rEnd, stats, ts) {
  const todayAlerts = displayCards.map(c => {
    const r  = c.recentRow
    const pt = (ts[c.full_id] ?? []).find(p => p.date === r._date)
    const dL = pt ? pt.actual - pt.lower : null
    const dH = pt ? pt.actual - pt.upper : null
    const be = dL != null ? (Math.abs(dL) < Math.abs(dH) ? dL : dH) : null
    return {
      series:          seriesLabel(c.dims, c.level),
      level:           c.level.split('_')[0],
      latest_date:     r._date,
      direction:       r.direction,
      actual:          r.actual,
      predicted:       r.predicted,
      delta_orders:    r.magnitude,
      delta_pct:       r.pct_change,
      band_edge_delta: be != null ? Math.round(be) : null,
      streak_days:     r.streak,
      driver:          r.driver,
    }
  })

  const periodSeries = displayCards.map(c => ({
    series:            seriesLabel(c.dims, c.level),
    level:             c.level.split('_')[0],
    days_flagged:      c.flaggedDays,
    period_days:       allDatesInRange.length,
    drops:             c.drops,
    spikes:            c.spikes,
    avg_delta_per_day: Math.round(c.avgMagnitude),
    cumulative_orders: Math.round(-Math.abs(c.cumulative_magnitude)),
    max_score:         c.maxScore,
    pattern:           c.flaggedDays >= allDatesInRange.length * 0.5 ? 'chronic'
                     : c.flaggedDays > 3 ? 'recurring' : 'isolated',
    main_driver:       c.recentRow?.driver ?? '',
  }))

  return {
    business_context: { company: '1mg (Tata Health)', market: 'India online pharmacy' },
    today: { date: rEnd, total_alerts: stats?.total ?? 0, drops: stats?.drops ?? 0, spikes: stats?.spikes ?? 0, alerts: todayAlerts },
    long_term: { period: `${rStart} to ${rEnd}`, total_days: allDatesInRange.length, alert_days: stats?.alertDays ?? 0, total_events: stats?.total ?? 0, unique_series: stats?.uSeries ?? 0, series: periodSeries },
  }
}

// ── Clean chart tooltip ──────────────────────────────────────────────────────
function ChartTooltip({ active, payload, label, selIds, ts, infoOf }) {
  if (!active || !payload?.length || !label) return null
  const entries = selIds.map((fid, i) => {
    // find the timeseries point matching this label (MM-DD)
    const pt = (ts[fid] ?? []).find(p => p.date.slice(5) === label)
    if (!pt) return null
    const name = infoOf(fid).label
    const delta = pt.actual - pt.predicted
    const status = pt.actual < pt.lower ? { text:'↓ below band', color:'#dc2626' }
                 : pt.actual > pt.upper ? { text:'↑ above band', color:'#f59e0b' }
                 : { text:'✓ in band',   color:'#16a34a' }
    return { fid, i, name, pt, delta, status }
  }).filter(Boolean)

  if (!entries.length) return null
  return (
    <div style={{background:'#fff',border:'1px solid #d1d5db',borderRadius:8,padding:'10px 14px',
                 boxShadow:'0 4px 12px rgba(0,0,0,0.08)',fontSize:11,minWidth:200}}>
      <div style={{fontWeight:700,color:'#374151',marginBottom:8,fontSize:12}}>{label}</div>
      {entries.map(({ fid, i, name, pt, delta, status }) => (
        <div key={fid} style={{marginBottom: entries.length > 1 ? 10 : 0}}>
          {entries.length > 1 && (
            <div style={{fontWeight:600,color:COLORS[i%COLORS.length],marginBottom:4,
                         borderBottom:'1px solid #f3f4f6',paddingBottom:3}}>
              {name}
            </div>
          )}
          <div style={{display:'grid',gridTemplateColumns:'80px 1fr',gap:'2px 8px'}}>
            <span style={{color:'#9ca3af'}}>Actual</span>
            <span style={{fontFamily:'monospace',fontWeight:700,color:'#111827'}}>
              {Math.round(pt.actual).toLocaleString('en-IN')}
            </span>
            <span style={{color:'#9ca3af'}}>Predicted</span>
            <span style={{fontFamily:'monospace',color:'#374151'}}>
              {Math.round(pt.predicted).toLocaleString('en-IN')}
            </span>
            <span style={{color:'#9ca3af'}}>Δ</span>
            <span style={{fontFamily:'monospace',fontWeight:600,
                          color: delta < 0 ? '#dc2626' : delta > 0 ? '#f59e0b' : '#6b7280'}}>
              {delta >= 0 ? '+' : ''}{Math.round(delta).toLocaleString('en-IN')}
            </span>
            <span style={{color:'#9ca3af'}}>Band</span>
            <span style={{fontFamily:'monospace',color:'#6b7280',fontSize:10}}>
              [{Math.round(pt.lower).toLocaleString('en-IN')} – {Math.round(pt.upper).toLocaleString('en-IN')}]
            </span>
            <span style={{color:'#9ca3af'}}>Status</span>
            <span style={{fontWeight:600,color:status.color}}>{status.text}</span>
          </div>
        </div>
      ))}
    </div>
  )
}

// ═══════════════════════════════════════════════════════════════════════════════
export default function NewsPage() {
  const [data,    setData]  = useState(null)
  const [error,   setError] = useState(null)
  const [selIds,  setSel]   = useState([])
  const [picker,  setPick]  = useState(false)
  const [search,  setSrch]  = useState('')
  const [sortBy,  setSort]  = useState('magnitude')
  const [rStart,  setRS]    = useState('')
  const [rEnd,    setRE]    = useState('')
  const [view,    setView]  = useState('cards')
  const [focusedId, setFocused] = useState(null)
  const [fullscreen, setFS]    = useState('none')  // 'none' | 'chart' | 'cards'
  const [cardSearch, setCardSrch] = useState('')
  const picRef  = useRef(null)
  const autoSel = useRef(false)
  const [favIds,    setFavIds]   = useState(() => {
    try { return new Set(JSON.parse(localStorage.getItem('prosight_favs') || '[]')) }
    catch { return new Set() }
  })
  const [showTop5,  setShowTop5] = useState(false)
  const [activeTab, setActiveTab]= useState('all')  // 'all' | 'favs'
  const [summary,   setSummary]  = useState({ today:'', longTerm:'' })
  const [sumLoading,setSumLoad]  = useState(false)
  const [sumError,  setSumErr]   = useState('')

  const [F, setF] = useState({
    dir:'all', minScore:0,
    levels: new Set(['L0_total','L1_single','L2_pair','L3_full']),
    bu:'', qualifiedOnly:true,
  })
  const sf  = (k, v) => setF(f => ({ ...f, [k]: v }))
  const tlv = lv => setF(f => { const s = new Set(f.levels); s.has(lv) ? s.delete(lv) : s.add(lv); return { ...f, levels: s } })

  // ── load ────────────────────────────────────────────────────────────────────
  useEffect(() => {
    fetch(URL)
      .then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json() })
      .then(d => { setData(d); setRS(d.dates[0]); setRE(d.dates[d.dates.length - 1]) })
      .catch(e => setError(e.message))
  }, [])

  // ── close picker ────────────────────────────────────────────────────────────
  useEffect(() => {
    const h = e => { if (picRef.current && !picRef.current.contains(e.target)) setPick(false) }
    document.addEventListener('mousedown', h)
    return () => document.removeEventListener('mousedown', h)
  }, [])

  const ts = useMemo(() => data?.series_timeseries ?? {}, [data])

  // ── all series with dims (unfiltered, for hierarchy + picker) ───────────────
  const allSeries = useMemo(() => {
    if (!data) return []
    const seriesMap = {}
    Object.values(data.data_by_date).forEach(day => {
      day.today_rows.forEach(r => {
        if (!seriesMap[r.full_id]) seriesMap[r.full_id] = { fid: r.full_id, level: r.level, dims: r.dims ?? {} }
      })
    })
    // ensure L0 is present even if never in today_rows
    const l0key = 'L0_total::total::TOTAL'
    if (ts[l0key] && !seriesMap[l0key]) seriesMap[l0key] = { fid: l0key, level: 'L0_total', dims: {} }
    return Object.values(seriesMap).map(s => ({ ...s, label: seriesLabel(s.dims, s.level) }))
  }, [data, ts])

  // ── period rows ─────────────────────────────────────────────────────────────
  const periodRows = useMemo(() => {
    if (!data || !rStart || !rEnd) return []
    const rows = []
    data.dates.filter(d => d >= rStart && d <= rEnd).forEach(d => {
      ;(data.data_by_date[d]?.today_rows ?? []).forEach(r => {
        if (matchRow(r, F)) rows.push({ ...r, _date: d })
      })
    })
    const cmp = {
      magnitude: (a,b) => Math.abs(b.recentRow?.magnitude ?? b.avgMagnitude) - Math.abs(a.recentRow?.magnitude ?? a.avgMagnitude),
      score:     (a,b) => b.score - a.score,
      long_term: (a,b) => b.cumulative_magnitude - a.cumulative_magnitude,
    }[sortBy]
    return rows.sort(cmp)
  }, [data, rStart, rEnd, F, sortBy])

  // ── all dates in range (for timeline) ──────────────────────────────────────
  const allDatesInRange = useMemo(() => {
    if (!data) return []
    return data.dates.filter(d => d >= rStart && d <= rEnd)
  }, [data, rStart, rEnd])

  // ── all rows in range, unfiltered — used to always show chart-selected series ──
  const allPeriodRows = useMemo(() => {
    if (!data || !rStart || !rEnd) return []
    const rows = []
    data.dates.filter(d => d >= rStart && d <= rEnd).forEach(d => {
      ;(data.data_by_date[d]?.today_rows ?? []).forEach(r => {
        rows.push({ ...r, _date: d })
      })
    })
    return rows
  }, [data, rStart, rEnd])

  const allSeriesCards = useMemo(() => {
    const byId = {}
    allPeriodRows.forEach(r => {
      if (!byId[r.full_id]) byId[r.full_id] = { ...r, dates: [], dateDir: {}, scores: [], magnitudes: [], drops: 0, spikes: 0, recentRow: r }
      const c = byId[r.full_id]
      c.dates.push(r._date)
      c.dateDir[r._date] = r.direction
      c.scores.push(r.score)
      c.magnitudes.push(r.magnitude)
      if (r.direction === 'drop') c.drops++
      else if (r.direction === 'spike') c.spikes++
      if (r._date > c.recentRow._date) c.recentRow = r
    })
    return Object.values(byId).map(c => ({
      ...c,
      flaggedDays:    c.dates.length,
      maxScore:       Math.max(...c.scores),
      avgMagnitude:   c.magnitudes.reduce((a,b)=>a+b,0) / c.magnitudes.length,
    }))
  }, [allPeriodRows])

  // ── today_rows for the latest date — ground truth for anomaly direction ─────
  // Using data.data_by_date[rEnd].today_rows (the actual anomaly detector output)
  // NOT raw band crossing, because a series can still be a "drop" due to streak
  // even if today's single point is back inside the band.
  const todayAlerts = useMemo(() => {
    if (!data || !rEnd) return {}
    const rows = data.data_by_date[rEnd]?.today_rows ?? []
    return Object.fromEntries(rows.map(r => [r.full_id, r]))
  }, [data, rEnd])

  // ── today stats (from anomaly detector output for rEnd) ───────────────────
  const todayStats = useMemo(() => {
    const rows = Object.values(todayAlerts)
    const drops  = rows.filter(r => r.direction === 'drop').length
    const spikes = rows.filter(r => r.direction === 'spike').length
    return { total: rows.length, drops, spikes }
  }, [todayAlerts])

  // ── aggregate per-series cards (one per unique series) ──────────────────────
  const seriesCards = useMemo(() => {
    const byId = {}
    periodRows.forEach(r => {
      if (!byId[r.full_id]) {
        byId[r.full_id] = { ...r, dates: [], dateDir: {}, scores: [], magnitudes: [], drops: 0, spikes: 0, recentRow: r }
      }
      if (r._date > byId[r.full_id].recentRow._date) byId[r.full_id].recentRow = r
      const c = byId[r.full_id]
      c.dates.push(r._date)
      c.dateDir[r._date] = r.direction
      c.scores.push(r.score)
      c.magnitudes.push(r.magnitude)
      if (r.direction === 'drop') c.drops++
      else if (r.direction === 'spike') c.spikes++
    })
    return Object.values(byId).map(c => {
      // today = rEnd delta regardless of anomaly status
      const todayPt  = (ts[c.full_id] ?? []).find(p => p.date === rEnd)
      const todayMag = todayPt ? todayPt.actual - todayPt.predicted : null
      // below lower band = negative (drop), above upper = positive (spike), 0 = in band
      const todayBandDiff = todayPt
        ? (todayPt.actual < todayPt.lower ? todayPt.actual - todayPt.lower
         : todayPt.actual > todayPt.upper ? todayPt.actual - todayPt.upper
         : 0)
        : null
      const todayDirection = todayPt
        ? (todayPt.actual < todayPt.lower ? 'drop'
         : todayPt.actual > todayPt.upper ? 'spike'
         : 'normal')
        : null
      // Use anomaly detector output for direction/magnitude on rEnd
      const alertRow      = todayAlerts[c.full_id]
      const todayAlertDir = alertRow?.direction ?? null   // 'drop'|'spike'|null from detector
      const todayAlertMag = alertRow?.magnitude ?? null   // signed: negative=drop, positive=spike
      return {
        ...c,
        flaggedDays:     c.dates.length,
        maxScore:        Math.max(...c.scores),
        avgMagnitude:    c.magnitudes.reduce((a,b)=>a+b,0) / c.magnitudes.length,
        todayMagnitude:  todayMag,
        todayBandDiff,
        todayDirection,
        todayAlertDir,   // from anomaly detector — most reliable for filtering
        todayAlertMag,   // signed delta from detector
      }
    }).sort(({
      today:     (a,b) => (a.todayAlertMag ?? a.todayBandDiff ?? 0) - (b.todayAlertMag ?? b.todayBandDiff ?? 0),
      magnitude: (a,b) => Math.abs(b.recentRow?.magnitude ?? 0) - Math.abs(a.recentRow?.magnitude ?? 0),
      score:     (a,b) => b.maxScore - a.maxScore,
      long_term: (a,b) => b.total_flagged_days - a.total_flagged_days,
    }[sortBy]) || ((a,b) => (a.todayAlertMag ?? a.todayBandDiff ?? 0) - (b.todayAlertMag ?? b.todayBandDiff ?? 0)))
  }, [periodRows, sortBy, ts, rEnd, todayAlerts])

  // ── summary stats ───────────────────────────────────────────────────────────
  const stats = useMemo(() => {
    if (!data || !periodRows.length) return null
    const byDate = {}
    periodRows.forEach(r => { byDate[r._date] = (byDate[r._date] || 0) + 1 })
    const worst = Object.entries(byDate).sort((a,b) => b[1]-a[1])[0]
    const rangeLen = data.dates.filter(d => d >= rStart && d <= rEnd).length
    return {
      total: periodRows.length,
      drops: periodRows.filter(r => r.direction === 'drop').length,
      spikes: periodRows.filter(r => r.direction === 'spike').length,
      uSeries: new Set(periodRows.map(r => r.full_id)).size,
      alertDays: Object.keys(byDate).length, rangeLen,
      worst: worst ? { date: worst[0], count: worst[1] } : null,
    }
  }, [periodRows, rStart, rEnd, data])

  // ── driver-feature importance (drop/spike correlation + magnitude) ──────────
  const FEAT_PATTERNS = [
    ['rr_gmv',                    'Returns / refund GMV'],
    ['delivered_gmv',             'Delivered GMV'],
    ['delivered_order',           'Delivered orders'],
    ['delivered_units_sold',      'Units sold'],
    ['delivered_coupon_discount', 'Coupon discount'],
    ['cancelled_order',           'Cancellations'],
  ]
  function featFromText(txt) {
    for (const [k, label] of FEAT_PATTERNS) if (txt.includes(label)) return k
    return null
  }

  const attentionData = useMemo(() => {
    if (!data) return []
    // aggregate themes across dates in range
    const feats = {}
    data.dates.filter(d => d >= rStart && d <= rEnd).forEach(d => {
      const day = data.data_by_date[d]
      if (!day) return
      Object.values(day.analyses ?? {}).forEach(bkt => {
        ;(bkt.themes ?? []).forEach(t => {
          if (!feats[t.feature]) feats[t.feature] = {
            feature: t.feature, cleanName: '', mentions: 0, pctSum: 0, pctN: 0,
            drops: 0, spikes: 0,
          }
          feats[t.feature].mentions += t.mentions
          feats[t.feature].pctSum += t.avg_pct
          feats[t.feature].pctN++
        })
      })
    })
    // correlate with actual drop/spike from periodRows
    periodRows.forEach(r => {
      if (!r.driver || r.driver === '—') return
      r.driver.split(' · ').forEach(part => {
        const k = featFromText(part)
        if (k && feats[k]) {
          if (r.direction === 'drop') feats[k].drops++
          else if (r.direction === 'spike') feats[k].spikes++
        }
      })
    })
    // clean names
    const nameMap = Object.fromEntries(FEAT_PATTERNS)
    Object.values(feats).forEach(f => { f.cleanName = nameMap[f.feature] || f.feature })
    const sorted = Object.values(feats).sort((a,b) => b.mentions - a.mentions).slice(0, 8)
    const maxM = sorted[0]?.mentions || 1
    return sorted.map(f => ({
      ...f,
      avgPct: f.pctN ? f.pctSum / f.pctN : 0,
      barPct: f.mentions / maxM * 100,
    }))
  }, [data, rStart, rEnd, periodRows])

  // ── auto-select the most impacted series on load ────────────────────────────
  useEffect(() => {
    if (seriesCards.length > 0 && !autoSel.current) {
      const top = seriesCards[0]   // seriesCards already sorted by latest-date magnitude
      setSel([top.full_id])
      setFocused(top.full_id)
      autoSel.current = true
    }
  }, [seriesCards])

  // ── picker options (filtered by level/bu, L0 always first) ─────────────────
  const options = useMemo(() => {
    const filtered = allSeries.filter(s => {
      if (!F.levels.has(s.level)) return false
      if (F.bu && s.dims?.bu !== F.bu) return false
      return true
    })
    const l0 = filtered.filter(s => s.level === 'L0_total')
    const rest = filtered.filter(s => s.level !== 'L0_total').sort((a,b) => a.label.localeCompare(b.label))
    return [...l0, ...rest]
  }, [allSeries, F])

  const searched = useMemo(() => {
    const q = search.toLowerCase()
    return q ? options.filter(s => s.label.toLowerCase().includes(q) || lvlS(s.level).includes(q)) : options
  }, [options, search])

  // ── chart data: period dates only, bands + anomaly markers per series ───────
  const chartData = useMemo(() => {
    if (!selIds.length || !rStart || !rEnd) return []
    const dateSet = new Set()
    selIds.forEach(fid => (ts[fid] ?? []).forEach(p => { if (p.date >= rStart && p.date <= rEnd) dateSet.add(p.date) }))
    const dates = [...dateSet].sort()
    return dates.map(dt => {
      const pt = { date: mmdd(dt) }
      selIds.forEach((fid, i) => {
        const p = (ts[fid] ?? []).find(x => x.date === dt)
        if (!p || !p.predicted) return
        pt[`a${i}`]  = p.actual
        pt[`p${i}`]  = p.predicted
        pt[`lo${i}`] = p.lower
        pt[`bw${i}`] = p.upper - p.lower
        pt[`dr${i}`] = p.is_anomaly ? p.direction : null
      })
      return pt
    })
  }, [selIds, ts, rStart, rEnd])

  // y-axis domain: cap at 95th percentile to stop L0 extremes from crushing others
  const yDomain = useMemo(() => {
    if (!chartData.length) return ['auto','auto']
    const vals = chartData.flatMap(pt => selIds.map((_, i) => pt[`a${i}`]).filter(v => v != null))
    if (!vals.length) return ['auto','auto']
    const sorted = [...vals].sort((a,b) => a-b)
    const lo = sorted[Math.floor(sorted.length * 0.02)]
    const hi = sorted[Math.floor(sorted.length * 0.98)]
    const pad = (hi - lo) * 0.1 || 5
    return [Math.floor(lo - pad), Math.ceil(hi + pad)]
  }, [chartData, selIds])

  // ── helpers ─────────────────────────────────────────────────────────────────
  const toggleFav = fid => setFavIds(prev => {
    const next = new Set(prev)
    next.has(fid) ? next.delete(fid) : next.add(fid)
    try { localStorage.setItem('prosight_favs', JSON.stringify([...next])) } catch {}
    return next
  })
  const displayCards = useMemo(() => {
    let cards = activeTab === 'favs' ? seriesCards.filter(c => favIds.has(c.full_id)) : seriesCards
    // Direction filter: use anomaly detector output for rEnd (today_rows)
    // todayAlertDir is 'drop'|'spike'|null — set only if the series is in today_rows[rEnd]
    if (F.dir !== 'all') {
      cards = cards.filter(c => c.todayAlertDir === F.dir)
    }
    if (showTop5) cards = cards.slice(0, 5)
    // Pin the one series whose "View card" button was clicked
    if (focusedId) {
      const visible = new Set(cards.map(c => c.full_id))
      if (!visible.has(focusedId)) {
        const pinned = allSeriesCards.find(c => c.full_id === focusedId)
        if (pinned) return [{ ...pinned, pinnedByChart: true }, ...cards]
      }
    }
    return cards
  }, [seriesCards, activeTab, favIds, showTop5, focusedId, allSeriesCards, F.dir])

  // filtered cards for search in cards panel
  const visibleCards = useMemo(() => {
    if (!cardSearch) return displayCards
    const q = cardSearch.toLowerCase()
    return displayCards.filter(c =>
      seriesLabel(c.dims, c.level).toLowerCase().includes(q) ||
      lvlS(c.level).toLowerCase().includes(q)
    )
  }, [displayCards, cardSearch])

  const colorOf   = fid => COLORS[selIds.indexOf(fid) % COLORS.length]
  const infoOf    = fid => allSeries.find(x => x.fid === fid) ?? { label: fid, level: '' }
  const togSeries = fid => setSel(ids =>
    ids.includes(fid) ? ids.filter(x => x !== fid) : [...ids, fid]
  )
  useEffect(() => {
    if (!focusedId) return
    const el = document.getElementById('card-' + focusedId.replace(/[^a-zA-Z0-9_-]/g,'_'))
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
    const t = setTimeout(() => setFocused(null), 2500)
    return () => clearTimeout(t)
  }, [focusedId])
  const addFiltered = () => {
    const ids = [...new Set(periodRows.map(r => r.full_id))].slice(0, 10)
    setSel(prev => [...new Set([...prev, ...ids])].slice(0, 10))
  }
  const generateSummary = async () => {
    const key = OPENAI_KEY
    if (!key) { setSumErr('Add VITE_OPENAI_API_KEY=sk-... to prosight-ui/.env and restart'); return }
    setSumLoad(true); setSumErr('')
    try {
      const ctx  = buildFullSummaryCtx(displayCards, allDatesInRange, rStart, rEnd, stats, ts)
      const text = await callOpenAI(key, ctx)
      setSummary(parseSummaryResponse(text))
    } catch (e) { setSumErr('OpenAI error: ' + e.message) }
    finally { setSumLoad(false) }
  }

    const preset = days => {
    if (!data) return
    const all = data.dates; setRE(all[all.length-1]); setRS(days === 0 ? all[0] : all[Math.max(0, all.length-days)])
  }

  // ── anomaly dot renderer (triangles) ────────────────────────────────────────
  // ▼ red = drop, ▲ amber = spike — semantic colours always, not series colour
  const makeDot = (i) => (props) => {
    const { cx, cy, payload } = props
    const dir = payload[`dr${i}`]
    if (!dir) return <g />
    const fill  = dir === 'drop' ? '#dc2626' : '#f59e0b'
    const outer = dir === 'drop' ? '#7f1d1d' : '#92400e'
    const s = 6
    if (dir === 'drop')
      return <polygon key={`d${cx}${cy}`} points={`${cx},${cy+s} ${cx-s},${cy-s+2} ${cx+s},${cy-s+2}`} fill={fill} stroke={outer} strokeWidth={0.8} />
    return <polygon key={`u${cx}${cy}`} points={`${cx},${cy-s} ${cx-s},${cy+s-2} ${cx+s},${cy+s-2}`} fill={fill} stroke={outer} strokeWidth={0.8} />
  }

  // ── early states ─────────────────────────────────────────────────────────────
  if (error) return (
    <div style={{height:'100%',display:'flex',alignItems:'center',justifyContent:'center',textAlign:'center',padding:32}}>
      <div>
        <p style={{fontSize:13,color:'#374151',marginBottom:6}}>Could not load data</p>
        <p style={{fontFamily:'monospace',fontSize:11,color:'#6b7280',marginBottom:8}}>{error}</p>
        <p style={{fontSize:11}}>Run <code>python src/generate_news_report.py</code></p>
      </div>
    </div>
  )
  if (!data) return <div style={{height:'100%',display:'flex',alignItems:'center',justifyContent:'center',fontSize:13,color:'#9ca3af'}}>Loading…</div>

  const S = { fontSize:11, fontFamily:"'Inter',sans-serif" }

  // ── render ───────────────────────────────────────────────────────────────────
  return (
    <div style={{...S, display:'flex', height:'100%', overflow:'hidden', background:'#f3f4f6'}}>

      {/* ═══════════ SIDEBAR ═══════════════════════════════════════════════ */}
      <aside style={{width:188,flexShrink:0,background:'#fff',borderRight:'2px solid #d1d5db',overflowY:'auto',display:'flex',flexDirection:'column'}}>
        <div style={{background:'#111827',padding:'9px 12px'}}>
          <span style={{color:'#fff',fontWeight:700,fontSize:12,letterSpacing:2}}>PROSIGHT</span>
        </div>

        <FS title="Period">
          <div style={{display:'flex',gap:4,marginBottom:7,flexWrap:'wrap'}}>
            {[['All',0],['30d',30],['14d',14],['7d',7]].map(([l,d]) => (
              <button key={l} onClick={() => preset(d)} style={{fontSize:10,padding:'2px 8px',border:'1px solid #d1d5db',borderRadius:4,background:'#f9fafb',cursor:'pointer'}}>{l}</button>
            ))}
          </div>
          <L>From</L>
          <Sel value={rStart} opts={data.dates} onChange={setRS} />
          <L>To</L>
          <Sel value={rEnd} opts={data.dates} onChange={setRE} />
          <p style={{fontSize:9,color:'#9ca3af',marginTop:4}}>{data.dates.filter(d=>d>=rStart&&d<=rEnd).length} days selected</p>
        </FS>

        <FS title="Direction">
          {[['all','All on '+rEnd],['drop','↓  Drops today'],['spike','↑  Spikes today']].map(([v,l]) => (
            <Rad key={v} label={l} checked={F.dir===v} onChange={() => sf('dir',v)} />
          ))}
        </FS>

        <FS title="Score">
          {[[0,'All'],[1.5,'≥ 1.5'],[2,'≥ 2.0'],[2.5,'≥ 2.5']].map(([v,l]) => (
            <Rad key={v} label={l} checked={F.minScore===v} onChange={() => sf('minScore',Number(v))} />
          ))}
        </FS>

        <FS title="Level">
          {[['L0_total','L0 — Total'],['L1_single','L1 — Single'],['L2_pair','L2 — Pair'],['L3_full','L3 — Full']].map(([lv,l]) => (
            <Chk key={lv} label={l} checked={F.levels.has(lv)} onChange={() => tlv(lv)} />
          ))}
        </FS>

        <FS title="Business unit">
          {[['','All'],['Pharmacy','Pharmacy'],['Labs','Labs']].map(([v,l]) => (
            <Rad key={v} label={l} checked={F.bu===v} onChange={() => sf('bu',v)} />
          ))}
        </FS>

        <FS title="Quality">
          <Chk label="Qualified only" checked={F.qualifiedOnly} onChange={() => sf('qualifiedOnly',!F.qualifiedOnly)} />
          <p style={{fontSize:9,color:'#9ca3af',marginTop:3,lineHeight:1.4}}>Uncheck to show series with high prediction error</p>
        </FS>
      </aside>

      {/* ═══════════ MAIN ═══════════════════════════════════════════════════ */}
      <div style={{flex:1,minWidth:0,display:'flex',flexDirection:'column',height:'100%',overflow:'hidden'}}>

        {/* ── CHART PANEL ─────────────────────────────────────────────────── */}
        <div style={{flex: fullscreen==='cards' ? '0 0 0%' : fullscreen==='chart' ? '1 1 100%' : '0 0 50%', display: fullscreen==='cards' ? 'none' : 'flex', flexDirection:'column',background:'#fff',overflow:'hidden',transition:'flex .2s'}}>

          {/* chart header */}
          <div style={{flexShrink:0,padding:'6px 14px',borderBottom:'1px solid #e5e7eb',background:'#f9fafb',display:'flex',alignItems:'center',gap:10}}>
            <span style={{fontSize:10,fontWeight:700,textTransform:'uppercase',letterSpacing:2,color:'#374151'}}>Chart view</span>
<span style={{fontSize:10,color:'#9ca3af'}}>{mmdd(rStart)} → {mmdd(rEnd)} · {selIds.length} series · actual (solid) vs predicted (dashed) + band</span>
  {/* raw values mode — always shows actual vs predicted */}
            <button onClick={() => setFS(f => f==='chart' ? 'none' : 'chart')}
              title={fullscreen==='chart' ? 'Restore split view' : 'Fullscreen chart'}
              style={{marginLeft:'auto',fontSize:12,padding:'2px 7px',border:'1px solid #d1d5db',borderRadius:4,cursor:'pointer',background:fullscreen==='chart'?'#1d4ed8':'#f9fafb',color:fullscreen==='chart'?'#fff':'#374151'}}>
              {fullscreen==='chart' ? '⊠' : '⛶'}
            </button>
            {/* legend */}
            <div style={{display:'flex',gap:8,alignItems:'center',fontSize:9,color:'#6b7280',marginLeft:8,borderLeft:'1px solid #e5e7eb',paddingLeft:8}}>
              <span style={{color:'#dc2626',fontWeight:700}}>▼ drop</span>
              <span style={{color:'#f59e0b',fontWeight:700}}>▲ spike</span>
              <span style={{color:'#93c5fd'}}>━ band</span>
              <span style={{borderTop:'2px dashed #9ca3af',width:14,display:'inline-block'}} />
              <span>predicted</span>
              <span style={{color:'#111827',fontWeight:700}}>│ today</span>
            </div>
          </div>

          {/* series selector */}
          <div style={{flexShrink:0,padding:'6px 14px',borderBottom:'1px solid #f3f4f6',display:'flex',alignItems:'center',gap:8,flexWrap:'wrap'}} ref={picRef}>
            <div style={{position:'relative'}}>
              <button onClick={() => { setPick(o => !o); setSrch('') }}
                style={{fontSize:11,padding:'3px 10px',border:'1px solid #d1d5db',borderRadius:5,background:'#fff',cursor:'pointer',display:'flex',alignItems:'center',gap:5}}>
                ＋ Select {picker ? '▲' : '▼'}
              </button>
              {picker && (
                <div style={{position:'absolute',top:'100%',left:0,zIndex:50,marginTop:4,background:'#fff',border:'1px solid #d1d5db',borderRadius:8,boxShadow:'0 8px 24px rgba(0,0,0,0.12)',width:300}}>
                  <div style={{padding:8,borderBottom:'1px solid #f3f4f6'}}>
                    <input autoFocus value={search} onChange={e => setSrch(e.target.value)}
                      placeholder="Search series…"
                      style={{width:'100%',fontSize:11,padding:'4px 8px',border:'1px solid #d1d5db',borderRadius:4,outline:'none',boxSizing:'border-box'}} />
                  </div>
                  <div style={{maxHeight:240,overflowY:'auto'}}>
                    {searched.map(s => (
                      <label key={s.fid} style={{display:'flex',alignItems:'flex-start',gap:8,padding:'6px 12px',cursor:'pointer',borderBottom:'1px solid #f9fafb',background:selIds.includes(s.fid)?'#eff6ff':'transparent'}}>
                        <input type="checkbox" style={{marginTop:2,width:12,height:12,accentColor:'#2563eb',flexShrink:0}}
                          checked={selIds.includes(s.fid)} onChange={() => togSeries(s.fid)} />
                        <div style={{minWidth:0}}>
                          <span style={{fontSize:9,background:'#e5e7eb',color:'#374151',padding:'1px 5px',borderRadius:3,fontFamily:'monospace',marginRight:4}}>{lvlS(s.level)}</span>
                          {selIds.includes(s.fid) && <span style={{width:8,height:8,borderRadius:'50%',background:colorOf(s.fid),display:'inline-block',marginRight:4}} />}
                          <span style={{fontSize:11,color:'#374151',wordBreak:'break-word'}}>{s.label}</span>
                        </div>
                      </label>
                    ))}
                  </div>
                  <div style={{padding:8,borderTop:'1px solid #f3f4f6',display:'flex',gap:6}}>
                    <button onClick={addFiltered} style={{flex:1,fontSize:10,padding:'5px',border:'1px solid #d1d5db',borderRadius:4,cursor:'pointer',background:'#f9fafb'}}>
                      Add filtered ({new Set(periodRows.map(r=>r.full_id)).size})
                    </button>
                    <button onClick={() => setSel([])} style={{flex:1,fontSize:10,padding:'5px',border:'1px solid #fca5a5',borderRadius:4,cursor:'pointer',background:'#fff7f7',color:'#dc2626'}}>
                      Clear all
                    </button>
                  </div>
                </div>
              )}
            </div>

            {selIds.length === 0
              ? <span style={{fontSize:11,color:'#9ca3af',fontStyle:'italic'}}>No series selected — use the picker or "Add filtered"</span>
              : <>
                {selIds.map(fid => {
                  const { label, level } = infoOf(fid); const c = colorOf(fid)
                  return (
                    <span key={fid} style={{display:'inline-flex',alignItems:'center',gap:4,fontSize:10,padding:'2px 8px',borderRadius:99,border:`1px solid ${c}`,color:c,background:`${c}15`,maxWidth:240}}>
                      <span style={{width:6,height:6,borderRadius:'50%',background:c,flexShrink:0}} />
                      <span style={{fontSize:9,opacity:.7,fontFamily:'monospace'}}>{lvlS(level)}</span>
                      <span style={{overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{label}</span>
                      <button title="View card" onClick={() => {
                          setFocused(fid)
                          // small delay so pinned card can render first
                          setTimeout(() => {
                            const id = 'card-'+fid.replace(/[^a-zA-Z0-9_-]/g,'_')
                            document.getElementById(id)?.scrollIntoView({behavior:'smooth',block:'start'})
                          }, 60)
                        }} style={{fontSize:9,padding:'1px 5px',border:`1px solid ${c}`,borderRadius:3,cursor:'pointer',background:'transparent',color:c,fontWeight:600,opacity:.8}}>card ↓</button>
                      <button onClick={() => togSeries(fid)} style={{border:'none',background:'none',cursor:'pointer',color:c,padding:0,fontSize:13,opacity:.5}}>×</button>
                    </span>
                  )
                })}
                <button onClick={() => setSel([])} style={{marginLeft:'auto',fontSize:10,padding:'2px 8px',border:'1px solid #fca5a5',borderRadius:4,background:'#fff7f7',color:'#dc2626',cursor:'pointer'}}>Clear all</button>
              </>
            }
          </div>

          {/* chart */}
          <div style={{flex:1,minHeight:0,padding:'8px 14px 4px'}}>
            {selIds.length === 0
              ? <div style={{height:'100%',display:'flex',flexDirection:'column',alignItems:'center',justifyContent:'center',gap:8,color:'#9ca3af'}}>
                  <span style={{fontSize:28}}>📈</span><span style={{fontSize:13}}>Select series above</span>
                </div>
              : <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={chartData} margin={{top:4,right:14,left:0,bottom:0}}>
                    <CartesianGrid stroke="#f0eee9" strokeDasharray="2 4" vertical={false} />
                    <XAxis dataKey="date" tick={{fontSize:9,fill:'#9ca3af'}} stroke="none" interval="preserveStartEnd" minTickGap={24} />
                    <YAxis tick={{fontSize:9,fill:'#9ca3af'}} stroke="none" width={38}
                      domain={yDomain}
                      tickFormatter={abbr} />
                    {/* today marker */}
                    {rEnd && chartData.some(pt => pt.date === mmdd(rEnd)) && (
                      <ReferenceLine x={mmdd(rEnd)} stroke="#111827" strokeWidth={1.5}
                        label={{value:'today', position:'insideTopRight', fontSize:8, fill:'#111827', fontWeight:600}} />
                    )}

                    {/* bands — always shown, per series */}
                    {selIds.map((fid, i) => [
                      <Area key={`lo${i}`} type="monotone" dataKey={`lo${i}`} fill="transparent" stroke="none" stackId={`b${i}`} isAnimationActive={false} legendType="none" />,
                      <Area key={`bw${i}`} type="monotone" dataKey={`bw${i}`} fill={COLORS[i%COLORS.length]} fillOpacity={0.12} stroke={COLORS[i%COLORS.length]} strokeWidth={0.5} strokeOpacity={0.35} strokeDasharray="3 2" stackId={`b${i}`} isAnimationActive={false} legendType="none" />,
                    ])}

                    {/* predicted lines — always shown, dashed, 60% opacity */}
                    {selIds.map((fid, i) => (
                      <Line key={`p${i}`} type="monotone" dataKey={`p${i}`}
                        stroke={COLORS[i%COLORS.length]} strokeWidth={1.5} strokeDasharray="5 3" strokeOpacity={0.6}
                        dot={false} legendType="none" isAnimationActive={false} />
                    ))}

                    {/* actual lines with triangle anomaly dots */}
                    {selIds.map((fid, i) => (
                      <Line key={`a${i}`} type="monotone" dataKey={`a${i}`}
                        stroke={COLORS[i%COLORS.length]} strokeWidth={1.8}
                        dot={makeDot(i)}
                        activeDot={{r:4,stroke:'#fff',strokeWidth:1}}
                        name={infoOf(fid).label} isAnimationActive={false} />
                    ))}

                    <Tooltip
                      content={(props) => (
                        <ChartTooltip {...props} selIds={selIds} ts={ts} infoOf={infoOf} />
                      )}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
            }
          </div>
        </div>

        {/* ━━━━━━━━━ DIVIDER ━━━━━━━━━ */}
        {fullscreen === 'none' && <div style={{height:5,flexShrink:0,background:'#4b5563',borderTop:'1px solid #374151',borderBottom:'1px solid #374151'}} />}

        {/* ── BOTTOM PANEL ─────────────────────────────────────────────── */}
        <div style={{flex: fullscreen==='chart' ? '0 0 0%' : 1, display: fullscreen==='chart' ? 'none' : 'flex', flexDirection:'column',background:'#f9fafb',minHeight:0}}>

          {/* header */}
          <div style={{flexShrink:0,padding:'6px 14px',background:'#e5e7eb',borderBottom:'1px solid #d1d5db',display:'flex',alignItems:'center',gap:10,flexWrap:'wrap'}}>
            {/* tabs: all / favs */}
            <div style={{display:'flex',gap:0,border:'1px solid #d1d5db',borderRadius:5,overflow:'hidden'}}>
              {[['all',`All (${displayCards.length})`],['favs',`★ Favs (${favIds.size})`]].map(([v,l]) => (
                <button key={v} onClick={() => setActiveTab(v)}
                  style={{fontSize:10,padding:'3px 10px',border:'none',cursor:'pointer',background:activeTab===v?'#1d4ed8':'#fff',color:activeTab===v?'#fff':'#374151',fontWeight:activeTab===v?600:400}}>
                  {l}
                </button>
              ))}
            </div>

            {/* view toggle */}
            <div style={{display:'flex',gap:0,border:'1px solid #d1d5db',borderRadius:5,overflow:'hidden'}}>
              {[['cards','Anomalies'],['attention','Drivers']].map(([v,l]) => (
                <button key={v} onClick={() => setView(v)}
                  style={{fontSize:10,padding:'3px 10px',border:'none',cursor:'pointer',background:view===v?'#374151':'#fff',color:view===v?'#fff':'#374151',fontWeight:view===v?600:400}}>
                  {l}
                </button>
              ))}
            </div>

            {/* top 5 + count */}
            <button onClick={() => setShowTop5(t => !t)}
              style={{fontSize:10,padding:'3px 10px',border:'1px solid #d1d5db',borderRadius:5,cursor:'pointer',background:showTop5?'#fef3c7':'#fff',color:showTop5?'#92400e':'#374151',fontWeight:showTop5?600:400}}>
              Top 5
            </button>
            <span style={{fontSize:10,color:'#6b7280'}}>{visibleCards.length}{cardSearch ? ` of ${displayCards.length}` : ''} series</span>
            <span style={{fontSize:10,color:'#6b7280'}}>{rStart === rEnd ? rStart : `${rStart} → ${rEnd}`}</span>

            {view === 'cards' && (
              <select value={sortBy} onChange={e => setSort(e.target.value)}
                style={{fontSize:10,padding:'2px 6px',border:'1px solid #d1d5db',borderRadius:4,background:'#fff'}}>
                <option value="today">Sort: Today's drop</option>
                <option value="magnitude">Sort: Latest alert</option>
                <option value="score">Sort: Score</option>
                <option value="long_term">Sort: Long-term</option>
              </select>
            )}
            {/* card search */}
            <div style={{display:'flex',alignItems:'center',gap:4,marginLeft:'auto',border:'1px solid #d1d5db',borderRadius:5,background:'#fff',padding:'1px 6px'}}>
              <span style={{fontSize:10,color:'#9ca3af'}}>🔍</span>
              <input value={cardSearch} onChange={e => setCardSrch(e.target.value)}
                placeholder="Search cards…"
                style={{fontSize:10,border:'none',outline:'none',width:120,background:'transparent',color:'#374151'}} />
              {cardSearch && <button onClick={() => setCardSrch('')} style={{fontSize:11,border:'none',background:'none',cursor:'pointer',color:'#9ca3af',padding:0}}>✕</button>}
            </div>
            <button onClick={() => setFS(f => f==='cards' ? 'none' : 'cards')}
              title={fullscreen==='cards' ? 'Restore split view' : 'Fullscreen cards'}
              style={{fontSize:12,padding:'2px 7px',border:'1px solid #d1d5db',borderRadius:4,cursor:'pointer',background:fullscreen==='cards'?'#1d4ed8':'#f9fafb',color:fullscreen==='cards'?'#fff':'#374151'}}>
              {fullscreen==='cards' ? '⊠' : '⛶'}
            </button>
          </div>

          {/* today + period stats — two rows so numbers are unambiguous */}
          <div style={{flexShrink:0,background:'#fff',borderBottom:'2px solid #e5e7eb'}}>

            {/* TODAY row — from anomaly detector output for rEnd */}
            <div style={{padding:'4px 14px',background:'#f0fdf4',borderBottom:'1px solid #dcfce7',display:'flex',alignItems:'center',gap:14,flexWrap:'wrap'}}>
              <span style={{fontSize:9,fontWeight:700,textTransform:'uppercase',letterSpacing:1.5,color:'#15803d',flexShrink:0}}>
                TODAY · {rEnd}
              </span>
              <Sttt label="↓ Drops"   value={todayStats.drops}  color="#dc2626" small />
              <Sttt label="↑ Spikes"  value={todayStats.spikes} color="#f59e0b" small />
              <Sttt label="Anomalies" value={todayStats.total}  small />
              <span style={{fontSize:10,color:'#6b7280'}}>
                showing <b style={{color:'#374151'}}>{displayCards.length}</b> of {seriesCards.length} series
                {F.dir !== 'all' ? ` · ${F.dir}s today only` : ''}
              </span>
            </div>

            {/* PERIOD row — totals across selected date range */}
            {stats && (
              <div style={{padding:'4px 14px',display:'flex',alignItems:'center',gap:14,flexWrap:'wrap'}}>
                <span style={{fontSize:9,fontWeight:700,textTransform:'uppercase',letterSpacing:1.5,color:'#6b7280',flexShrink:0}}>
                  PERIOD · {rStart}→{rEnd}
                </span>
                <Sttt label="Alerts"   value={stats.total}   small />
                <Sttt label="↓ Drops"  value={stats.drops}   color="#dc2626" small />
                <Sttt label="↑ Spikes" value={stats.spikes}  color="#f59e0b" small />
                <Sttt label="Series"   value={stats.uSeries} small />
                <Sttt label="Days"     value={`${stats.alertDays}/${stats.rangeLen}`} small />
                {stats.worst && <span style={{fontSize:10,color:'#6b7280'}}>Worst: <b style={{color:'#374151'}}>{stats.worst.date}</b> ({stats.worst.count})</span>}
              </div>
            )}
          </div>

          {/* AI summary — Today + Long-term */}
          <div style={{flexShrink:0,background:'#f0f9ff',borderBottom:'2px solid #bae6fd'}}>
            <div style={{padding:'6px 14px',display:'flex',alignItems:'center',gap:10,borderBottom:'1px solid #bae6fd'}}>
              <button onClick={generateSummary} disabled={sumLoading}
                style={{fontSize:10,padding:'4px 12px',border:'none',borderRadius:5,cursor:'pointer',background:'#0369a1',color:'#fff',fontWeight:600,flexShrink:0}}>
                {sumLoading ? '⏳ Analysing…' : '✦ Generate briefing'}
              </button>
              <span style={{fontSize:10,color:'#0369a1'}}>
                Sends all {displayCards.length} series to gpt-4o-mini → today's news + long-term pattern
              </span>
              {(summary.today||summary.longTerm) && (
                <button onClick={() => setSummary({today:'',longTerm:''})}
                  style={{marginLeft:'auto',fontSize:10,color:'#0369a1',border:'none',background:'none',cursor:'pointer'}}>✕</button>
              )}
            </div>
            {sumError && <div style={{padding:'6px 14px',fontSize:11,color:'#dc2626'}}>{sumError}</div>}
            {(summary.today||summary.longTerm) && (
              <div style={{display:'grid',gridTemplateColumns:'1fr 1fr'}}>
                <div style={{padding:'10px 14px',borderRight:'1px solid #bae6fd'}}>
                  <div style={{fontSize:9,fontWeight:700,textTransform:'uppercase',letterSpacing:1.5,color:'#0369a1',marginBottom:6}}>TODAY · {rEnd}</div>
                  <p style={{fontSize:11,color:'#0c4a6e',lineHeight:1.7,margin:0}}>{summary.today}</p>
                </div>
                <div style={{padding:'10px 14px'}}>
                  <div style={{fontSize:9,fontWeight:700,textTransform:'uppercase',letterSpacing:1.5,color:'#0369a1',marginBottom:6}}>LONG-TERM · {rStart} → {rEnd}</div>
                  <p style={{fontSize:11,color:'#0c4a6e',lineHeight:1.7,margin:0}}>{summary.longTerm||<span style={{color:'#9ca3af',fontStyle:'italic'}}>see today's briefing above</span>}</p>
                </div>
              </div>
            )}
            {!summary.today && !summary.longTerm && !sumLoading && !sumError && (
              <div style={{padding:'7px 14px',fontSize:10,color:'#9ca3af',fontStyle:'italic'}}>
                Click to generate a plain-English briefing for today and the full period.
              </div>
            )}
          </div>

                    {/* scrollable content */}
          <div style={{flex:1,minHeight:0,overflowY:'auto',padding:'12px 14px'}}>
            {view === 'attention'
              ? <AttentionView data={data?.feature_importance ?? {}} attentionData={attentionData} />
              : periodRows.length === 0
                ? <div style={{textAlign:'center',color:'#9ca3af',fontSize:13,paddingTop:48}}>No anomalies match filters.</div>
                : <div style={{display:'flex',flexDirection:'column',gap:8}}>
                    {visibleCards.map(card => <SeriesCard key={card.full_id} card={card} allSeries={allSeries} allDatesInRange={allDatesInRange} ts={ts} selIds={selIds} onAddToChart={() => togSeries(card.full_id)} isFav={favIds.has(card.full_id)} onToggleFav={() => toggleFav(card.full_id)} focused={focusedId === card.full_id} pinned={!!card.pinnedByChart} rEnd={rEnd} />)}
                  </div>
            }
          </div>
        </div>
      </div>
    </div>
  )
}

// ═══ Impact breakdown — parent Δ then each child Δ + % ══════════════════════════
function ImpactBreakdown({ parentLabel, parentDelta, parentPct, childDeltas, date }) {
  if (!parentDelta && !childDeltas.length) return null
  const isDrop    = parentDelta < 0
  const pColor    = isDrop ? '#dc2626' : '#f59e0b'
  const accounted = childDeltas.reduce((s, c) => s + c.delta, 0)
  const gap       = parentDelta - accounted

  return (
    <div style={{borderTop:'1px solid #f3f4f6',padding:'7px 12px',background:'#f8f9ff'}}>
      <div style={{fontSize:9,textTransform:'uppercase',letterSpacing:1,color:'#6b7280',marginBottom:7,fontWeight:700}}>
        Impact breakdown · {date}
      </div>

      {/* parent row */}
      <div style={{display:'flex',alignItems:'center',gap:8,marginBottom:5,padding:'4px 6px',background:'#fff',borderRadius:4,border:'1px solid #e5e7eb'}}>
        <span style={{fontWeight:700,color:pColor,fontSize:13,flexShrink:0}}>{isDrop ? '↓' : '↑'}</span>
        <span style={{fontSize:10,fontFamily:'monospace',color:'#374151',flex:1,minWidth:0,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{parentLabel}</span>
        <span style={{fontSize:11,fontFamily:'monospace',fontWeight:700,color:pColor,flexShrink:0}}>{fmt(parentDelta)}</span>
        <span style={{fontSize:10,color:pColor,flexShrink:0}}>({parentPct >= 0 ? '+' : ''}{parentPct?.toFixed(1)}%)</span>
      </div>

      {/* child rows */}
      {childDeltas.slice(0, 6).map((c, i) => {
        const isLast = i === Math.min(childDeltas.length, 6) - 1 && Math.abs(gap) < Math.abs(parentDelta) * 0.05
        const cColor = c.direction === 'drop' ? '#dc2626' : c.direction === 'spike' ? '#f59e0b' : '#9ca3af'
        const barW   = Math.min(100, Math.abs(c.pct))
        return (
          <div key={c.label} style={{display:'flex',alignItems:'center',gap:6,marginBottom:3,paddingLeft:12}}>
            <span style={{color:'#9ca3af',fontSize:10,flexShrink:0}}>{isLast ? '└─' : '├─'}</span>
            <span style={{fontSize:9,background:'#e5e7eb',color:'#4b5563',padding:'1px 4px',borderRadius:3,fontFamily:'monospace',flexShrink:0}}>{lvlS(c.level)}</span>
            <span style={{fontSize:10,fontFamily:'monospace',color:'#374151',flex:1,minWidth:0,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{c.label}</span>
            {c.isAnom && <span style={{fontSize:9,color:'#fff',background:cColor,padding:'0 4px',borderRadius:3,flexShrink:0}}>●</span>}
            <span style={{fontSize:10,fontFamily:'monospace',fontWeight:600,color:cColor,flexShrink:0}}>{fmt(c.delta)}</span>
            {/* percentage bar */}
            <div style={{width:48,flexShrink:0}}>
              <div style={{height:4,background:'#f3f4f6',borderRadius:2,overflow:'hidden'}}>
                <div style={{height:'100%',width:`${barW}%`,background:cColor,opacity:0.7,borderRadius:2}} />
              </div>
              <span style={{fontSize:8,color:cColor,display:'block',textAlign:'right'}}>{c.pct >= 0 ? '+' : ''}{c.pct.toFixed(0)}%</span>
            </div>
          </div>
        )
      })}

      {/* gap / unaccounted */}
      {childDeltas.length > 0 && Math.abs(gap) > Math.abs(parentDelta) * 0.05 && (
        <div style={{paddingLeft:12,marginTop:2,fontSize:9,color:'#9ca3af',display:'flex',gap:6,alignItems:'center'}}>
          <span>└─</span>
          <span>Other / unaccounted: <span style={{fontFamily:'monospace',color:'#6b7280'}}>{fmt(gap)}</span> orders ({(gap/parentDelta*100).toFixed(0)}%)</span>
        </div>
      )}
      {childDeltas.length === 0 && (
        <div style={{paddingLeft:12,fontSize:10,color:'#9ca3af'}}>No child data available for this date</div>
      )}
    </div>
  )
}

// ═══ Driver / Feature importance view ════════════════════════════════════════
// Shows TFT 4-tab view if feature_importance exists in JSON (requires updated evaluate.py).
// Falls back to WoW-based driver analysis if not — always shows useful content.
function AttentionView({ data: impData, attentionData }) {
  const [tab, setTab] = useState('encoder')

  // Check if real TFT importance data exists
  const hasTFT = impData && Object.keys(impData).length > 0 &&
    Object.values(impData).some(imp =>
      Object.keys(imp.encoder || {}).length > 0 ||
      Object.keys(imp.decoder || {}).length > 0 ||
      (imp.attention_lags || []).length > 0
    )

  // ── FALLBACK: WoW-based driver analysis (always available) ────────────────
  if (!hasTFT) {
    const d = attentionData || []
    if (!d.length) return (
      <div style={{textAlign:'center',color:'#9ca3af',fontSize:13,paddingTop:48}}>
        No driver data. Run evaluate.py to generate feature importance.
      </div>
    )
    const topFeat  = d[0]
    const topDrop  = [...d].sort((a,b) => b.drops - a.drops)[0]
    const topSpike = [...d].sort((a,b) => b.spikes - a.spikes)[0]
    return (
      <div style={{maxWidth:640}}>
        <div style={{background:'#fef3c7',border:'1px solid #f59e0b',borderRadius:6,padding:'8px 12px',marginBottom:14,fontSize:10,color:'#92400e'}}>
          ⓘ Showing WoW-based driver analysis. Run the updated <code>evaluate.py</code> to unlock TFT encoder/decoder/attention importance.
        </div>

        {/* summary */}
        <div style={{background:'#f0f9ff',border:'1px solid #bae6fd',borderRadius:6,padding:'10px 14px',marginBottom:16}}>
          <div style={{fontSize:10,fontWeight:700,textTransform:'uppercase',letterSpacing:1,color:'#0369a1',marginBottom:8}}>Key insights</div>
          <ul style={{margin:0,padding:'0 0 0 14px',lineHeight:1.8}}>
            <li style={{fontSize:11,color:'#0c4a6e'}}>
              <strong>{topFeat?.cleanName}</strong> is the most frequent driver — {topFeat?.mentions} anomalies, avg WoW change {topFeat?.avgPct >= 0 ? '+' : ''}{topFeat?.avgPct?.toFixed(0)}%.
            </li>
            {topDrop?.drops > 0 && <li style={{fontSize:11,color:'#0c4a6e'}}>Drops mainly driven by <strong>{topDrop.cleanName}</strong> ({topDrop.drops}↓ of {topDrop.drops+topDrop.spikes} total).</li>}
            {topSpike?.spikes > 0 && topSpike.feature !== topDrop?.feature && <li style={{fontSize:11,color:'#0c4a6e'}}>Spikes mainly driven by <strong>{topSpike.cleanName}</strong> ({topSpike.spikes}↑).</li>}
            <li style={{fontSize:11,color:'#0c4a6e'}}>Note: a feature showing positive WoW change (e.g. returns up) can still drive a <em>drop</em> in net orders.</li>
          </ul>
        </div>

        {/* table */}
        <div style={{display:'grid',gridTemplateColumns:'1fr 80px 100px 120px',gap:8,padding:'4px 0 6px',borderBottom:'2px solid #e5e7eb',marginBottom:8}}>
          {['Feature','Avg Δ','Occurrences','Correlates with'].map(h => (
            <span key={h} style={{fontSize:9,textTransform:'uppercase',letterSpacing:1,color:'#9ca3af',fontWeight:700}}>{h}</span>
          ))}
        </div>
        {d.map(f => {
          const total = f.drops + f.spikes
          const dominant = f.drops > f.spikes*1.5 ? 'drop' : f.spikes > f.drops*1.5 ? 'spike' : 'mixed'
          const domColor = {drop:'#dc2626',spike:'#f59e0b',mixed:'#d97706'}[dominant]
          return (
            <div key={f.feature} style={{display:'grid',gridTemplateColumns:'1fr 80px 100px 120px',gap:8,alignItems:'center',padding:'8px 0',borderBottom:'1px solid #f3f4f6'}}>
              <div>
                <div style={{fontWeight:600,fontSize:11,color:'#111827',marginBottom:4}}>{f.cleanName}</div>
                <div style={{height:6,background:'#e5e7eb',borderRadius:3,overflow:'hidden'}}>
                  <div style={{height:'100%',width:`${f.barPct}%`,background:'#2563eb',borderRadius:3}} />
                </div>
              </div>
              <div>
                <span style={{fontSize:12,fontFamily:'monospace',fontWeight:700,color:f.avgPct>=0?'#16a34a':'#dc2626'}}>{f.avgPct>=0?'+':''}{f.avgPct.toFixed(0)}%</span>
                <div style={{fontSize:9,color:'#9ca3af',marginTop:1}}>avg WoW Δ</div>
              </div>
              <div>
                <span style={{fontSize:12,fontFamily:'monospace',fontWeight:700,color:'#374151'}}>{f.mentions}×</span>
                {total > 0 && <div style={{fontSize:9,color:'#9ca3af',marginTop:1}}>{f.drops}↓ {f.spikes}↑</div>}
              </div>
              <div>
                <div style={{fontSize:10,fontWeight:600,color:domColor,marginBottom:3}}>{dominant==='drop'?'↓ Drops':dominant==='spike'?'↑ Spikes':'Mixed'}</div>
                {total > 0 && (
                  <div style={{display:'flex',height:6,borderRadius:3,overflow:'hidden'}}>
                    <div style={{width:`${total?f.drops/total*100:50}%`,background:'#fca5a5',borderRadius:'3px 0 0 3px'}} />
                    <div style={{width:`${total?f.spikes/total*100:50}%`,background:'#86efac',borderRadius:'0 3px 3px 0'}} />
                  </div>
                )}
              </div>
            </div>
          )
        })}
        <div style={{marginTop:14,fontSize:9,color:'#9ca3af',lineHeight:1.6}}>
          Avg Δ = avg WoW change in this feature when it drove an anomaly. Positive can still drive a drop (e.g. high returns).
        </div>
      </div>
    )
  }

  // ── TFT 4-tab view (requires updated evaluate.py + feature_importance in JSON) ──
  const TABS = [
    { key:'encoder', label:'Past covariates',   desc:'Which input features the model watched when building its LSTM state. High weight = this feature drove predictions.',   color:'#2563eb' },
    { key:'decoder', label:'Calendar features', desc:'Which future/calendar covariates shaped the forecast curve. High weight = strong calendar seasonality effect.',       color:'#7c3aed' },
    { key:'static',  label:'Static properties', desc:'Which group properties helped the model specialise per series (e.g. which level, which BU).',                        color:'#0891b2' },
    { key:'attn',    label:'Temporal attention', desc:'Which past time steps the transformer attended to. A spike at lag 7 means the model learnt weekly seasonality.',     color:'#d97706' },
  ]

  const aggType = (type) => {
    const acc = {}
    Object.values(impData || {}).forEach(imp => {
      Object.entries(imp[type] || {}).forEach(([k,v]) => { acc[k] = (acc[k]||0) + v })
    })
    const n = Object.keys(impData||{}).length || 1
    return Object.entries(acc).map(([k,v]) => ({feature:k,weight:v/n}))
      .sort((a,b) => b.weight-a.weight).slice(0,12)
  }

  const aggAttn = () => {
    const arrays = Object.values(impData||{}).map(imp=>imp.attention_lags||[]).filter(a=>a.length>0)
    if (!arrays.length) return []
    const len = Math.min(...arrays.map(a=>a.length))
    return Array.from({length:len},(_,i)=>({lag:i+1,weight:arrays.reduce((s,a)=>s+a[i],0)/arrays.length}))
  }

  const rows   = tab==='attn' ? [] : aggType(tab)
  const attnPts= tab==='attn' ? aggAttn() : []
  const maxW   = rows.length ? rows[0].weight : 1
  const maxA   = attnPts.length ? Math.max(...attnPts.map(p=>p.weight)) : 1
  const active = TABS.find(t=>t.key===tab)

  return (
    <div style={{maxWidth:680}}>
      <div style={{display:'flex',gap:2,marginBottom:12}}>
        {TABS.map(t=>(
          <button key={t.key} onClick={()=>setTab(t.key)}
            style={{fontSize:10,padding:'4px 10px',border:'1px solid #d1d5db',borderRadius:5,cursor:'pointer',
                    background:tab===t.key?t.color:'#fff',color:tab===t.key?'#fff':'#374151',fontWeight:tab===t.key?700:400}}>
            {t.label}
          </button>
        ))}
      </div>
      <div style={{background:'#f0f9ff',border:'1px solid #bae6fd',borderRadius:6,padding:'8px 12px',marginBottom:14,fontSize:11,color:'#0c4a6e',lineHeight:1.6}}>
        <b>What this shows: </b>{active?.desc}
      </div>

      {tab!=='attn' && (
        rows.length===0
          ? <p style={{fontSize:11,color:'#9ca3af',fontStyle:'italic'}}>No data for {active?.label}.</p>
          : <div>
              {rows.map(({feature,weight})=>(
                <div key={feature} style={{marginBottom:8}}>
                  <div style={{display:'flex',justifyContent:'space-between',marginBottom:3}}>
                    <span style={{fontSize:11,color:'#374151',fontWeight:500}}>{feature}</span>
                    <span style={{fontSize:10,fontFamily:'monospace',color:'#6b7280'}}>{(weight*100).toFixed(1)}%</span>
                  </div>
                  <div style={{height:8,background:'#e5e7eb',borderRadius:4,overflow:'hidden'}}>
                    <div style={{height:'100%',width:`${weight/maxW*100}%`,background:active?.color,borderRadius:4}} />
                  </div>
                </div>
              ))}
              <p style={{fontSize:9,color:'#9ca3af',marginTop:10}}>Averaged across all hierarchy levels, normalised to sum to 100%.</p>
            </div>
      )}

      {tab==='attn' && (
        attnPts.length===0
          ? <p style={{fontSize:11,color:'#9ca3af',fontStyle:'italic'}}>No attention data.</p>
          : <div>
              <p style={{fontSize:11,color:'#6b7280',marginBottom:10,lineHeight:1.5}}>A peak at lag 7 = model primarily looks at 1 week ago — strong weekly seasonality.</p>
              <div style={{display:'flex',alignItems:'flex-end',gap:2,height:80,padding:'0 4px'}}>
                {attnPts.map(({lag,weight})=>(
                  <div key={lag} style={{flex:1,display:'flex',flexDirection:'column',alignItems:'center'}} title={`Lag ${lag}: ${(weight*100).toFixed(2)}%`}>
                    <div style={{width:'100%',height:Math.max(2,weight/maxA*76),background:lag%7===0?'#d97706':'#f59e0b',borderRadius:'2px 2px 0 0',opacity:lag%7===0?1:0.6}} />
                  </div>
                ))}
              </div>
              <div style={{display:'flex',gap:2,padding:'0 4px',marginTop:2}}>
                {attnPts.map(({lag})=>(
                  <div key={lag} style={{flex:1,textAlign:'center',fontSize:8,color:lag%7===0?'#d97706':'transparent'}}>{lag%7===0?`t-${lag}`:''}</div>
                ))}
              </div>
              <p style={{fontSize:9,color:'#9ca3af',marginTop:8}}>Gold = weekly boundaries. Averaged across all series and output steps.</p>
            </div>
      )}
    </div>
  )
}


// ═══ Series card — one per unique series ════════════════════════════════════
function SeriesCard({ card, allSeries, allDatesInRange, ts, selIds, onAddToChart, isFav, onToggleFav, focused, pinned, rEnd }) {
  const recent  = card.recentRow ?? card          // latest flagged date's row
  const isDrop  = card.drops > card.spikes
  const sev     = card.maxScore >= 3 ? '#dc2626' : card.maxScore >= 1.5 ? '#d97706' : '#16a34a'
  const dirColor = arrowColor(isDrop ? 'drop' : 'spike')
  const label    = seriesLabel(card.dims, card.level)
  const contribs = (card.top_child_contributors || '').split(' | ').filter(Boolean)
  const children = useMemo(() => directChildren(card.dims, card.level, allSeries), [card, allSeries])
  const stats    = useMemo(() => computeSeriesStats(ts[card.full_id]), [card.full_id, ts])
  const childDeltas = useMemo(() => {
    if (!children.length || !ts || !recent._date) return []
    const parentPts = ts[card.full_id] ?? []
    const parentPt  = parentPts.find(p => p.date === recent._date)
    if (!parentPt) return []
    const parentDelta = parentPt.actual - parentPt.predicted
    if (Math.abs(parentDelta) < 1) return []
    return children.map(c => {
      const childPt = (ts[c.fid] ?? []).find(p => p.date === recent._date)
      if (!childPt) return null
      const delta = childPt.actual - childPt.predicted
      return {
        label:   c.label,
        level:   c.level,
        delta,
        pct:     parentDelta !== 0 ? delta / parentDelta * 100 : 0,
        isAnom:  childPt.is_anomaly && childPt.qualified,
        direction: childPt.direction,
      }
    }).filter(Boolean).sort((a,b) => Math.abs(b.delta) - Math.abs(a.delta))
  }, [children, ts, card.full_id, recent._date])
  const recentPt  = useMemo(() =>
    (ts[card.full_id] ?? []).find(p => p.date === recent._date) ?? null,
    [ts, card.full_id, recent._date]
  )
  // today = rEnd regardless of whether it's anomalous
  const todayPt = useMemo(() =>
    (ts[card.full_id] ?? []).find(p => p.date === rEnd) ?? null,
    [ts, card.full_id, rEnd]
  )
  const todayDelta  = todayPt ? todayPt.actual - todayPt.predicted : null
  const todayDeltaPct = (todayDelta != null && todayPt?.predicted)
    ? todayDelta / todayPt.predicted * 100 : null
  const todayStatus = todayPt
    ? (todayPt.actual < todayPt.lower ? { label:'below band', color:'#dc2626' }
     : todayPt.actual > todayPt.upper ? { label:'above band', color:'#f59e0b' }
     : { label:'in band', color:'#16a34a' })
    : null
  const isTodayAlert = rEnd === recent._date
  // distance to the CLOSER band edge (direction-agnostic)
  // negative → below lower band, positive → above upper band
  const _dLow  = recentPt ? recentPt.actual - recentPt.lower : null
  const _dHigh = recentPt ? recentPt.actual - recentPt.upper : null
  const bandDiff = (_dLow != null && _dHigh != null)
    ? (Math.abs(_dLow) < Math.abs(_dHigh) ? _dLow : _dHigh)
    : null
  const bandPct  = (bandDiff != null && recentPt?.predicted)
    ? bandDiff / recentPt.predicted * 100
    : null
  const inChart  = selIds.includes(card.full_id)
  const explain  = explainDriver(recent.driver)

  const safeId = 'card-' + card.full_id.replace(/[^a-zA-Z0-9_-]/g,'_')
  return (
    <article id={safeId} style={{background: focused ? '#eff6ff' : pinned ? '#f8faff' : '#fff', border: focused ? '2px solid #2563eb' : pinned ? '1px solid #bfdbfe' : '1px solid #e5e7eb', borderLeft: pinned ? '4px solid #2563eb' : `4px solid ${dirColor}`,borderRadius:6,overflow:'hidden',transition:'background .4s,border .3s'}}>

      {/* ── identity row ── */}
      <div style={{padding:'8px 12px',borderBottom:'1px solid #f3f4f6',display:'flex',alignItems:'flex-start',gap:8}}>
        <span style={{fontWeight:800,color:dirColor,fontSize:16,lineHeight:1,flexShrink:0,marginTop:1}}>
          {arrowSymbol(isDrop ? 'drop' : 'spike')}
        </span>
        <div style={{flex:1,minWidth:0}}>
          <div style={{display:'flex',gap:5,alignItems:'center',marginBottom:3,flexWrap:'wrap'}}>
            <span style={{fontSize:9,background:'#e5e7eb',color:'#4b5563',padding:'1px 5px',borderRadius:3,fontFamily:'monospace'}}>{lvlS(card.level)}</span>
            <span style={{fontSize:9,color:'#6b7280'}}>{card.flaggedDays}/{allDatesInRange.length} days</span>
            <span style={{fontSize:9,color:arrowColor('drop')}}>{card.drops}↓</span>
            <span style={{fontSize:9,color:arrowColor('spike')}}>{card.spikes}↑</span>
            {!card.qualified && <span style={{fontSize:9,background:'#fff7ed',color:'#c2410c',border:'1px solid #fed7aa',padding:'1px 5px',borderRadius:3}}>unqualified</span>}
            {pinned && <span style={{fontSize:9,background:'#eff6ff',color:'#1d4ed8',border:'1px solid #bfdbfe',padding:'1px 5px',borderRadius:3,fontWeight:600}}>📊 in chart</span>}
          </div>
          <p style={{fontSize:11,fontFamily:'monospace',color:'#111827',lineHeight:1.4,wordBreak:'break-words'}}>{label}</p>
        </div>
        {/* right side: score + action buttons */}
        <div style={{display:'flex',flexDirection:'column',gap:4,alignItems:'flex-end',flexShrink:0}}>
          <span style={{fontSize:11,fontFamily:'monospace',fontWeight:700,padding:'2px 7px',borderRadius:4,background: card.maxScore>=3?'#fef2f2':card.maxScore>=1.5?'#fffbeb':'#f0fdf4',color:sev}}>{card.maxScore}</span>
          <div style={{display:'flex',gap:4}}>
            <button onClick={onToggleFav} title={isFav ? 'Remove favourite' : 'Add to favourites'}
              style={{fontSize:13,padding:'1px 5px',border:'1px solid #e5e7eb',borderRadius:4,cursor:'pointer',background:isFav?'#fffbeb':'#fff',color:isFav?'#d97706':'#9ca3af'}}>
              {isFav ? '★' : '☆'}
            </button>
            <button onClick={onAddToChart} title={inChart ? 'Remove from chart' : 'Add to chart'}
              style={{fontSize:10,padding:'2px 6px',border:`1px solid ${inChart?'#2563eb':'#d1d5db'}`,borderRadius:4,cursor:'pointer',background:inChart?'#eff6ff':'#fff',color:inChart?'#1d4ed8':'#6b7280',fontWeight:inChart?600:400}}>
              {inChart ? '📊 Chart' : '+ Chart'}
            </button>
          </div>
        </div>
      </div>

      {/* ── mini timeline ── */}
      <div style={{padding:'4px 12px',borderBottom:'1px solid #f3f4f6',display:'flex',gap:2,flexWrap:'wrap',alignItems:'center',background:'#fafafa'}}>
        <span style={{fontSize:9,color:'#9ca3af',marginRight:4,flexShrink:0}}>Period</span>
        {allDatesInRange.map(d => {
          const dir = card.dateDir[d]
          return <span key={d} title={`${d}: ${dir||'normal'}`} style={{width:8,height:8,borderRadius:2,background:dir==='drop'?'#dc2626':dir==='spike'?'#f59e0b':'#e5e7eb',flexShrink:0,cursor:'default'}} />
        })}
        <span style={{fontSize:9,color:'#9ca3af',marginLeft:6,flexShrink:0}}>
          <span style={{color:'#dc2626'}}>■</span>drop <span style={{color:'#f59e0b'}}>■</span>spike
        </span>
      </div>

      {/* ── THREE columns: Today | Latest alert | Period ── */}
      <div style={{display:'grid',gridTemplateColumns:'1fr 1px 1fr 1px 1fr'}}>

        {/* TODAY */}
        <Mets title={`Today (${rEnd})`} rows={[
          ['Actual',    todayPt ? fmt(todayPt.actual) : '—',    '#111827'],
          ['Predicted', todayPt ? fmt(todayPt.predicted) : '—', '#9ca3af'],
          ['Δ',         todayDelta != null
                          ? `${todayDelta >= 0 ? '+' : ''}${Math.round(todayDelta).toLocaleString('en-IN')} (${todayDeltaPct >= 0 ? '+' : ''}${todayDeltaPct?.toFixed(1)}%)`
                          : '—',
                        todayDelta != null ? (todayDelta < 0 ? '#dc2626' : '#16a34a') : '#9ca3af'],
          ['Status',    todayStatus?.label ?? '—', todayStatus?.color ?? '#9ca3af'],
        ]} />

        <div style={{background:'#f3f4f6'}} />

        {/* LATEST ALERT */}
        <Mets title={isTodayAlert ? `Latest alert = today` : `Latest alert (${recent._date || '—'})`} rows={[
          ['Actual',      fmt(recent.actual),    '#111827'],
          ['Predicted',   fmt(recent.predicted), '#9ca3af'],
          ['Δ',           `${fmt(recent.magnitude)} (${recent.pct_change >= 0 ? '+' : ''}${recent.pct_change}%)`,
                           arrowColor(recent.direction === 'drop' ? 'drop' : 'spike')],
          bandDiff != null
            ? ['Band edge Δ',
               `${bandDiff >= 0 ? '+' : ''}${Math.round(bandDiff).toLocaleString('en-IN')} (${bandPct >= 0 ? '+' : ''}${bandPct?.toFixed(1)}%)`,
               arrowColor(isDrop ? 'drop' : 'spike')]
            : ['Band edge Δ', '—', '#9ca3af'],
        ]} />

        <div style={{background:'#f3f4f6'}} />

        {/* PERIOD */}
        <Mets title={`Period (${allDatesInRange.length}d)`} rows={[
          ['Flagged',         `${card.flaggedDays} / ${allDatesInRange.length} days`, '#374151'],
          ['Drops / Spikes',  `${card.drops}↓  ${card.spikes}↑`, '#374151'],
          ['Avg Δ /day',      `${card.avgMagnitude >= 0 ? '+' : ''}${Math.round(card.avgMagnitude)}`,
                               arrowColor(isDrop ? 'drop' : 'spike')],
          ['Cumulative',      `${fmt(-Math.abs(card.cumulative_magnitude))} orders`,
                               arrowColor(isDrop ? 'drop' : 'spike')],
        ]} />
      </div>

      {/* ── model accuracy ── */}
      {stats && (
        <div style={{borderTop:'1px solid #f3f4f6',padding:'5px 12px',background:'#f8f9ff',display:'flex',gap:14,flexWrap:'wrap',alignItems:'center'}}>
          <span style={{fontSize:9,textTransform:'uppercase',letterSpacing:1,color:'#6b7280',fontWeight:700}}>Model accuracy</span>
          {[['SMAPE', stats.smape, parseFloat(stats.smape) > 20 ? '#dc2626' : '#374151'],
            ['RMSE',  stats.rmse,  '#374151'],
            ['Avg',   stats.meanActual, '#374151']].map(([k,v,c]) => (
            <span key={k} style={{fontSize:10}}>
              <span style={{color:'#9ca3af',marginRight:4}}>{k}</span>
              <span style={{fontFamily:'monospace',fontWeight:600,color:c}}>{v}</span>
            </span>
          ))}
          {!stats.qualified && <span style={{fontSize:9,background:'#fff7ed',color:'#92400e',border:'1px solid #fed7aa',padding:'1px 6px',borderRadius:3,marginLeft:'auto'}}>High error — less reliable</span>}
        </div>
      )}

      {/* ── driver + WoW explanation ── */}
      {recent.driver && recent.driver !== '—' && (
        <div style={{borderTop:'1px solid #f3f4f6',padding:'6px 12px',background:'#fafafa'}}>
          <div style={{display:'flex',gap:8,fontSize:10,marginBottom:explain ? 3 : 0,alignItems:'flex-start'}}>
            <span style={{color:'#9ca3af',fontWeight:600,flexShrink:0,width:28}}>Why</span>
            <span style={{color:'#374151',flex:1}}>{recent.driver}</span>
            <span title={"How this is chosen:\n\nThe TFT model has a Variable Selection Network that learns attention weights across all past covariates (returns GMV, coupon discount, units sold, etc.) during training.\n\nFor each anomalous point, the features with the highest attention scores become the drivers.\n\nWoW (week-over-week) = (this week\'s value ÷ last week\'s value − 1) × 100%.\nIt shows how much that feature changed vs 7 days ago — giving context for WHY the model deviated from prediction.\n\nExample: \'Returns GMV up 32% WoW\' means returns this week were 32% higher than last week. Higher returns reduce net fulfilled orders, which is why the actual fell below the predicted line."}
              style={{cursor:'help',color:'#9ca3af',fontSize:11,flexShrink:0}}>ⓘ</span>
          </div>
          {explain && (
            <div style={{display:'flex',gap:8,fontSize:10}}>
              <span style={{color:'#9ca3af',flexShrink:0,width:28}}>↳</span>
              <span style={{color:'#6b7280',fontStyle:'italic',lineHeight:1.5}}>{explain}</span>
            </div>
          )}
        </div>
      )}

      {/* ── impact breakdown — parent delta → child contributions ── */}
      {(children.length > 0 || childDeltas.length > 0) && (
        <ImpactBreakdown
          parentLabel={label}
          parentDelta={recent.magnitude}
          parentPct={recent.pct_change}
          childDeltas={childDeltas}
          date={recent._date}
        />
      )}

      {/* ── no-child warning for drops ── */}
      {children.length === 0 && isDrop && (
        <div style={{borderTop:'1px solid #fed7aa',padding:'6px 12px',background:'#fffbeb',display:'flex',gap:8,alignItems:'flex-start',fontSize:10}}>
          <span style={{color:'#d97706',flexShrink:0}}>⚠</span>
          <span style={{color:'#92400e',lineHeight:1.5}}>
            {card.level === 'L3_full'
              ? 'Most granular level (L3) — this is the root signal, no further breakdown available.'
              : 'No child series in current filters. Adjust Level or BU filters to see which sub-series drive this drop.'
            }
          </span>
        </div>
      )}
    </article>
  )
}


// ── small atoms ───────────────────────────────────────────────────────────────
function FS({ title, children }) {
  return (
    <div style={{borderBottom:'1px solid #e5e7eb',flexShrink:0}}>
      <div style={{padding:'5px 12px',background:'#f3f4f6',borderBottom:'1px solid #e5e7eb'}}>
        <span style={{fontSize:9,fontWeight:700,textTransform:'uppercase',letterSpacing:2,color:'#4b5563'}}>{title}</span>
      </div>
      <div style={{padding:'10px 12px'}}>{children}</div>
    </div>
  )
}
function L({ children }) { return <label style={{fontSize:10,color:'#6b7280',display:'block',marginBottom:2}}>{children}</label> }
function Sel({ value, opts, onChange }) {
  return (
    <select value={value} onChange={e => onChange(e.target.value)}
      style={{width:'100%',fontSize:10,padding:'3px 4px',border:'1px solid #d1d5db',borderRadius:4,background:'#fff',marginBottom:5}}>
      {opts.map(d => <option key={d} value={d}>{d}</option>)}
    </select>
  )
}
function Rad({ label, checked, onChange }) {
  return (
    <label style={{display:'flex',alignItems:'center',gap:7,cursor:'pointer',marginBottom:5}}>
      <input type="radio" checked={checked} onChange={onChange} style={{width:12,height:12,accentColor:'#2563eb',flexShrink:0}} />
      <span style={{fontSize:11,color:checked?'#111827':'#4b5563',fontWeight:checked?600:400}}>{label}</span>
    </label>
  )
}
function Chk({ label, checked, onChange }) {
  return (
    <label style={{display:'flex',alignItems:'center',gap:7,cursor:'pointer',marginBottom:5}}>
      <input type="checkbox" checked={checked} onChange={onChange} style={{width:12,height:12,accentColor:'#2563eb',flexShrink:0}} />
      <span style={{fontSize:11,color:checked?'#111827':'#4b5563',fontWeight:checked?600:400}}>{label}</span>
    </label>
  )
}
function Mets({ title, rows }) {
  return (
    <div style={{padding:'8px 12px'}}>
      <p style={{fontSize:9,textTransform:'uppercase',letterSpacing:1,color:'#9ca3af',marginBottom:5,fontWeight:600}}>{title}</p>
      {rows.map(([k,v,c]) => (
        <div key={k} style={{display:'flex',justifyContent:'space-between',gap:8,fontSize:10,marginBottom:3}}>
          <span style={{color:'#9ca3af'}}>{k}</span>
          <span style={{fontFamily:'monospace',color:c||'#374151',textAlign:'right'}}>{v}</span>
        </div>
      ))}
    </div>
  )
}
function Sttt({ label, value, color, small }) {
  return (
    <div>
      <span style={{fontSize:9,color:'#9ca3af',textTransform:'uppercase',letterSpacing:1,display:'block'}}>{label}</span>
      <span style={{fontSize:small?13:17,fontWeight:700,color:color||'#374151',fontFamily:'monospace'}}>{value}</span>
    </div>
  )
}
