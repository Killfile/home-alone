// ============================================================================
// domain/model.js — BUSINESS LOGIC over the normalized dataset.
//
// This layer NEVER touches raw YAML. It consumes only the normalized dataset
// produced by the mapping seam (data/mapping.js). That's the whole point of
// the seam: this code is stable regardless of how the YAML is shaped.
//
// Everything here is pure: given the same dataset + query, it returns the same
// result, with no I/O and no mutation of its inputs.
// ============================================================================

// ---------------------------------------------------------------------------
// Snapshot selection (the time axis)
// ---------------------------------------------------------------------------

/**
 * The most recent snapshot for a location (by ts).
 * @returns {object|null}
 */
export function latestSnapshot(location) {
  if (!location.snapshots || location.snapshots.length === 0) return null;
  // Snapshots are pre-sorted ascending by ts from the mapping layer.
  return location.snapshots[location.snapshots.length - 1];
}

/**
 * The most recent snapshot on or before `asOf` (epoch ms).
 * @returns {object|null}
 */
export function snapshotAsOf(location, asOf) {
  if (!location.snapshots || location.snapshots.length === 0) return null;
  let best = null;
  for (const s of location.snapshots) {
    if (s.ts <= asOf) best = s;
    else break; // sorted ascending, so stop at the first one after asOf
  }
  return best;
}

/**
 * Every snapshot of a location within the span [from, to] (inclusive on both
 * ends), ascending by ts. A null/undefined bound is open-ended on that side.
 * Snapshots are pre-sorted ascending, so this is a simple filter.
 * @returns {Array<object>}
 */
export function snapshotsInRange(location, from, to) {
  if (!location.snapshots || location.snapshots.length === 0) return [];
  const out = [];
  for (const s of location.snapshots) {
    if (from != null && s.ts < from) continue;
    if (to != null && s.ts > to) continue;
    out.push(s);
  }
  return out;
}

/**
 * The representative snapshot for a location within [from, to]: the latest
 * snapshot in range, or null when the location has no snapshot in range. This
 * is the generalization of snapshotAsOf to a span — it drives the map marker
 * and the ranking, while snapshotsInRange drives the popup pager and the
 * "all in range" summary.
 * @returns {object|null}
 */
export function representativeInRange(location, from, to) {
  const inRange = snapshotsInRange(location, from, to);
  return inRange.length ? inRange[inRange.length - 1] : null;
}

/**
 * The snapshots relevant to a location for a given query. A range [from, to]
 * (when either bound is present) yields every snapshot within it; otherwise the
 * query's `asOf` cutoff yields the single representative snapshot (or none);
 * and with no time constraint the latest snapshot is used.
 * @returns {Array<object>} ascending by ts
 */
export function snapshotsForLocation(location, query = {}) {
  if (query.from != null || query.to != null) {
    return snapshotsInRange(location, query.from, query.to);
  }
  if (query.asOf != null) {
    if (query.asOf === null) return [];
    const snap = snapshotAsOf(location, query.asOf);
    return snap ? [snap] : [];
  }
  const latest = latestSnapshot(location);
  return latest ? [latest] : [];
}

/**
 * The total cost of a location as of `asOf`, or null if no snapshot yet.
 * @returns {number|null}
 */
export function locationTotalAsOf(location, asOf) {
  const s = snapshotAsOf(location, asOf);
  return s ? s.total : null;
}

// ---------------------------------------------------------------------------
// Filtering
// ---------------------------------------------------------------------------

/**
 * Filter locations by a query. A location is included if it has at least one
 * snapshot in the time window and matches every provided predicate.
 *
 * The time window is a span [from, to] (inclusive on both ends) when either
 * bound is present; otherwise the `asOf` cutoff yields the single representative
 * snapshot on or before it; and with no time constraint the latest snapshot is
 * used. Each entry carries `inRange` (every snapshot in the window, ascending)
 * and `snapshot` (the representative — the latest in range — used for the map
 * marker and ranking).
 *
 * @param {object} dataset — normalized dataset
 * @param {object} [query]
 * @param {number} [query.from] — epoch ms; lower bound of the span (inclusive)
 * @param {number} [query.to] — epoch ms; upper bound of the span (inclusive)
 * @param {number} [query.asOf] — epoch ms; single point (ignored when from/to set)
 * @param {string} [query.state] — two-letter state code
 * @param {string} [query.currency] — ISO 4217 code
 * @param {string} [query.store] — substring match on store name
 * @param {string} [query.kind] — "price-check" | "historic"; restrict to one kind
 * @returns {Array<{location: object, snapshot: object, inRange: object[], total: number}>}
 *   Each entry pairs the location with its representative snapshot and the full
 *   in-range snapshot list.
 */
