// src/components/news/helpers.js
// Small pure helpers shared by NewsPage and its children.

export const DEFAULT_FILTERS = {
  dir: 'all',          // 'all' | 'drop' | 'spike'
  minScore: 0,         // 0 | 1.5 | 2 | 2.5
  levels: new Set(['L0_total', 'L1_single', 'L2_pair', 'L3_full']),
  bu: '',
  state: '',
  channel: '',
  minStreak: 0,        // 0 | 2 | 3
}

export function rowMatchesFilter(r, f) {
  if (f.dir !== 'all' && r.direction !== f.dir) return false
  if (r.score < f.minScore) return false
  if (!f.levels.has(r.level)) return false
  if (f.minStreak > 0 && r.streak < f.minStreak) return false
  const dims = r.dims || {}
  if (f.bu && dims.bu !== f.bu) return false
  if (f.state && dims.state !== f.state) return false
  if (f.channel && dims.channel !== f.channel) return false
  return true
}

export function activeFilterCount(f) {
  let n = 0
  if (f.dir !== 'all') n++
  if (f.minScore > 0) n++
  if (f.levels.size < 4) n++
  if (f.bu) n++
  if (f.state) n++
  if (f.channel) n++
  if (f.minStreak > 0) n++
  return n
}

export function fmtInt(v) {
  if (v == null || isNaN(v)) return '—'
  return Math.round(v).toLocaleString('en-IN')
}

export function pct(actual, predicted) {
  if (!predicted) return null
  return ((actual - predicted) / predicted) * 100
}

export function levelLabel(lvl) {
  return { L0_total: 'L0', L1_single: 'L1', L2_pair: 'L2', L3_full: 'L3' }[lvl] || lvl
}

export function scoreColor(score) {
  if (score >= 3) return 'red'
  if (score >= 1.5) return 'amber'
  return 'green'
}

// priority sort: red drops > red spikes > amber drops > others, then by score
export function priorityRank(r) {
  const sevWeight = r.score >= 3 ? 0 : r.score >= 1.5 ? 1 : 2
  const dirWeight = r.direction === 'drop' ? 0 : 1
  const streakWeight = r.streak >= 3 ? 0 : 1
  return [sevWeight, dirWeight, streakWeight, -r.score]
}

export function sortByPriority(rows) {
  return [...rows].sort((a, b) => {
    const ra = priorityRank(a), rb = priorityRank(b)
    for (let i = 0; i < ra.length; i++) if (ra[i] !== rb[i]) return ra[i] - rb[i]
    return 0
  })
}
