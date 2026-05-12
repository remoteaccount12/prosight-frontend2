# Prosight — database + API contract

This document spells out **how to store the data** that `prosight-infer` produces,
and **how the frontend talks to it** through the backend.

The frontend in this repo already calls these endpoints. It's mocked against
seed JSON for now; pointing it at the real backend is one env-var flip.

---

## The flow at a glance

```
06:00 IST  — Snowflake/Databricks refresh completes
06:05 IST  — prosight-infer runs (your existing pipeline)
              └─ writes outputs/anomalies_all_levels.csv
06:08 IST  — db_writer.py reads that CSV and inserts into Postgres
              └─ creates 1 row in prosight_runs
              └─ creates ~50–200 rows in prosight_anomalies
              └─ creates ~150–600 rows in prosight_drivers
06:10 IST  — frontend loads → backend reads from Postgres → user sees today's report
```

The CSV stays as-is (good for ad-hoc analysis, audit, ML retraining).
Postgres is a fast read replica for the frontend.

---

## Schema

### Table 1 — `prosight_runs`

One row per inference job. The "header" record.

```sql
CREATE TABLE prosight_runs (
  run_id            UUID            PRIMARY KEY DEFAULT gen_random_uuid(),
  run_date          DATE            NOT NULL,
  run_type          VARCHAR(20)     NOT NULL,           -- 'daily_cron' or 'automl'
  model_version     VARCHAR(50)     NOT NULL,
  status            VARCHAR(20)     NOT NULL,           -- 'running' | 'completed' | 'failed'
  started_at        TIMESTAMPTZ     NOT NULL,
  completed_at      TIMESTAMPTZ,
  total_series      INT,
  total_flagged     INT,
  qualified_flagged INT,
  artifact_path     TEXT,                                -- where the source CSV lives
  error_message     TEXT,
  UNIQUE (run_date, run_type)
);
```

Example row:

| run_id | run_date | run_type | model_version | status | total_flagged | qualified_flagged |
|---|---|---|---|---|---|---|
| 3fa85f64-… | 2026-04-25 | daily_cron | v2_apr27 | completed | 56 | 28 |

### Table 2 — `prosight_anomalies`

One row per (series × date). The big table — Page 1 reads from here.

```sql
CREATE TABLE prosight_anomalies (
  id                  BIGSERIAL       PRIMARY KEY,
  run_id              UUID            NOT NULL REFERENCES prosight_runs(run_id),
  run_date            DATE            NOT NULL,         -- denormalized from runs

  -- series identity
  level               VARCHAR(20)     NOT NULL,         -- L0_total | L1_single | L2_pair | L3_full
  group_id            TEXT            NOT NULL,         -- e.g. bu_state::Pharmacy|karnataka
  obs_date            DATE            NOT NULL,         -- the actual observation date

  -- denormalized dimensions for fast filter (parsed from group_id at write time)
  dim_bu              TEXT,
  dim_state           TEXT,
  dim_channel         TEXT,
  dim_category        TEXT,
  dim_customer_type   TEXT,
  dim_coupon          TEXT,
  dim_payment         TEXT,

  -- forecast
  actual              FLOAT           NOT NULL,
  predicted           FLOAT           NOT NULL,
  lower_band          FLOAT           NOT NULL,
  upper_band          FLOAT           NOT NULL,
  rmse                FLOAT           NOT NULL,

  -- anomaly signal
  deviation           FLOAT           NOT NULL,         -- in σ units
  direction           VARCHAR(10)     NOT NULL,         -- 'drop' | 'spike' | 'normal'
  is_anomaly          BOOLEAN         NOT NULL,
  anomaly_score       FLOAT           NOT NULL,

  -- persistence
  current_streak      INT             NOT NULL DEFAULT 0,
  longest_streak      INT             NOT NULL DEFAULT 0,
  anomaly_ratio       FLOAT           NOT NULL DEFAULT 0,

  -- WoW
  wow_actual          FLOAT,
  wow_change_pct      FLOAT,
  wow_baseline_flag   BOOLEAN         DEFAULT FALSE,

  -- explainability + qualification
  explanation         TEXT,
  smape               FLOAT,
  smape_qualified     BOOLEAN         NOT NULL DEFAULT FALSE,
  model_version       VARCHAR(50),

  UNIQUE (run_date, level, group_id, obs_date)
);

CREATE INDEX idx_anomalies_run_date    ON prosight_anomalies (run_date);
CREATE INDEX idx_anomalies_level       ON prosight_anomalies (level);
CREATE INDEX idx_anomalies_score       ON prosight_anomalies (anomaly_score DESC);
CREATE INDEX idx_anomalies_dim_bu      ON prosight_anomalies (dim_bu);
CREATE INDEX idx_anomalies_dim_state   ON prosight_anomalies (dim_state);
CREATE INDEX idx_anomalies_flagged     ON prosight_anomalies (is_anomaly, smape_qualified);
```

