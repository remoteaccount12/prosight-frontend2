// src/components/news/AnomalyDrawer.jsx
import { useEffect } from 'react'
import {
  ComposedChart, Line, Area, XAxis, YAxis, Tooltip,
  ReferenceDot, ReferenceArea, ResponsiveContainer, CartesianGrid,
} from 'recharts'
import { fmtInt, pct, levelLabel, scoreColor } from './helpers'

/**
 * Slide-in drawer with full anomaly detail:
 *   – KPI tiles (actual / predicted / score / streak)
 *   – 30-day chart with prediction band, actuals, predicted, anomaly markers
 *   – Driver text
 *   – Streak history
 */
export default function AnomalyDrawer({ row, timeseries, allTodayRows, onClose, onSelectRow }) {
  // close on Escape
  useEffect(() => {
    const handler = e => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [onClose])

  if (!row) return null

  const isDrop = row.direction === 'drop'
  const change = pct(row.actual, row.predicted)
  const c = scoreColor(row.score)
  const accentColor = c === 'red' ? '#A32D2D' : c === 'amber' ? '#854F0B' : '#3B6D11'

  // related: same dimension family today
  const related = (allTodayRows || []).filter(r =>
    r.full_id !== row.full_id && (
      (row.dims?.bu && r.dims?.bu === row.dims.bu) ||
      (row.dims?.state && r.dims?.state === row.dims.state)
    )
  ).slice(0, 5)

  return (
    <>
      {/* backdrop */}
      <div
        onClick={onClose}
        className="fixed inset-0 z-40 bg-black/30 backdrop-blur-[1px]"
      />
      {/* drawer */}
      <div className="fixed top-0 right-0 bottom-0 z-50 w-full max-w-[640px] bg-white border-l border-ink-200 shadow-2xl overflow-y-auto flex flex-col">
        <header className="border-b border-ink-200 px-4 py-3 flex items-start justify-between flex-shrink-0 sticky top-0 bg-white z-10">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 mb-1">
              <span className="text-[10px] bg-ink-100 text-ink-600 px-1.5 rounded font-mono">
                {levelLabel(row.level)}
              </span>
              <span className="text-[10px] text-ink-500 font-mono">{row.date}</span>
              <span
                className="text-[10px] font-mono px-1.5 rounded"
                style={{ backgroundColor: c === 'red' ? '#FCEBEB' : c === 'amber' ? '#FAEEDA' : '#EAF3DE', color: accentColor }}
              >
                {isDrop ? '↓ drop' : '↑ spike'}
              </span>
            </div>
            <h2 className="text-sm font-medium text-ink-800 break-words">
              {row.label}
            </h2>
          </div>
          <button
            onClick={onClose}
            className="text-ink-400 hover:text-ink-700 ml-3 flex-shrink-0 w-7 h-7 flex items-center justify-center hover:bg-ink-50 rounded"
            title="Close (Esc)"
          >
            ✕
          </button>
        </header>

        <div className="p-4 space-y-4">
          {/* KPI tiles */}
          <div className="grid grid-cols-4 gap-2">
            <Stat label="Actual"    value={fmtInt(row.actual)} />
            <Stat label="Predicted" value={fmtInt(row.predicted)} mono />
            <Stat
              label="Δ vs pred"
              value={change != null ? `${change >= 0 ? '+' : ''}${change.toFixed(0)}%` : '—'}
              color={accentColor}
            />
            <Stat
              label="Score"
              value={row.score}
              color={accentColor}
            />
          </div>

          {/* chart */}
          <div>
            <SectionLabel>30-day pattern</SectionLabel>
            <DetailChart points={timeseries} highlightDate={row.date} accentColor={accentColor} />
            <div className="flex items-center gap-3 mt-1.5 text-[10px] text-ink-500">
              <Legend swatch={<span className="block w-3 h-0.5 bg-ink-700" />} label="Actual" />
              <Legend swatch={<span className="block w-3 h-0.5 border-t border-dashed border-ink-400" />} label="Predicted" />
              <Legend swatch={<span className="block w-3 h-2 bg-ink-100 border border-ink-200" />} label="Expected band" />
              <Legend swatch={<span className="block w-2 h-2 rounded-full" style={{ background: accentColor }} />} label="Anomaly" />
            </div>
          </div>

          {/* driver */}
          {row.driver && (
            <div>
              <SectionLabel>Why this happened</SectionLabel>
              <div className="text-[12px] text-ink-700 leading-relaxed bg-ink-50 border border-ink-200 rounded p-2.5">
                {row.driver}
              </div>
            </div>
          )}

          {/* streak */}
          <div>
            <SectionLabel>Pattern</SectionLabel>
            <div className="text-[12px] text-ink-700">
              {row.streak <= 1 ? (
                <>This is a <strong>fresh anomaly</strong> — first qualified alert in this series.</>
              ) : (
                <>Currently on a <strong>{row.streak}-day streak</strong>. Has been continuously
                anomalous since the streak began.</>
              )}
            </div>
          </div>

          {/* dimensions */}
          {row.dims && Object.keys(row.dims).length > 0 && (
            <div>
              <SectionLabel>Dimensions</SectionLabel>
              <div className="grid grid-cols-2 gap-1 text-[11px]">
                {Object.entries(row.dims).map(([k, v]) => (
                  <div key={k} className="flex gap-1.5 items-baseline">
                    <span className="text-ink-500 font-mono uppercase tracking-wider text-[9px]">{k}</span>
                    <span className="text-ink-800">{v}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* related */}
          {related.length > 0 && (
            <div>
              <SectionLabel>Related anomalies today</SectionLabel>
              <div className="space-y-1">
                {related.map(r => (
                  <button
                    key={r.full_id}
                    onClick={() => onSelectRow && onSelectRow(r)}
                    className="w-full text-left text-[11px] px-2 py-1.5 border border-ink-200 rounded hover:bg-ink-50 flex items-center gap-2"
                  >
                    <span className="text-[9px] bg-ink-100 px-1 rounded font-mono">{levelLabel(r.level)}</span>
                    <span className={r.direction === 'drop' ? 'text-red-600' : 'text-green-600'}>
                      {r.direction === 'drop' ? '↓' : '↑'}
                    </span>
                    <span className="truncate flex-1">{r.label}</span>
                    <span className="text-ink-500 font-mono">{r.score}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* actions */}
          <div className="flex gap-2 pt-2 border-t border-ink-200">
            <button className="flex-1 bg-ink-800 text-white text-[12px] py-2 rounded-md hover:bg-ink-900">
              Mark as reviewed
            </button>
            <button className="flex-1 border border-ink-200 text-ink-700 text-[12px] py-2 rounded-md hover:bg-ink-50">
              Snooze 7 days
            </button>
          </div>
        </div>
      </div>
    </>
  )
}

// ── Sub-components ───────────────────────────────────────────────────────────
function SectionLabel({ children }) {
  return (
    <div className="text-[9px] uppercase tracking-wider text-ink-500 font-medium mb-1.5">
      {children}
    </div>
  )
}

function Stat({ label, value, color, mono }) {
  return (
    <div className="border border-ink-200 rounded p-2 bg-white">
      <div className="text-[9px] uppercase tracking-wider text-ink-500 mb-0.5">{label}</div>
      <div
        className={`text-sm font-medium ${mono ? 'font-mono' : ''}`}
        style={color ? { color } : {}}
      >
        {value}
      </div>
    </div>
  )
}

function Legend({ swatch, label }) {
  return (
    <span className="flex items-center gap-1">
      {swatch}<span>{label}</span>
    </span>
  )
}

// ── Detail chart with prediction band ────────────────────────────────────────
function DetailChart({ points, highlightDate, accentColor }) {
  if (!points || points.length === 0) {
    return <div className="h-[180px] bg-ink-50 border border-ink-200 rounded flex items-center justify-center text-[11px] text-ink-500">No history</div>
  }

  const data = points.slice(-30).map(p => ({
    date: p.date.slice(5), // MM-DD
    fullDate: p.date,
    actual: p.actual,
    predicted: p.predicted,
    band: [p.lower, p.upper],
    is_anomaly: p.is_anomaly && p.qualified,
    score: p.score,
    direction: p.direction,
  }))

  const highlightShort = highlightDate ? highlightDate.slice(5) : null
  const anomalies = data.filter(d => d.is_anomaly)

  return (
    <div className="h-[180px] -ml-2">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
          <CartesianGrid stroke="#efeeea" strokeDasharray="2 4" vertical={false} />
          <XAxis
            dataKey="date"
            tick={{ fontSize: 9, fill: '#73726c' }}
            stroke="#cac8be"
            interval="preserveStartEnd"
            minTickGap={20}
          />
          <YAxis
            tick={{ fontSize: 9, fill: '#73726c' }}
            stroke="#cac8be"
            width={40}
            tickFormatter={v => v >= 1000 ? `${(v/1000).toFixed(0)}k` : v}
          />
          {/* prediction band */}
          <Area
            type="monotone"
            dataKey="band"
            fill="#efeeea"
            stroke="none"
            isAnimationActive={false}
          />
          {/* predicted line (dashed) */}
          <Line
            type="monotone"
            dataKey="predicted"
            stroke="#999791"
            strokeWidth={1}
            strokeDasharray="3 3"
            dot={false}
            isAnimationActive={false}
          />
          {/* actual line */}
          <Line
            type="monotone"
            dataKey="actual"
            stroke="#3d3d3a"
            strokeWidth={1.6}
            dot={false}
            isAnimationActive={false}
          />
          {/* anomaly markers */}
          {anomalies.map(d => (
            <ReferenceDot
              key={d.fullDate}
              x={d.date}
              y={d.actual}
              r={3.5}
              fill={d.direction === 'drop' ? '#A32D2D' : '#3B6D11'}
              stroke="#fff"
              strokeWidth={1}
              isFront
            />
          ))}
          <Tooltip
            contentStyle={{
              fontSize: 11,
              padding: '6px 8px',
              border: '1px solid #cac8be',
              borderRadius: 4,
              background: 'white',
            }}
            labelStyle={{ fontSize: 10, color: '#73726c', marginBottom: 2 }}
            formatter={(v, name) => {
              if (name === 'band') return null
              return [Math.round(v).toLocaleString('en-IN'), name]
            }}
          />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  )
}
