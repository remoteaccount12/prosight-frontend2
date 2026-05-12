# Prosight UI

React frontend for the Prosight anomaly explorer. Single-page app, hierarchical
drill-down, inline charts and RCA at every level, true/false review on every node.

## Run locally

```bash
npm install
npm run dev          # http://localhost:5173
```

That's it. No backend needed for the demo — seed data from your real anomaly
artifacts is bundled in `src/data/seed.json` (90 series across L0/L1/L2/L3,
April 1–25 2026, 28 qualified alerts on the latest day).

## Build for deployment

```bash
npm run build        # outputs to dist/
npm run preview      # serve the built bundle locally on :4173
```

## Connecting to a real backend

Everything that touches the network lives in **one file**: `src/lib/api.js`.

To switch from seed data to a live backend:

1. Set `VITE_API_URL=http://your-api-host` in a `.env` file at the project root
2. The functions in `api.js` will automatically use `fetch()` against that host
3. Components don't change — they just call `getDashboard()` and `submitReview()`
   the same way

The expected API contract is documented in `docs/db-and-api.md`.

## Project layout

```
src/
├── App.jsx                  ← shell, routing, filter state
├── lib/
│   ├── api.js               ← THE only file that talks to a backend
│   └── format.js            ← number/date formatting helpers
├── components/
│   ├── KPICards.jsx         ← top 5 metric cards
│   ├── SidePanels.jsx       ← Distribution + Top 5 panels
│   ├── FilterBar.jsx        ← score / direction / qualified filters
│   ├── HierarchyNode.jsx    ← THE recursive drill-down node
│   ├── AnomalyChart.jsx     ← Recharts actual/predicted/band/deviation chart
│   └── RCAPanel.jsx         ← drivers, hypothesis, true/false buttons, note
└── data/
    └── seed.json            ← derived from anomalies_all_levels.csv
```

## Design notes

- **Hierarchy is recursive.** `HierarchyNode` renders itself for every child,
  same component, same chart, same RCA panel, same review buttons — at every
  level (L0 → L1 → L2 → L3). Drilling 4 deep just nests 4 instances.
- **Δ shown on each row.** `Δ +1245` = actual is 1245 below predicted.
- **Contribution % shown on each child.** Tells you "this child accounts for
  18% of its parent's deviation". Only displayed on rows that have a parent.
- **Review state persists.** True/False/Note saves to localStorage in demo
  mode; switches to a `POST /api/prosight/anomalies/review` call when
  `VITE_API_URL` is set.
- **Filters apply at every level.** Setting "Score 2.0+" hides children below
  that threshold but keeps their parent visible if the parent qualifies.

## Why the bundle is 1.6 MB

The seed dataset is 3 MB of JSON (320 KB gzipped). Once you connect to a real
backend the seed import goes away and the bundle drops to ~250 KB.

## What this UI deliberately does NOT do

- No separate review queue page — review actions live inline in the hierarchy
- No BU × state heatmap — it doesn't generalize to L1/L3, distribution panel
  replaces it
- No multi-tab navigation — single explorer page, everything visible at once
