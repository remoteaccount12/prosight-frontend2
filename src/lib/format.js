export const fmtInt = (n) => {
  if (n == null) return '—'
  if (Math.abs(n) >= 1000) return (n/1000).toFixed(1).replace(/\.0$/, '') + 'K'
  return Math.round(n).toLocaleString()
}

export const fmtSigned = (n, digits = 0) => {
  if (n == null) return '—'
  const s = n >= 0 ? '+' : ''
  return s + n.toFixed(digits)
}

export const fmtPct = (n, digits = 1) => {
  if (n == null) return '—'
  const s = n >= 0 ? '+' : ''
  return s + n.toFixed(digits) + '%'
}

export const scoreClass = (s) => {
  if (s >= 3) return 'red'
  if (s >= 1.5) return 'amber'
  return 'gray'
}

export const directionLabel = (d) => d === 'drop' ? '↓' : d === 'spike' ? '↑' : '—'

export const triageStatus = (node, prevReviewed) => {
  if (node.current_streak >= 2) return 'ongoing'
  if (prevReviewed) return 'resolved'
  return 'new'
}

export const trimLabel = (label, max = 60) => {
  if (!label) return ''
  return label.length > max ? label.slice(0, max - 1) + '…' : label
}
