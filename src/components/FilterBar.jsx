export default function FilterBar({ filters, setFilters }) {
  const set = (k, v) => setFilters(f => ({ ...f, [k]: v }))
  return (
    <div className="flex flex-wrap gap-1.5 items-center">
      <select className="text-[11px] px-2 py-1 rounded border border-ink-200 bg-white" value={filters.minScore} onChange={e => set('minScore', Number(e.target.value))}>
        <option value={0}>All scores</option>
        <option value={1.5}>Score 1.5+</option>
        <option value={2}>Score 2.0+</option>
        <option value={3}>Score 3.0+ (high)</option>
      </select>
      <select className="text-[11px] px-2 py-1 rounded border border-ink-200 bg-white" value={filters.dir} onChange={e => set('dir', e.target.value)}>
        <option value="all">All directions</option>
        <option value="drop">Drops only</option>
        <option value="spike">Spikes only</option>
      </select>
      <label className="text-[11px] text-ink-600 flex items-center gap-1 ml-1">
        <input type="checkbox" checked={filters.qualifiedOnly} onChange={e => set('qualifiedOnly', e.target.checked)} className="accent-ink-600"/>
        Qualified only
      </label>
      <label className="text-[11px] text-ink-600 flex items-center gap-1">
        <input type="checkbox" checked={filters.flaggedOnly} onChange={e => set('flaggedOnly', e.target.checked)} className="accent-ink-600"/>
        Flagged only
      </label>
    </div>
  )
}