Example row (one of the actual rows in your CSV):

| level | group_id | obs_date | actual | predicted | deviation | anomaly_score | current_streak | direction | smape_qualified |
|---|---|---|---|---|---|---|---|---|---|
| L2_pair | bu_category::Pharmacy\|RX | 2026-04-25 | 12351 | 14277.8 | -2.69 | 4.16 | 4 | drop | true |

### Table 3 — `prosight_drivers`

Parsed-out drivers per anomaly. Lets the frontend show ranked driver lists
without parsing the `explanation` text on every render.

```sql
CREATE TABLE prosight_drivers (
  id                BIGSERIAL       PRIMARY KEY,
  anomaly_id        BIGINT          NOT NULL REFERENCES prosight_anomalies(id) ON DELETE CASCADE,
  run_date          DATE            NOT NULL,

  feature           TEXT            NOT NULL,           -- e.g. 'rr_gmv'
  wow_change_pct    FLOAT,
  model_importance  FLOAT,                              -- TFT attention/importance, 0-1
  driver_rank       INT             NOT NULL            -- 1 = top driver
);

CREATE INDEX idx_drivers_anomaly_id ON prosight_drivers (anomaly_id);
```

Example rows for the Pharmacy|RX anomaly above:

| anomaly_id | feature | wow_change_pct | driver_rank |
|---|---|---|---|
| 821 | rr_gmv | -50.0 | 1 |
| 821 | delivered_gmv | -14.0 | 2 |

### Table 4 — `prosight_reviews`

User triage actions — true positive / false positive / note.

```sql
CREATE TABLE prosight_reviews (
  id            BIGSERIAL       PRIMARY KEY,
  anomaly_id    BIGINT          NOT NULL REFERENCES prosight_anomalies(id),
  user_id       VARCHAR(64)     NOT NULL,
  verdict       VARCHAR(20),                           -- 'true_positive' | 'false_positive' | NULL
  note          TEXT,
  reviewed_at   TIMESTAMPTZ     NOT NULL DEFAULT now(),
  UNIQUE (anomaly_id, user_id)                         -- one verdict per user per anomaly
);

CREATE INDEX idx_reviews_anomaly ON prosight_reviews (anomaly_id);
CREATE INDEX idx_reviews_user    ON prosight_reviews (user_id, reviewed_at DESC);
```

These reviews are the training data for v3 of the model — false positives
mean the band is too tight, true positives confirm thresholds.

---

## The CSV → DB writer

Lives at `prosight/jobs/db_writer.py`. Run it after `prosight-infer` in cron.

