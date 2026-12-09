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
 * Filter locations by a query. A location is included if it has a snapshot on
 * or before `asOf` and matches every provided predicate.
 *
 * @param {object} dataset — normalized dataset
 * @param {object} [query]
 * @param {number} [query.asOf] — epoch ms; default = now (latest available)
 * @param {string} [query.state] — two-letter state code
 * @param {string} [query.currency] — ISO 4217 code
 * @param {string} [query.store] — substring match on store name
 * @param {string} [query.kind] — "price-check" | "historic"; restrict to one kind
 * @returns {Array<{location: object, snapshot: object, total: number}>}
 *   Each entry pairs the location with its snapshot as of `asOf`.
 */
export function filterLocations(dataset, query = {}) {
  const asOf = query.asOf ?? Date.now();
  const out = [];

  for (const location of dataset.locations) {
    if (query.kind && location.kind !== query.kind) continue;
    if (query.state && location.state !== query.state) continue;

    const snapshot = snapshotAsOf(location, asOf);
    if (!snapshot) continue; // no data yet as of this date

    if (query.currency && snapshot.currency !== query.currency) continue;
    if (query.store && !(snapshot.store || "").toLowerCase().includes(query.store.toLowerCase())) {
      continue;
    }

    out.push({ location, snapshot, total: snapshot.total });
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
 * Summary over locations as of a date, with the labels of the extremes.
 *
 * @param {object} dataset
 * @param {object} [query] — same shape as filterLocations
 * @returns {{
 *   count:number, highest:number, lowest:number, average:number, median:number,
 *   stdev:number, maxLabel:string|null, minLabel:string|null, currency:string
 * }}
 */
export function summary(dataset, query = {}) {
  // A chosen date is a point in time, so it must span every kind; only the
  // "no date chosen" default is restricted to price-check snapshots. An
  // explicit query.kind always wins over both.
  const kind = query.kind ?? (query.asOf == null ? "price-check" : undefined);
  const rows = filterLocations(dataset, { ...query, kind });

  // Unpriced stores carry a null total; exclude them from the statistics.
  const priced = rows.filter((r) => r.total != null);
  const stats = summarize(priced.map((r) => r.total));

  let maxLabel = null;
  let minLabel = null;
  for (const r of priced) {
    if (r.total === stats.highest) maxLabel = label(r);
    if (r.total === stats.lowest) minLabel = label(r);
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
  // A chosen date is a point in time, so it must span every kind; only the
  // "no date chosen" default is restricted to price-check snapshots. An
  // explicit query.kind always wins over both.
  const kind = query.kind ?? (query.asOf == null ? "price-check" : undefined);
  const rows = filterLocations(dataset, { ...query, kind });

  // Only index the items that belong in the basket index (toy-soldiers is
  // excluded via includeInIndex:false in the catalog).
  return dataset.catalog.items
    .filter((item) => item.includeInIndex !== false)
    .map((item) => {
      const prices = [];
      for (const r of rows) {
        const p = r.snapshot.prices[item.id];
        if (p) {
          // Prefer the normalized price when the source provides one; fall back
          // to the raw price otherwise.
          const value = p.normalizedPrice ?? p.price;
          if (value != null) prices.push(value);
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
  const { locationId } = query;

  // Collect every (date -> totals) across the relevant locations.
  const byDate = new Map();

  const locations = locationId
    ? dataset.locations.filter((l) => l.id === locationId)
    : dataset.locations;

  for (const location of locations) {
    for (const s of location.snapshots) {
      if (s.total == null) continue; // unpriced stores carry no total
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
  // A chosen date is a point in time, so it must span every kind; only the
  // "no date chosen" default is restricted to price-check snapshots. An
  // explicit query.kind always wins over both.
  const kind = query.kind ?? (query.asOf == null ? "price-check" : undefined);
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
 * A human label for a location row, e.g. "Winnetka, IL (2026-11-20)".
 */
function label(row) {
  return `${locationLabel(row.location)} (${row.snapshot.date})`;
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
