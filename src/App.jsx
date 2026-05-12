import { useEffect, useState } from 'react'
import { getDashboard } from './lib/api'
import KPICards from './components/KPICards'
import { Distribution, Top5Panel } from './components/SidePanels'
import FilterBar from './components/FilterBar'
import HierarchyNode from './components/HierarchyNode'
import NewsPage from './components/NewsPage'

// ── sidebar nav items ────────────────────────────────────────────────────────
const NAV = [
  { id: 'home',     label: 'H', title: 'Home' },
  { id: 'prosight', label: 'P', title: 'Prosight dashboard' },
  { id: 'news',     label: 'N', title: 'Daily briefing' },
  { id: 'ml',       label: 'M', title: 'AutoML' },
  { id: 'rag',      label: 'R', title: 'RAG / Chat' },
]

export default function App() {
  const [page, setPage]       = useState('news')   // open briefing first
  const [data, setData]       = useState(null)
  const [filters, setFilters] = useState({
    minScore: 0,
    dir: 'all',
    qualifiedOnly: false,
    flaggedOnly: false,
  })
  const [reviewedTick, setReviewedTick] = useState(0)

  useEffect(() => {
    if (page === 'prosight') {
      getDashboard().then(setData)
    }
  }, [page, reviewedTick])

  // ── sidebar ──────────────────────────────────────────────────────────────
  const sidebar = (
    <aside className="w-12 bg-ink-100 border-r border-ink-200 flex flex-col items-center py-3 gap-3 flex-shrink-0">
      {NAV.map(n => (
        <button
          key={n.id}
          title={n.title}
          onClick={() => setPage(n.id)}
          className={`w-7 h-7 rounded-md flex items-center justify-center text-xs font-medium transition-colors
            ${page === n.id
              ? 'bg-white border border-ink-200 text-ink-700 shadow-sm'
              : 'text-ink-500 hover:bg-white hover:text-ink-700'}`}
        >
          {n.label}
        </button>
      ))}
    </aside>
  )

  // ── news page (full React, no iframe) ────────────────────────────────────
  if (page === 'news') {
    return (
      <div className="flex h-full">
        {sidebar}
        <main className="flex-1 min-w-0">
          <NewsPage />
        </main>
      </div>
    )
  }

  // ── placeholder pages ─────────────────────────────────────────────────────
  if (page !== 'prosight') {
    return (
      <div className="flex h-full">
        {sidebar}
        <main className="flex-1 min-w-0 flex items-center justify-center text-ink-400 text-sm">
          {NAV.find(n => n.id === page)?.title} — coming soon
        </main>
      </div>
    )
  }

  // ── prosight dashboard ────────────────────────────────────────────────────
  if (!data) return (
    <div className="flex h-full">
      {sidebar}
      <main className="flex-1 flex items-center justify-center text-ink-400 text-sm">
        Loading…
      </main>
    </div>
  )

  const { summary, distribution, top5, tree } = data

  return (
    <div className="flex h-full">
      {sidebar}
      <main className="flex-1 min-w-0 flex flex-col">
        <header className="border-b border-ink-200 bg-white">
          <div className="px-4 py-2.5 flex items-center gap-3 flex-wrap">
            <h1 className="text-sm font-medium">Prosight</h1>
            <span className="text-[11px] text-ink-500">
              {summary.as_of} · model {summary.model_version}
            </span>
            <button
              onClick={() => setPage('news')}
              className="ml-auto text-[11px] px-2 py-1 rounded border border-ink-200 text-ink-600 hover:bg-ink-50"
            >
              Daily briefing →
            </button>
            <span className="text-[11px] text-ink-400">
              {summary.qualified_flagged} alerts · {summary.total_series} series
            </span>
          </div>
          <div className="px-4 py-2 border-t border-ink-100">
            <FilterBar filters={filters} setFilters={setFilters} />
          </div>
        </header>

        <div className="flex-1 overflow-y-auto px-4 py-3 bg-ink-50">
          <KPICards summary={summary} />

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5 mb-3">
            <Distribution distribution={distribution} total={summary.qualified_flagged} />
            <Top5Panel items={top5} />
          </div>

          <div className="bg-white border border-ink-200 rounded-md p-2.5 mb-3">
            <div className="flex items-center justify-between mb-2">
              <h2 className="text-[11px] font-medium text-ink-600">Hierarchy drill-down</h2>
              <span className="text-[10px] text-ink-400">
                expand any node to see its chart, drivers, and review controls
              </span>
            </div>
            <HierarchyNode
              node={tree}
              defaultOpen={true}
              filters={filters}
              onReview={() => setReviewedTick(t => t + 1)}
            />
          </div>
        </div>

        <footer className="border-t border-ink-200 bg-white px-4 py-2 flex items-center gap-2 text-[11px] text-ink-500">
          <span>Last refresh: {summary.as_of} 06:14 IST</span>
          <span className="ml-auto" />
          <button className="text-[11px] px-2 py-1 rounded border border-ink-200 text-ink-600 hover:bg-ink-50">
            Standup summary ↗
          </button>
          <button className="text-[11px] px-2 py-1 rounded border border-ink-200 text-ink-600 hover:bg-ink-50">
            Export CSV
          </button>
        </footer>
      </main>
    </div>
  )
}