export function filterLocations(dataset, query = {}) {
  const out = [];

  for (const location of dataset.locations) {
    if (query.kind && location.kind !== query.kind) continue;
    if (query.state && location.state !== query.state) continue;

    // Every snapshot relevant to the query: all in-range when a [from, to]
    // span is given, otherwise the single representative (asOf or latest).
    const inRange = snapshotsForLocation(location, query);
    if (inRange.length === 0) continue; // no data in range

    // The representative is the latest snapshot in range (snapshots are
    // pre-sorted ascending by ts) — it drives the map marker and ranking,
    // and is the snapshot the currency/store filters apply to.
    const snapshot = inRange[inRange.length - 1];

    if (query.currency && snapshot.currency !== query.currency) continue;
    if (query.store && !(snapshot.store || "").toLowerCase().includes(query.store.toLowerCase())) {
      continue;
    }

    out.push({ location, snapshot, inRange, total: snapshot.total });
  }

  return out;
}

// ---------------------------------------------------------------------------
// Aggregations
// ---------------------------------------------------------------------------

/**
 * Summary statistics over a set of totals.
 * @param {number[]} totals
 * @returns {{count:number, highest:number, lowest:number, average:number,
 *            median:number, stdev:number, maxLabel?:string, minLabel?:string}}
 */
export function summarize(totals) {
  const count = totals.length;
  if (count === 0) {
    return { count: 0, highest: null, lowest: null, average: null, median: null, stdev: null };
  }

  const sorted = [...totals].sort((a, b) => a - b);
  const sum = sorted.reduce((a, b) => a + b, 0);
  const average = round2(sum / count);
  const median = count % 2 ? sorted[(count - 1) / 2] : round2((sorted[count / 2 - 1] + sorted[count / 2]) / 2);
  const variance = sorted.reduce((a, b) => a + (b - average) ** 2, 0) / count;
  const stdev = round2(Math.sqrt(variance));

  return {
    count,
    highest: sorted[count - 1],
    lowest: sorted[0],
    average,
    median,
    stdev,
  };
}

/**
 * The kind default for an aggregation.
 *
 * A time constraint — a [from, to] range or an explicit asOf — is a span of
 * time, so it must surface whatever data exists in it, including historic
 * figures that have no price-check snapshot. Only the "no time chosen" default
 * (no from, no to, no asOf) is restricted to the comparable price-check index.
 * An explicit query.kind always wins over both.
 *
 * @param {object} [query]
 * @returns {string|undefined}
 */
export function kindDefault(query = {}) {
  const noTime = query.from == null && query.to == null && query.asOf == null;
  return query.kind ?? (noTime ? "price-check" : undefined);
}

/**
 * Summary over locations in a time window, with the labels of the extremes.
 *
 * @param {object} dataset
 * @param {object} [query] — same shape as filterLocations
 * @returns {{
 *   count:number, highest:number, lowest:number, average:number, median:number,
 *   stdev:number, maxLabel:string|null, minLabel:string|null, currency:string
 * }}
 */
export function summary(dataset, query = {}) {
  // A range (or an explicit asOf) spans every kind; only the "no time chosen"
  // default is restricted to price-check snapshots. An explicit query.kind wins.
  const kind = kindDefault(query);
  const rows = filterLocations(dataset, { ...query, kind });

  // A range aggregates EVERY in-range snapshot of every location (not just the
  // representative), so the summary reflects the whole window. Unpriced
  // snapshots carry a null total and are excluded from the statistics.
  const priced = [];
  for (const r of rows) {
    for (const snap of r.inRange) {
      if (snap.total != null) {
        priced.push({ location: r.location, snapshot: snap, total: snap.total });
      }
    }
  }
  const stats = summarize(priced.map((r) => r.total));

  // The extreme labels name the snapshot that set them, by its own date.
  let maxLabel = null;
  let minLabel = null;
  for (const r of priced) {
    if (r.total === stats.highest) maxLabel = locationLabel(r.location) + ` (${r.snapshot.date})`;
    if (r.total === stats.lowest) minLabel = locationLabel(r.location) + ` (${r.snapshot.date})`;
  }

  const currency = priced[0]?.snapshot.currency ?? "USD";
  return { ...stats, maxLabel, minLabel, currency };
}

