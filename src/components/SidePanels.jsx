function Bar({ label, count, total, color = 'bg-ink-400' }) {
  const pct = total ? (count / total) * 100 : 0
  return (
    <div className="grid grid-cols-[60px_1fr_28px_28px] gap-1.5 items-center py-0.5 text-[11px]">
      <span className="text-[10px] text-ink-500">{label}</span>
      <div className="h-3 bg-ink-100 rounded-sm relative overflow-hidden">
        <div className={`h-full ${color} rounded-sm`} style={{ width: pct + '%' }}/>
      </div>
      <span className="text-right font-medium tabular-nums">{count}</span>
      <span className="text-right text-[9px] text-ink-400 tabular-nums">{Math.round(pct)}%</span>
    </div>
  )
}

export function Distribution({ distribution, total }) {
  return (
    <div className="bg-white border border-ink-200 rounded-md overflow-hidden">
      <div className="px-2.5 py-1.5 border-b border-ink-100 text-[11px] font-medium text-ink-600 flex justify-between items-center">
        <span>Distribution</span>
        <span className="text-[9px] text-ink-400">{total} alerts</span>
      </div>
      <div className="px-2.5 py-2">
        <Bar label="High 3+" count={distribution.by_severity.high} total={total} color="bg-red-600"/>
        <Bar label="Med 2-3" count={distribution.by_severity.med} total={total} color="bg-amber-600"/>
        <Bar label="Low 1.5-2" count={distribution.by_severity.low} total={total} color="bg-ink-400"/>
        <div className="text-[10px] text-ink-500 border-t border-ink-100 mt-1.5 pt-1.5">By level</div>
        <Bar label="L0 total" count={distribution.by_level.L0_total} total={total} color="bg-ink-400"/>
        <Bar label="L1 single" count={distribution.by_level.L1_single} total={total} color="bg-amber-600"/>
        <Bar label="L2 pair" count={distribution.by_level.L2_pair} total={total} color="bg-red-600"/>
        <Bar label="L3 leaf" count={distribution.by_level.L3_full} total={total} color="bg-amber-600"/>
      </div>
    </div>
  )
}

function Sparkline({ values }) {
  if (!values?.length) return null
  const min = Math.min(...values, 0)
  const max = Math.max(...values, 0)
  const range = max - min || 1
  const w = 100, h = 18
  const pts = values.map((v, i) => {
    const x = (i / (values.length - 1)) * w
    const y = h - ((v - min) / range) * h
    return `${x},${y}`
  }).join(' ')
  const lastVal = values[values.length - 1]
  const stroke = lastVal < -1.5 ? '#A32D2D' : lastVal < -0.5 ? '#854F0B' : '#888'
  return (
    <svg width={w} height={h} className="flex-1" preserveAspectRatio="none" viewBox={`0 0 ${w} ${h}`}>
      <polyline points={pts} fill="none" stroke={stroke} strokeWidth="1.4"/>
    </svg>
  )
}

export function Top5Panel({ items }) {
  return (
    <div className="bg-white border border-ink-200 rounded-md overflow-hidden">
      <div className="px-2.5 py-1.5 border-b border-ink-100 text-[11px] font-medium text-ink-600 flex justify-between items-center">
        <span>Top 5 by score</span>
        <span className="text-[9px] text-ink-400">7-day deviation trend</span>
      </div>
      <div className="px-2.5 py-1.5">
        {items.map(t => (
          <div key={t.group_id} className="flex items-center gap-2 py-1 border-b border-ink-100 last:border-b-0">
            <span className="text-[9px] px-1 py-px rounded bg-ink-100 text-ink-500 border border-ink-200">
              {t.level.replace('_total','').replace('_single',' single').replace('_pair',' pair').replace('_full',' leaf')}
            </span>
            <span className="text-[11px] font-medium flex-1 min-w-0 truncate" title={t.group_id.split('::')[1]}>
              {t.group_id.split('::')[1]?.slice(0, 30) || 'TOTAL'}
            </span>
            <Sparkline values={t.history_scores}/>
            <span className={`text-[10px] font-medium tabular-nums w-9 text-right ${t.direction === 'drop' ? 'text-red-600' : 'text-blue-600'}`}>
              {t.anomaly_score.toFixed(1)}
            </span>
          </div>
        ))}
      </div>
    </div>
  )
}
