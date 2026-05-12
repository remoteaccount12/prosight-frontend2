/*
 * api.js — the ONLY file that touches the backend.
 *
 * Right now it returns the seed JSON. To switch to your real backend:
 *   1. Set VITE_API_URL in .env (e.g. VITE_API_URL=http://localhost:8000)
 *   2. Replace each function's body with the corresponding fetch() call
 *   3. The components don't change — they just call the same functions
 *
 * The shape of what these functions return is the contract with the UI.
 * Document and pin it; the backend dev implements the matching endpoints.
 */
import seed from '../data/seed.json'

const API_URL = import.meta.env.VITE_API_URL || ''

// helper: localStorage key for review state (mocked client-side until backend exists)
const REVIEW_KEY = 'prosight.reviews.v1'

function loadReviews() {
  try { return JSON.parse(localStorage.getItem(REVIEW_KEY) || '{}') } catch { return {} }
}
function saveReviews(r) {
  localStorage.setItem(REVIEW_KEY, JSON.stringify(r))
}

/* GET /api/prosight/runs/latest */
export async function getDashboard() {
  if (API_URL) {
    const res = await fetch(`${API_URL}/api/prosight/runs/latest`)
    if (!res.ok) throw new Error('failed')
    return res.json()
  }
  // Annotate tree with review state from localStorage
  const reviews = loadReviews()
  const annotate = (node) => {
    const r = reviews[node.group_id + '@' + node.date]
    return {
      ...node,
      review: r || null,
      children: (node.children || []).map(annotate),
    }
  }
  return Promise.resolve({
    summary: seed.summary,
    distribution: seed.distribution,
    top5: seed.top5,
    tree: annotate(seed.tree),
  })
}

/*
 * POST /api/prosight/anomalies/{anomaly_id}/review
 * body: { verdict: 'true_positive' | 'false_positive' | null, note?: string }
 */
export async function submitReview({ groupId, date, verdict, note }) {
  if (API_URL) {
    const res = await fetch(`${API_URL}/api/prosight/anomalies/review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ group_id: groupId, date, verdict, note }),
    })
    return res.json()
  }
  const reviews = loadReviews()
  const key = groupId + '@' + date
  if (verdict === null) delete reviews[key]
  else reviews[key] = { verdict, note: note || '', reviewed_at: new Date().toISOString() }
  saveReviews(reviews)
  return { ok: true }
}

/* Convenience used by the "Ask Optimus" button — returns a templated string only;
 * the real implementation would POST to the orchestrator. */
export async function askOptimus(query) {
  if (API_URL) {
    const res = await fetch(`${API_URL}/api/optimus/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query }),
    })
    return res.json()
  }
  // Local stub: pretend
  return { answer: `[stub] Optimus would now investigate: "${query}"` }
}