```python
import pandas as pd, psycopg2, os
from datetime import datetime
from prosight import config as cfg

def parse_dimensions(group_id: str) -> dict:
    """Split 'bu_state::Pharmacy|karnataka' into dim columns."""
    if '::' not in group_id:
        return {}
    prefix, values = group_id.split('::', 1)
    keys = prefix.split('_')               # ['bu', 'state']
    vals = values.split('|')               # ['Pharmacy', 'karnataka']
    return dict(zip(keys, vals))

def parse_drivers(explanation: str) -> list[dict]:
    if not isinstance(explanation, str) or ':' not in explanation:
        return []
    _, rest = explanation.split(':', 1)
    out = []
    for i, part in enumerate(p.strip() for p in rest.split(';') if p.strip()):
        toks = part.split()
        if len(toks) >= 2:
            try:
                out.append({
                    'feature': toks[0],
                    'wow_pct': float(toks[1].replace('%', '')),
                    'rank': i + 1,
                })
            except ValueError:
                pass
    return out

def main():
    df = pd.read_csv(cfg.combined_anomaly_path())
    run_date = df['date'].max()
    model_version = df['version'].iloc[0]

    conn = psycopg2.connect(os.environ['POSTGRES_URL'])
    with conn, conn.cursor() as cur:
        # 1. insert run
        cur.execute("""
            INSERT INTO prosight_runs (run_date, run_type, model_version, status,
                                       started_at, completed_at,
                                       total_series, total_flagged, qualified_flagged,
                                       artifact_path)
            VALUES (%s, 'daily_cron', %s, 'completed',
                    now(), now(), %s, %s, %s, %s)
            ON CONFLICT (run_date, run_type) DO UPDATE
              SET completed_at = EXCLUDED.completed_at,
                  total_series = EXCLUDED.total_series,
                  total_flagged = EXCLUDED.total_flagged,
                  qualified_flagged = EXCLUDED.qualified_flagged
            RETURNING run_id
        """, (
            run_date, model_version,
            df['group_id'].nunique(),
            int(df['is_anomaly'].sum()),
            int((df['is_anomaly'] & df['smape_qualified']).sum()),
            str(cfg.combined_anomaly_path()),
        ))
        run_id = cur.fetchone()[0]

        # 2. insert anomalies
        for _, r in df.iterrows():
            dims = parse_dimensions(r['group_id'])
            cur.execute("""
                INSERT INTO prosight_anomalies (
                    run_id, run_date, level, group_id, obs_date,
                    dim_bu, dim_state, dim_channel, dim_category,
                    dim_customer_type, dim_coupon, dim_payment,
                    actual, predicted, lower_band, upper_band, rmse,
                    deviation, direction, is_anomaly, anomaly_score,
                    current_streak, longest_streak, anomaly_ratio,
                    wow_actual, wow_change_pct, wow_baseline_flag,
                    explanation, smape, smape_qualified, model_version
                ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s,
                          %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s,
                          %s, %s, %s, %s, %s, %s, %s)
                ON CONFLICT (run_date, level, group_id, obs_date) DO UPDATE
                  SET actual = EXCLUDED.actual,
                      predicted = EXCLUDED.predicted,
                      anomaly_score = EXCLUDED.anomaly_score
                RETURNING id
            """, (
                run_id, run_date, r['level'], r['group_id'], r['date'],
                dims.get('bu'), dims.get('state'), dims.get('channel'),
                dims.get('category'), dims.get('customer_type_basis'),
                dims.get('coupon_flag'), dims.get('payment_method'),
                r['actual'], r['predicted'], r['lower'], r['upper'], r['rmse'],
                r['deviation'], r['direction'], bool(r['is_anomaly']),
                r['anomaly_score'], int(r['current_streak']), int(r['longest_streak']),
                r['anomaly_ratio'],
                None if pd.isna(r.get('wow_actual')) else r['wow_actual'],
                None if pd.isna(r.get('wow_change_pct')) else r['wow_change_pct'],
                bool(r.get('wow_baseline_flag', False)),
                None if pd.isna(r.get('explanation')) else r['explanation'],
                None if pd.isna(r.get('smape')) else r['smape'],
                bool(r['smape_qualified']),
                r['version'],
            ))
            anomaly_id = cur.fetchone()[0]

            # 3. insert drivers
            for d in parse_drivers(r.get('explanation', '')):
                cur.execute("""
                    INSERT INTO prosight_drivers
                      (anomaly_id, run_date, feature, wow_change_pct, driver_rank)
                    VALUES (%s, %s, %s, %s, %s)
                """, (anomaly_id, run_date, d['feature'], d['wow_pct'], d['rank']))
    conn.close()

if __name__ == '__main__':
    main()
```

Then add to cron:

```cron
30 0 * * *  prosight  cd /var/lib/prosight && prosight-infer && python -m prosight.jobs.db_writer
```

---

## API endpoints the frontend expects

The frontend's `src/lib/api.js` makes these calls when `VITE_API_URL` is set.

### `GET /api/prosight/runs/latest`

Returns the full dashboard payload — summary stats, distribution, top-5,
and the recursive tree. **One endpoint, one round-trip.**

Response shape (matches `src/data/seed.json`):

