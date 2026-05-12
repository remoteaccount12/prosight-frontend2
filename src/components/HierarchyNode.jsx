import { useState, useMemo } from 'react'
import AnomalyChart from './AnomalyChart'
import RCAPanel from './RCAPanel'
import { fmtInt, fmtSigned, scoreClass, directionLabel, trimLabel } from '../lib/format'

const SCORE_BG = { red: 'bg-red-50 text-red-600', amber: 'bg-amber-50 text-amber-600', gray: 'bg-ink-100 text-ink-500' }
const TRIAGE_BG = {
  new: 'bg-blue-50 text-blue-600',
  ongoing: 'bg-amber-50 text-amber-600',
  resolved: 'bg-green-50 text-green-600',
}

function StreakDots({ n, max = 5 }) {
  return (
    <span className="flex gap-0.5">
      {Array.from({ length: max }).map((_, i) => (
        <span key={i} className={`w-1.5 h-1.5 rounded-full ${i < n ? 'bg-red-600' : 'bg-ink-200'}`}/>
      ))}
    </span>
  )
}

export default function HierarchyNode({ node, parent = null, depth = 0, onReview, defaultOpen = false, filters }) {
  const [open, setOpen] = useState(defaultOpen)

  // Decide if a node should be visible under current filters
  const visibleChildren = useMemo(() => (
    (node.children || []).filter(c => {
      if (filters?.dir && filters.dir !== 'all' && c.direction !== filters.dir) return false
      if (filters?.minScore && c.anomaly_score < filters.minScore) return false
      if (filters?.qualifiedOnly && !c.smape_qualified) return false
      if (filters?.flaggedOnly && !c.is_anomaly) return false
      return true
    })
  ), [node.children, filters])

  const hasChildren = (node.children || []).length > 0
  const sCls = scoreClass(node.anomaly_score)
  const triage = node.current_streak >= 2 ? 'ongoing' : (node.review ? 'resolved' : 'new')
  const showExpansion = hasChildren || node.is_anomaly

  return (
    <div className="border border-ink-200 rounded-md bg-white mb-1 overflow-hidden">
      <div
        className="flex items-center gap-1.5 px-2 py-1.5 cursor-pointer hover:bg-ink-50"
        onClick={() => setOpen(o => !o)}
      >
        <span className={`text-[9px] text-ink-400 w-3 transition-transform ${open ? 'rotate-90' : ''}`}>
          {showExpansion ? '▶' : ''}
        </span>
        <span className="text-[9px] px-1 py-px rounded bg-ink-100 text-ink-500 border border-ink-200 flex-shrink-0">
          {node.level.replace('_', ' ').replace('total','total').replace('single','single').replace('pair','pair').replace('full','leaf')}
        </span>
        <span className={`text-[10px] font-medium w-3 text-center ${node.direction === 'drop' ? 'text-red-600' : node.direction === 'spike' ? 'text-blue-600' : 'text-ink-400'}`}>
          {directionLabel(node.direction)}
        </span>
        <span className="text-[11px] font-medium flex-1 min-w-0 truncate" title={node.label}>
          {trimLabel(node.label, 60)}
        </span>

        {/* Net delta: actual minus predicted */}
        <span className={`text-[10px] font-medium tabular-nums ${node.delta > 0 ? 'text-red-600' : 'text-blue-600'}`}>
          Δ {fmtSigned(-node.delta)}
        </span>

        {/* Contribution to parent's delta */}
        {node.contribution_pct != null && parent && (
          <span className="text-[10px] text-ink-400 tabular-nums">
            {node.contribution_pct.toFixed(1)}%
          </span>
        )}

        {node.is_anomaly && node.smape_qualified && (
          <span className={`text-[9px] px-1 py-px rounded font-medium ${TRIAGE_BG[triage]}`}>{triage}</span>
        )}
        <StreakDots n={node.current_streak}/>
        <span className={`text-[10px] font-medium px-1.5 py-px rounded-full flex-shrink-0 ${SCORE_BG[sCls]}`}>
          {node.anomaly_score.toFixed(1)}
        </span>
      </div>

      {open && (
        <div className="border-t border-ink-100">
          {/* Detail card with chart + RCA on the right */}
          <div className="p-2 grid grid-cols-1 lg:grid-cols-5 gap-3 bg-ink-50">
            <div className="lg:col-span-3">
              <div className="bg-white rounded border border-ink-200 p-2">
                <div className="flex items-baseline justify-between mb-1">
                  <div className="text-[10px] text-ink-500">
                    Actual <span className="text-ink-700 font-medium">{fmtInt(node.actual)}</span>
                    {' '}vs predicted <span className="text-ink-700 font-medium">{fmtInt(node.predicted)}</span>
                    {' '}({node.deviation.toFixed(2)}σ)
                  </div>
                  <div className="text-[10px] text-ink-400">RMSE {fmtInt(node.rmse)}</div>
                </div>
                <AnomalyChart history={node.history}/>
              </div>
            </div>
            <div className="lg:col-span-2">
              <div className="bg-white rounded border border-ink-200 p-2">
                <RCAPanel node={node} parentNode={parent} onReview={onReview}/>
              </div>
            </div>
          </div>

          {/* Recursive children */}
          {hasChildren && (
            <div className="pl-4 pr-2 pb-2">
              {visibleChildren.length === 0 ? (
                <div className="text-[10px] text-ink-400 italic px-2 py-1">No child series above filter threshold</div>
              ) : (
                visibleChildren.map(child => (
                  <HierarchyNode
                    key={child.group_id}
                    node={child}
                    parent={node}
                    depth={depth + 1}
                    onReview={onReview}
                    filters={filters}
                  />
                ))
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