/**
 * Per-item price statistics across locations as of a date.
 *
 * @param {object} dataset
 * @param {object} [query]
 * @returns {Array<{id:string, name:string, unit:string, min:number, max:number,
 *                  average:number, count:number}>}
 */
export function perItemStats(dataset, query = {}) {
  // A range (or an explicit asOf) spans every kind; only the "no time chosen"
  // default is restricted to price-check snapshots. An explicit query.kind wins.
  const kind = kindDefault(query);
  const rows = filterLocations(dataset, { ...query, kind });

  // Only index the items that belong in the basket index (toy-soldiers is
  // excluded via includeInIndex:false in the catalog).
  return dataset.catalog.items
    .filter((item) => item.includeInIndex !== false)
    .map((item) => {
      const prices = [];
      // A range aggregates EVERY in-range snapshot of every location, so page
      // through each location's in-range snapshots rather than just its
      // representative.
      for (const r of rows) {
        for (const snap of r.inRange) {
          const p = snap.prices[item.id];
          if (p) {
            // Prefer the normalized price when the source provides one; fall
            // back to the raw price otherwise.
            const value = p.normalizedPrice ?? p.price;
            if (value != null) prices.push(value);
          }
        }
      }
      if (prices.length === 0) {
        return { id: item.id, name: item.name, unit: item.unit, min: null, max: null, average: null, count: 0 };
      }
      const s = summarize(prices);
      return {
        id: item.id,
        name: item.name,
        unit: item.unit,
        min: s.lowest,
        max: s.highest,
        average: s.average,
        count: s.count,
      };
    });
}

/**
 * Time series of totals for one location (or, if locationId is omitted, the
 * overall average total per date).
 *
 * @param {object} dataset
 * @param {object} [query]
 * @param {string} [query.locationId] — restrict to one location
 * @returns {Array<{date:string, ts:number, total:number, count:number}>}
 */
export function timeSeries(dataset, query = {}) {
  const { locationId, from, to } = query;

  // Collect every (date -> totals) across the relevant locations.
  const byDate = new Map();

  const locations = locationId
    ? dataset.locations.filter((l) => l.id === locationId)
    : dataset.locations;

  for (const location of locations) {
    for (const s of location.snapshots) {
      if (s.total == null) continue; // unpriced stores carry no total
      // A [from, to] window trims the timeline to the snapshots that fall in it
      // (inclusive on both ends); a missing bound is unbounded.
      if (from != null && s.ts < from) continue;
      if (to != null && s.ts > to) continue;
      if (!byDate.has(s.date)) byDate.set(s.date, { ts: s.ts, totals: [] });
      byDate.get(s.date).totals.push(s.total);
    }
  }

  return [...byDate.entries()]
    .map(([date, { ts, totals }]) => ({
      date,
      ts,
      total: round2(totals.reduce((a, b) => a + b, 0) / totals.length),
      count: totals.length,
    }))
    .sort((a, b) => a.ts - b.ts);
}

/**
 * Rank locations by total as of a date (highest first by default).
 *
 * @param {object} dataset
 * @param {object} [query]
 * @param {"desc"|"asc"} [order="desc"]
 * @returns {Array<{location:object, snapshot:object, total:number}>}
 */
export function rankLocations(dataset, query = {}, order = "desc") {
  // A range (or an explicit asOf) spans every kind; only the "no time chosen"
  // default is restricted to price-check snapshots. An explicit query.kind wins.
  const kind = kindDefault(query);
  const rows = filterLocations(dataset, { ...query, kind });
  // Unpriced stores carry a null total; drop them so the sort stays well-ordered.
  const priced = rows.filter((r) => r.total != null);
  priced.sort((a, b) => (order === "asc" ? a.total - b.total : b.total - a.total));
  return priced;
}

