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
 * @param {string|string[]} [query.state] — two-letter state code(s); an array
 *   matches ANY of them (multi-select). A single string works as before.
 * @param {string} [query.currency] — ISO 4217 code
 * @param {string|string[]} [query.store] — store name(s); exact match
 *   on store name (case-insensitive), ANY-of when an array is given (multi-select).
 * @param {string} [query.kind] — "price-check" | "historic"; restrict to one kind
 * @returns {Array<{location: object, snapshot: object, inRange: object[], total: number}>}
 *   Each entry pairs the location with its representative snapshot and the full
 *   in-range snapshot list.
 */
// Normalize a single-value-or-list query field to a (possibly empty) list.
// Empty/missing means "no filter". Used for the multi-select state/store
// filters, which the API may deliver as a string, a repeated-param array, or
// a comma-separated string (split at the API seam).
function valueList(v) {
  if (v == null) return [];
  const list = Array.isArray(v) ? v : [v];
  return list.map((x) => String(x).trim()).filter(Boolean);
}

export function filterLocations(dataset, query = {}) {
  const out = [];
  const states = valueList(query.state);
  const stores = valueList(query.store);

  for (const location of dataset.locations) {
    if (query.kind && location.kind !== query.kind) continue;
    if (states.length && !states.includes(location.state)) continue;

    // Every snapshot relevant to the query: all in-range when a [from, to]
    // span is given, otherwise the single representative (asOf or latest).
    const inRange = snapshotsForLocation(location, query);
    if (inRange.length === 0) continue; // no data in range

    // The representative is the latest snapshot in range (snapshots are
    // pre-sorted ascending by ts) — it drives the map marker and ranking,
    // and is the snapshot the currency/store filters apply to.
    const snapshot = inRange[inRange.length - 1];

    if (query.currency && snapshot.currency !== query.currency) continue;
    if (stores.length) {
      const storeName = (snapshot.store || "").trim().toLowerCase();
      if (!stores.some((t) => storeName === t.toLowerCase())) continue;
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
 *   stdev:number, maxLabel:string|null, minLabel:string|null,
 *   maxLocationId:string|null, minLocationId:string|null, currency:string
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

  // The lowest and highest summary boxes/extremes must be strictly limited
  // to stores with valid geolocation coordinates (lat != null && lng != null).
  // If no geolocated priced locations exist, fall back to all priced locations.
  const geolocatedPriced = priced.filter(
    (r) => r.location.lat != null && r.location.lng != null
  );
  const targetPriced = geolocatedPriced.length > 0 ? geolocatedPriced : priced;
  const extremeStats = summarize(targetPriced.map((r) => r.total));

  let maxLabel = null;
  let minLabel = null;
  let maxLocationId = null;
  let minLocationId = null;

  if (extremeStats.highest != null && extremeStats.lowest != null) {
    for (const r of targetPriced) {
      const store = r.snapshot.store || r.location.name;
      const label = `${store} · ${locationLabel(r.location)} (${r.snapshot.date})`;
      if (r.total === extremeStats.highest) {
        maxLabel = label;
        maxLocationId = r.location.id;
      }
      if (r.total === extremeStats.lowest) {
        minLabel = label;
        minLocationId = r.location.id;
      }
    }
  }

  const currency = priced[0]?.snapshot.currency ?? "USD";
  return {
    ...stats,
    highest: extremeStats.highest,
    lowest: extremeStats.lowest,
    maxLabel,
    minLabel,
    maxLocationId,
    minLocationId,
    currency,
  };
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

// ---------------------------------------------------------------------------
// Diverging cost color scale (data-adaptive, colorblind-safe)
//
// Each marker is colored by where its basket total falls on a diverging scale
// anchored at the national median. The scale is data-adaptive: the outer stops
// (blue / red) appear only when the data actually reaches more than 2σ out, so
// a lopsided distribution (more headroom at the top, say) earns extra color
// there instead of wasting a fixed half-span. The stops are computed in the
// domain and shipped to the client, which only renders them.
// ---------------------------------------------------------------------------

// Colorblind-safe diverging palette (ColorBrewer-derived). Blue/teal read as
// "cool / cheaper", gray is the neutral median, orange/red read as "warm /
// pricier". The teal (#41b6c4) reads as green to most viewers but stays
// distinguishable under common color-vision deficiencies.
export const PALETTE = {
  blue: [33, 102, 172], // #2166ac
  green: [65, 182, 196], // #41b6c4 (teal — reads green, colorblind-safe)
  gray: [140, 145, 150], // #8c9196 (neutral median)
  orange: [253, 141, 60], // #fd8d3c
  red: [215, 48, 31], // #d7301f
};

/**
 * Build the active color stops for a diverging cost scale from the national
 * baseline statistics.
 *
 * Stops (ascending by value):
 *   blue   = median − 2σ,  only if min < median − σ   (a low tail exists)
 *   green  = max(min, median − σ)
 *   gray   = median
 *   orange = min(max, median + σ)
 *   red    = median + 2σ,  only if max > median + σ   (a high tail exists)
 *
 * When σ = 0 (all values equal) the scale collapses to a single neutral gray
 * stop; when the median is null (no data) there are no stops.
 *
 * @param {number} median
 * @param {number} stdev
 * @param {number} min
 * @param {number} max
 * @returns {Array<{value:number, color:number[]}>} ascending active stops
 */
export function costStops(median, stdev, min, max) {
  if (median == null) return [];
  // No spread: a single neutral gray stop at the median.
  if (!stdev || stdev <= 0) return [{ value: median, color: PALETTE.gray }];

  const lowTail = min < median - stdev; // a low tail more than 1σ below median
  const highTail = max > median + stdev; // a high tail more than 1σ above median

  const stops = [];
  if (lowTail) stops.push({ value: median - 2 * stdev, color: PALETTE.blue });
  stops.push({ value: Math.max(min, median - stdev), color: PALETTE.green });
  stops.push({ value: median, color: PALETTE.gray });
  stops.push({ value: Math.min(max, median + stdev), color: PALETTE.orange });
  if (highTail) stops.push({ value: median + 2 * stdev, color: PALETTE.red });
  return stops;
}

function rgbStr(rgb) {
  return `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`;
}

function lerpColor(a, b, f) {
  return [
    Math.round(a[0] + (b[0] - a[0]) * f),
    Math.round(a[1] + (b[1] - a[1]) * f),
    Math.round(a[2] + (b[2] - a[2]) * f),
  ];
}

/**
 * Interpolate a basket total to a color on the diverging scale.
 *
 * @param {number} total — basket total
 * @param {Array<{value:number, color:number[]}>} stops — from costStops()
 * @returns {string} an "rgb(r, g, b)" string; the neutral gray when there are
 *   no stops. Values below the first stop take the first stop's color and
 *   values above the last take the last stop's color.
 */
export function colorFor(total, stops) {
  if (!stops || stops.length === 0) return rgbStr(PALETTE.gray);
  if (total <= stops[0].value) return rgbStr(stops[0].color);
  const last = stops[stops.length - 1];
  if (total >= last.value) return rgbStr(last.color);
  for (let i = 0; i < stops.length - 1; i++) {
    const s0 = stops[i];
    const s1 = stops[i + 1];
    if (total >= s0.value && total <= s1.value) {
      const f = s1.value === s0.value ? 0 : (total - s0.value) / (s1.value - s0.value);
      return rgbStr(lerpColor(s0.color, s1.color, f));
    }
  }
  return rgbStr(last.color);
}

/**
 * The national baseline for diverging cost coloring.
 *
 * @param {object} dataset — normalized dataset
 * @param {object} [query] — same shape as filterLocations; state/store are
 *   ignored so the baseline is view-independent
 * @returns {{median:number|null, min:number|null, max:number|null,
 *            stdev:number|null, currency:string, count:number,
 *            stops:Array<{value:number, color:number[]}>,
 *            domain:(number|null)[]}}
 *   `stops` are the active color stops (value-space) and `domain` is
 *   [min, max]; both are what the client renders the legend from.
 */
export function baseline(dataset, query = {}) {
  // Ignore state/store so the baseline is national; keep the time window and
  // currency so it tracks the selected period.
  const rows = rankLocations(dataset, { ...query, state: null, store: null });
  const stats = summarize(rows.map((r) => r.total));
  const currency = rows[0]?.snapshot.currency ?? "USD";
  const stops = costStops(stats.median, stats.stdev, stats.lowest, stats.highest);
  return {
    median: stats.median,
    min: stats.lowest,
    max: stats.highest,
    stdev: stats.stdev,
    currency,
    count: stats.count,
    stops,
    domain: [stats.lowest, stats.highest],
  };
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
