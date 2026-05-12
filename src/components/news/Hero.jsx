// src/components/news/Hero.jsx

/**
 * Top hero — one-sentence bottom line, supporting detail, and an action CTA.
 * Tone (alert/watch/calm) drives accent color.
 */
export default function Hero({ hero, date, prevDate, onTriage }) {
  const tone = hero?.tone || 'calm'
  const palette = {
    alert: { bg: 'bg-red-50', accent: 'bg-red-600', text: 'text-red-800', label: 'ATTENTION' },
    watch: { bg: 'bg-amber-50', accent: 'bg-amber-600', text: 'text-amber-800', label: 'WATCH' },
    calm:  { bg: 'bg-green-50', accent: 'bg-green-600', text: 'text-green-800', label: 'CALM' },
  }[tone]

  return (
    <div className={`${palette.bg} border border-ink-200 rounded-md p-3 mb-3 flex items-start gap-3`}>
      <div className={`${palette.accent} w-1 rounded-full self-stretch flex-shrink-0`} />
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 mb-1">
          <span className={`text-[9px] font-mono ${palette.text} font-semibold tracking-wider`}>
            {palette.label}
          </span>
          <span className="text-[10px] text-ink-500 font-mono">
            {date}{prevDate && ` · vs ${prevDate}`}
          </span>
        </div>
        <div className="text-sm font-medium text-ink-900 mb-1">
          {hero?.headline || 'Loading…'}
        </div>
        {hero?.detail && (
          <div className="text-[12px] text-ink-700 leading-snug">
            {hero.detail}
          </div>
        )}
      </div>
      {hero?.cta && tone !== 'calm' && (
        <button
          onClick={onTriage}
          className={`${palette.accent} text-white text-[11px] px-3 py-1.5 rounded-md font-medium hover:opacity-90 transition-opacity flex-shrink-0 self-center`}
        >
          {hero.cta} →
        </button>
      )}
    </div>
  )
}
