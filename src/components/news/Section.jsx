// src/components/news/Section.jsx
import { useState } from 'react'

/**
 * Collapsible section card. Header is always visible with optional badge
 * and one-line summary; body renders only when expanded.
 */
export default function Section({
  title,
  badge,            // shown next to title (number or string)
  summary,          // one-line text shown when collapsed
  defaultOpen = false,
  tone = 'neutral', // 'neutral' | 'alert' | 'watch'
  children,
}) {
  const [open, setOpen] = useState(defaultOpen)

  const toneAccent = {
    alert:   'border-l-2 border-l-red-600',
    watch:   'border-l-2 border-l-amber-600',
    neutral: '',
  }[tone] || ''

  return (
    <div className={`border border-ink-200 rounded-md mb-2 bg-white ${toneAccent} overflow-hidden`}>
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        className="w-full flex items-center justify-between px-3 py-2.5 hover:bg-ink-50 transition-colors text-left"
      >
        <div className="flex items-center gap-2 min-w-0">
          <span className={`text-[10px] text-ink-500 transition-transform ${open ? 'rotate-90' : ''}`}>
            ▶
          </span>
          <span className="text-sm font-medium text-ink-800">{title}</span>
          {badge !== undefined && badge !== null && (
            <span className="text-[10px] bg-ink-100 text-ink-600 px-1.5 py-0.5 rounded font-mono">
              {badge}
            </span>
          )}
        </div>
        {!open && summary && (
          <span className="text-[11px] text-ink-500 truncate ml-3 flex-shrink min-w-0">
            {summary}
          </span>
        )}
      </button>
      {open && (
        <div className="border-t border-ink-200 p-3">
          {children}
        </div>
      )}
    </div>
  )
}