```json
{
  "summary": {
    "as_of": "2026-04-25",
    "model_version": "v2_apr27",
    "qualified_flagged": 28,
    "drops": 28, "spikes": 0,
    "sustained_3plus": 6,
    "new_today": 18, "resolved_today": 1,
    "pending_review": 28, "reviewed": 0,
    "total_series": 90
  },
  "distribution": {
    "by_severity": { "high": 4, "med": 22, "low": 2 },
    "by_level":    { "L0_total": 0, "L1_single": 8, "L2_pair": 13, "L3_full": 7 }
  },
  "top5": [
    { "group_id": "bu_category::Pharmacy|RX", "level": "L2_pair",
      "anomaly_score": 4.16, "direction": "drop", "current_streak": 4,
      "history_scores": [-0.4, -1.1, -1.6, -2.16, -1.72, -2.69, -2.7] }
  ],
  "tree": {
    "group_id": "total::TOTAL",
    "level": "L0_total",
    "label": "TOTAL",
    "delta": 5646.1,
    "actual": 27000, "predicted": 32646,
    "anomaly_score": 1.0,
    "history": [ /* 25 rows of {date, actual, predicted, lower, upper, is_anomaly, deviation} */ ],
    "drivers": [{"feature":"rr_gmv","wow_pct":-30,"rank":1}],
    "explanation": "drop likely driven by: …",
    "review": null,
    "children": [
      {
        "group_id": "bu::Pharmacy",
        "level": "L1_single",
        "label": "Pharmacy",
        "contribution_pct": 65.4,
        "delta": 3690.4,
        /* …same shape, recursive… */
        "children": [ /* L2 */ ]
      }
    ]
  }
}
```

### Server SQL for the tree

This is the part that requires actual query work. The CSV writer flattens
everything; the tree is rebuilt server-side at read time:

```sql
-- fetch every flagged row for today (parents and children)
SELECT id, level, group_id, dim_bu, dim_state, ...,
       actual, predicted, lower_band, upper_band, rmse, deviation,
       anomaly_score, current_streak, direction, smape_qualified, explanation
  FROM prosight_anomalies
 WHERE run_date = CURRENT_DATE
 ORDER BY level, anomaly_score DESC;
```

Then in app code, walk each level (`L0` → `L1` → `L2` → `L3`) and attach
children to parents using token matching (a child's `dim_*` columns must
include all of the parent's `dim_*` values). The seed-data builder script
in `scripts/build_seed.py` shows exactly how — port that logic to your
backend.

The 25-day `history` for each node comes from a second query:

```sql
SELECT date, actual, predicted, lower_band, upper_band, deviation, is_anomaly
  FROM prosight_anomalies
 WHERE group_id = $1
   AND obs_date BETWEEN $2 AND $3
 ORDER BY obs_date;
```

### `POST /api/prosight/anomalies/review`

```json
// Request
{
  "group_id": "bu_category::Pharmacy|RX",
  "date": "2026-04-25",
  "verdict": "true_positive",            // or "false_positive" or null to clear
  "note": "Confirmed with ops, RX returns spike from supplier delay"
}

// Response
{ "ok": true, "review_id": 442 }
```

Server SQL:

```sql
INSERT INTO prosight_reviews (anomaly_id, user_id, verdict, note)
  SELECT id, $1, $2, $3
    FROM prosight_anomalies
   WHERE group_id = $4 AND obs_date = $5
ON CONFLICT (anomaly_id, user_id) DO UPDATE
  SET verdict = EXCLUDED.verdict,
      note = EXCLUDED.note,
      reviewed_at = now();
```

### `POST /api/optimus/chat` (optional)

The "Ask Optimus" button currently shows an alert in demo mode. Wire it to
your orchestrator endpoint when ready.

---

## Why this split

- **The CSV is still the source of truth.** Models, audits, retraining all
  read from the artifact file. The DB is a denormalized read replica.
- **Dimensions are denormalized at write time.** Parsing `group_id` strings
  on every page-load query would be slow and ugly. Doing it once in the
  writer is cheap.
- **Drivers as a separate table.** Lets the frontend table view show only
  the top driver inline (one JOIN with `driver_rank = 1`), and fetch the
  full list only when an RCA panel opens.
- **Reviews are append-only with a unique key per (anomaly, user).** A user
  can change their verdict; we just `ON CONFLICT … DO UPDATE`.

---

## Sizing

For 90 series × 25 days × 1 daily run = ~2250 rows per day in
`prosight_anomalies`. Drivers add ~5000 rows per day. At a year that's:

- 820K anomaly rows
- 1.8M driver rows
- 365 run rows

A modest Postgres instance (db.t3.medium) handles this comfortably.
Keep 90 days of full history online; archive the rest to S3 if needed.
