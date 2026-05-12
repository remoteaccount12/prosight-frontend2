import { useState } from 'react'
import { fmtPct } from '../lib/format'
import { submitReview, askOptimus } from '../lib/api'

export default function RCAPanel({ node, parentNode, onReview }) {
  const [verdict, setVerdict] = useState(node.review?.verdict || null)
  const [showNote, setShowNote] = useState(false)
  const [note, setNote] = useState(node.review?.note || '')

  async function handleVerdict(v) {
    const newVerdict = verdict === v ? null : v
    setVerdict(newVerdict)
    await submitReview({ groupId: node.group_id, date: node.date, verdict: newVerdict, note })
    onReview?.(node, newVerdict)
  }

  async function handleAsk() {
    const q = `Investigate anomaly in ${node.label} (${node.level}) on ${node.date}: actual ${Math.round(node.actual)} vs predicted ${Math.round(node.predicted)}, deviation ${node.deviation.toFixed(2)}σ. ${node.explanation || ''}`
    const { answer } = await askOptimus(q)
    alert(answer)
  }

  return (
    <div className="space-y-3 text-[12px]">
      {node.drivers?.length > 0 && (
        <div>
          <div className="text-[9px] font-medium text-ink-400 uppercase tracking-wider mb-1">Drivers</div>
          <div className="space-y-0.5">
            {node.drivers.map((d, i) => (
              <div key={i} className="flex justify-between border-b border-ink-100 last:border-b-0 py-0.5">
                <span className="font-mono text-[11px]">{d.feature}</span>
                <span className={d.wow_pct < 0 ? 'text-red-600' : 'text-blue-600'}>
                  {fmtPct(d.wow_pct, 0)} WoW
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {node.explanation && (
        <div className="text-[11px] text-ink-600 leading-relaxed border-t border-ink-100 pt-2">
          {node.explanation}
        </div>
      )}

      {parentNode && (
        <div className="text-[10px] text-ink-400 border-t border-ink-100 pt-2">
          <span className="font-medium">Parent:</span> {parentNode.label} ({parentNode.level}) · delta {Math.round(parentNode.delta).toLocaleString()}{node.contribution_pct != null && <> — this child contributes <span className="font-medium text-ink-600">{node.contribution_pct.toFixed(1)}%</span></>}
        </div>
      )}

      <div className="flex flex-wrap gap-1.5 pt-2 border-t border-ink-100">
        <button
          onClick={() => handleVerdict('true_positive')}
          className={`text-[10px] px-2 py-1 rounded border transition ${
            verdict === 'true_positive'
              ? 'bg-green-50 text-green-600 border-green-600 font-medium'
              : 'border-ink-200 text-ink-600 hover:bg-ink-100'
          }`}
        >✓ True positive</button>
        <button
          onClick={() => handleVerdict('false_positive')}
          className={`text-[10px] px-2 py-1 rounded border transition ${
            verdict === 'false_positive'
              ? 'bg-red-50 text-red-600 border-red-600 font-medium'
              : 'border-ink-200 text-ink-600 hover:bg-ink-100'
          }`}
        >✗ False positive</button>
        <button onClick={handleAsk} className="text-[10px] px-2 py-1 rounded border border-ink-200 text-ink-600 hover:bg-ink-100">
          Ask Optimus ↗
        </button>
        <button onClick={() => setShowNote(s => !s)} className="text-[10px] px-2 py-1 rounded border border-ink-200 text-ink-600 hover:bg-ink-100">
          {showNote ? 'Hide note' : 'Add note'}
        </button>
      </div>
      {showNote && (
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          onBlur={() => submitReview({ groupId: node.group_id, date: node.date, verdict, note })}
          placeholder="Why true / false? (e.g. confirmed with ops, RX returns spike from supplier delay)"
          className="w-full text-[11px] p-2 rounded border border-ink-200 bg-white resize-y min-h-[40px]"
        />
      )}
    </div>
  )
}