/**
 * Split ranked rows into those the map can plot (their location carries
 * coordinates) and those it can't (a missing location, or a null/missing lat or
 * lng). Rows are expected pre-sorted (from rankLocations), so each bucket keeps
 * that order. The `noCoords` bucket is what the UI lists instead of silently
 * dropping — a store like "Kroger (appears to be)" or a county-only price-check
 * still has a total and deserves to be seen.
 *
 * @param {Array<{location:object, snapshot:object, total:number}>} rows
 * @returns {{plottable: Array, noCoords: Array}}
 */
export function partitionByCoords(rows) {
  const plottable = [];
  const noCoords = [];
  for (const row of rows) {
    const loc = row.location;
    if (loc && loc.lat != null && loc.lng != null) {
      plottable.push(row);
    } else {
      noCoords.push(row);
    }
  }
  return { plottable, noCoords };
}

// ---------------------------------------------------------------------------
// Diverging baseline (national, view-independent)
//
// The map colors each marker by how its basket total compares to a stable
// national-median baseline. The baseline is computed over the FULL dataset —
// it ignores state/store filters — so a marker's color means the same thing
// no matter which slice is on screen. It still respects the time window and
// currency, so it tracks the selected period.
// ---------------------------------------------------------------------------

/**
 * The national baseline for diverging cost coloring.
 *
 * @param {object} dataset — normalized dataset
 * @param {object} [query] — same shape as filterLocations; state/store are
 *   ignored so the baseline is view-independent
 * @returns {{median:number|null, min:number|null, max:number|null,
 *            halfSpan:number, currency:string, count:number}}
 *   `halfSpan` is max(median − min, max − median), the symmetric half-width of
 *   the diverging scale; it is at least 1 so a single-value dataset never
 *   divides by zero.
 */
export function baseline(dataset, query = {}) {
  // Ignore state/store so the baseline is national; keep the time window and
  // currency so it tracks the selected period.
  const rows = rankLocations(dataset, { ...query, state: null, store: null });
  const stats = summarize(rows.map((r) => r.total));
  const halfSpan = Math.max(stats.median - stats.lowest, stats.highest - stats.median) || 1;
  const currency = rows[0]?.snapshot.currency ?? "USD";
  return {
    median: stats.median,
    min: stats.lowest,
    max: stats.highest,
    halfSpan,
    currency,
    count: stats.count,
  };
}

/**
 * Map a basket total to a diverging position in [-1, +1] relative to the
 * baseline.
 *
 *   -1  => cheapest (median − halfSpan)
 *    0  => at the national median (neutral)
 *   +1  => priciest (median + halfSpan)
 *
 * @param {number} total — basket total
 * @param {object} baseline — from baseline()
 * @returns {number} t in [-1, +1]
 */
export function divergingT(total, baseline) {
  if (!baseline || !baseline.halfSpan) return 0;
  const t = (total - baseline.median) / baseline.halfSpan;
  return Math.max(-1, Math.min(1, t));
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * The geographic descriptor for a location, e.g. "Winnetka, IL", "Adair
 * County, OK", "Phoenix, AZ". This is the "where" part of a label — the region,
 * NOT the store name: a store called "Walmart" in "Adair County, OK" must read
 * "Adair County, OK", not "Walmart, OK". When a state code is present we clean
 * the region down to "City, ST"; without one we fall back to the raw region,
 * then to the store name.
 */
export function locationLabel(location) {
  if (location.region) {
    return location.state
      ? cleanRegion(location.region) || location.name
      : `${location.name}, ${location.region}`;
  }
  if (location.state) return `${location.name}, ${location.state}`;
  return location.name;
}

/**
 * Reduce a free-text region down to a "City, ST" descriptor.
 *
 * Real regions arrive in several shapes: a clean "Winnetka, IL", a county
 * "Adair County, OK", or a full street address "606 Green Bay Rd, Winnetka,
 * IL 60093". We trim each comma-separated part, drop a leading street when
 * there are three or more parts, and strip a trailing ZIP (and optional +4)
 * from the final part.
 */
function cleanRegion(region) {
  if (!region) return "";
  const parts = region
    .split(",")
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
  if (parts.length === 0) return "";
  if (parts.length >= 3) parts.shift(); // drop the leading street
  parts[parts.length - 1] = parts[parts.length - 1].replace(/\s+\d{5}(-\d{4})?$/, "");
  return parts.join(", ");
}

function round2(n) {
  return Math.round(n * 100) / 100;
}
