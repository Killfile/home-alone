# Feature: Date Span [from, to] (replaces single point-in-time `asOf`)

Status: model layer DONE + green (2026-12-09). API + frontend next.
Recorded immediately after user Q&A because the model crashes under high memory
and these answers must not be lost.

## User's locked answers (from Q&A)

1. **Span behavior — "all snapshots in range, paged per marker":**
   - The map keeps **one marker per location** (NOT one marker per snapshot).
   - Clicking a marker opens a popup that lets the user **page forward/back
     through ALL of that location's snapshots that fall within [from, to]**.
   - **Summary cards include ALL snapshots in range** (not just the latest per
     location). So highest/lowest/avg/median/stdev are computed over every
     in-range snapshot, not one-per-location.
   - The "Cost over time" chart is constrained to the range.

2. **UI shape — "Two date pickers, 30-day default":**
   - Replace the single `#f-date` dropdown with **two `<input type="date">`
     controls: "From" and "To".**
   - Default = a **30-day lookback**: From = (latest snapshot date − 30 days),
     To = (latest snapshot date). Reset returns to the 30-day lookback.

## Data facts that ground the design (verified 2026-12-09)

- 29 distinct snapshot dates, 1990-01-01 → 2026-12-05.
- 30-day lookback [2026-11-05 .. 2026-12-05] captures **431 of 467 snapshots**
  → the default is a rich view, not blank.
- Only **2 of 465 locations** have more than one snapshot → "all in range" vs
  "latest in range" barely differs for the map/rank, but the summary must use
  ALL in-range snapshots per the user's answer.

## Consequences for the code (to implement)

- **model.js**: generalize `snapshotAsOf(location, asOf)` to a range.
  - `snapshotsInRange(location, from, to)` → all snapshots with `from <= ts <= to`
    (inclusive both ends), sorted ascending by ts.
  - `filterLocations` must return, per location, the list of in-range snapshots
    (or a representative latest-in-range for the map marker + a list for paging).
    Decided: keep one row per location; the row carries the in-range snapshot
    list (for popup paging) and a representative total (latest in range) for
    ranking.
  - `summary` / `perItemStats`: flatten ALL in-range snapshots across locations
    (not one-per-location).
  - `timeSeries`: constrain points to [from, to].
  - `rankLocations`: rank by the representative total (latest in range).
- **api.js**: `asOfFromQuery` → `rangeFromQuery` parsing `?from` / `?to`
  (YYYY-MM-DD, inclusive). Default = 30-day lookback from the dataset's latest
  date. `domainQuery` returns `{ from, to, state, currency, store }`.
  - `/api/dates` should also expose `earliest` (for the From picker's min).
  - `/api/rank` rows must carry the in-range snapshot list so the popup can page.
    Keep the existing `{ rows, noCoords }` contract; add the snapshot list
    additively (e.g. `snapshots: [...]` per row, or a separate endpoint).
- **public/app.js + index.html**: two date pickers; `state.filters` gains
  `from`/`to`; `buildQuery` sets `from`/`to`; `populateFilters` sets the
  30-day default; the map popup gets prev/next paging over the in-range
  snapshots.
- **test/model.test.js**: update the time-axis tests (snapshotAsOf,
  filterLocations asOf cases, summary kind-default cases) to the range model.

## Model layer DONE (2026-12-09, 59/59 tests green)

- `snapshotsInRange(location, from, to)` — all snapshots with `from <= ts <= to`
  (inclusive both ends), ascending by ts.
- `representativeInRange(location, from, to)` — last of `snapshotsInRange`, or null.
- `snapshotsForLocation(location, query)` — routes on query: an `asOf`/range
  yields in-range snapshots; no time constraint yields the latest snapshot.
- `filterLocations` returns NESTED `{ location, snapshot, inRange, total }`:
  `snapshot` = representative (latest in range, for marker/ranking), `inRange` =
  all in-range snapshots (for the popup pager); currency/store filtered on the
  representative.
- `kindDefault(query)` helper (exported): `query.kind ?? ((from==null && to==null
  && asOf==null) ? "price-check" : undefined)`. A range OR an explicit asOf spans
  every kind; only a *missing* time constraint forces price-check. Used by
  `summary`/`perItemStats`/`rankLocations`.
- `summary` flattens `inRange` into priced entries `{location, snapshot, total}`,
  skips null totals, builds per-snapshot labels inline as
  `${locationLabel(location)} (${snap.date})`, currency from first entry.
- `perItemStats` flattens `inRange`, reading `snap.prices[item.id]` per snapshot.
- `timeSeries` filters each `location.snapshots` by `s.ts` bounds inline (does
  NOT go through `filterLocations`); missing bound = unbounded.
- `rankLocations` ranks by the representative via `filterLocations` + `kindDefault`.
- Dead code removed: `label(row)` (was only used by old `summary`; API uses
  `locationLabel(r.location)` directly).
- New tests (5): summary range ×2, perItemStats range, timeSeries range,
  rankLocations range. `node --test test/model.test.js` = 46/46; `npm test` = 59/59.

## Open sub-decisions — RESOLVED (2026-12-09)

- **Per-row in-range payload for the popup pager:** `/api/rank` stays LEAN
  (no snapshot list added). The frontend already has `state.locationById` from
  `/api/locations`, so the popup pages through a location's in-range snapshots
  from that full dataset, filtering to the active `[from, to]`. Keeps `/api/rank`
  small (rows carry only `id,name,state,store,date,total,currency,label`).
- **Kind default:** RESOLVED as `kindDefault(query)` — a range OR an explicit
  `asOf` spans every kind; only a *missing* time constraint forces price-check.
  Implemented + tested (3 summary kind-default tests kept green, plus 2 new range
  tests).

## Verification (per the crash-safe, step-by-step rule)

- `npm test` after each module.
- `npm run validate` (226 files, 0 warnings expected).
- Smoke test on a non-3000 port (3997/3998) with the self-contained
  start/poll/curl/kill pattern.
