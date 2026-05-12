// src/components/news/AnomalyCard.jsx
import { fmtInt, pct, levelLabel, scoreColor } from './helpers'

/**
 * Compact clickable card for one anomaly row.
 * Renders a sparkline of the series' last 30 days using inline SVG.
 * Click → opens drawer (parent supplies onClick).
 */
export default function AnomalyCard({ row, timeseries, onClick }) {
  const isDrop = row.direction === 'drop'
  const arrow = isDrop ? '↓' : '↑'
  const c = scoreColor(row.score)
  const arrowColor = c === 'red' ? 'text-red-600' : c === 'amber' ? 'text-amber-600' : 'text-green-600'
  const badgeBg = c === 'red' ? 'bg-red-50 text-red-800' : c === 'amber' ? 'bg-amber-50 text-amber-800' : 'bg-green-50 text-green-800'

  const change = pct(row.actual, row.predicted)
  const changeStr = change != null ? `${change >= 0 ? '+' : ''}${change.toFixed(0)}%` : ''

  return (
    <button
      type="button"
      onClick={onClick}
      className="w-full text-left bg-white border border-ink-200 rounded-md p-2.5 hover:border-ink-300 hover:shadow-sm transition-all group"
    >
      <div className="flex items-start gap-2.5">
        {/* arrow + score badge */}
        <div className="flex flex-col items-center gap-1 flex-shrink-0 pt-0.5">
          <span className={`text-base font-bold leading-none ${arrowColor}`}>{arrow}</span>
          <span className={`text-[9px] font-mono px-1 rounded ${badgeBg}`}>
            {row.score}
          </span>
        </div>

        {/* main content */}
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-1.5 mb-0.5">
            <span className="text-[10px] bg-ink-100 text-ink-600 px-1 rounded font-mono">
              {levelLabel(row.level)}
            </span>
            <span className="text-[12px] font-medium text-ink-800 truncate">
              {row.label}
            </span>
            {row.streak > 1 && (
              <span className="text-[9px] text-ink-500 font-mono whitespace-nowrap">
                · {row.streak}d streak
              </span>
            )}
          </div>
          <div className="text-[11px] text-ink-600 mb-0.5">
            <span className="font-mono">{fmtInt(row.actual)}</span>
            <span className="text-ink-400 mx-1">vs</span>
            <span className="font-mono text-ink-500">{fmtInt(row.predicted)}</span>
            {changeStr && (
              <span className={`ml-1.5 font-mono ${isDrop ? 'text-red-600' : 'text-green-600'}`}>
                {changeStr}
              </span>
            )}
          </div>
          {row.driver && (
            <div className="text-[11px] text-ink-500 truncate">
              {row.driver}
            </div>
          )}
        </div>

        {/* sparkline */}
        <div className="flex-shrink-0">
          <Sparkline points={timeseries} highlightDate={row.date || row.full_id} isDrop={isDrop} />
        </div>

        {/* chevron */}
        <span className="text-ink-300 group-hover:text-ink-500 text-xs flex-shrink-0 self-center">
          ›
        </span>
      </div>
    </button>
  )
}

// ── Inline Sparkline ─────────────────────────────────────────────────────────
function Sparkline({ points, highlightDate, isDrop, width = 80, height = 32 }) {
  if (!points || points.length < 2) {
    return <div style={{ width, height }} className="bg-ink-50 rounded" />
  }

  const tail = points.slice(-30)
  const actuals = tail.map(p => p.actual)
  const preds = tail.map(p => p.predicted)
  const all = [...actuals, ...preds]
  const min = Math.min(...all), max = Math.max(...all)
  const range = max - min || 1
  const stepX = width / Math.max(1, tail.length - 1)
  const yOf = v => height - ((v - min) / range) * (height - 4) - 2

  const linePath = tail.map((p, i) =>
    `${i === 0 ? 'M' : 'L'}${(i * stepX).toFixed(1)} ${yOf(p.actual).toFixed(1)}`
  ).join(' ')
  const predPath = tail.map((p, i) =>
    `${i === 0 ? 'M' : 'L'}${(i * stepX).toFixed(1)} ${yOf(p.predicted).toFixed(1)}`
  ).join(' ')

  const lastIdx = tail.length - 1
  const lastX = lastIdx * stepX
  const lastY = yOf(tail[lastIdx].actual)
  const lastColor = isDrop ? '#A32D2D' : '#3B6D11'

  return (
    <svg width={width} height={height} className="block">
      <path d={predPath} stroke="#cac8be" strokeWidth="1" strokeDasharray="2,2" fill="none" />
      <path d={linePath} stroke="#73726c" strokeWidth="1.2" fill="none" />
      <circle cx={lastX} cy={lastY} r="2.5" fill={lastColor} />
    </svg>
  )
}
