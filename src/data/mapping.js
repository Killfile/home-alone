// ============================================================================
// data/mapping.js — THE MAPPING SEAM.
//
// This is the single place that knows the raw YAML shape. It turns
//   raw YAML  ->  a clean, normalized dataset
//
// Everything downstream (domain logic, the API, the frontend) consumes ONLY
// the normalized shape below and never sees raw YAML. That's the whole point
// of the seam: when the YAML format changes, this is the one file to update.
//
// The new data standard (data/prices.schema.json) is FILE-CENTRIC: one file per
// (date, region) price check, or per store / per topic for historic. Each file
// declares its own currency + basket and is self-describing. The mapping
// dispatches on the file's shape:
//
//   stores[]        -> price-check: flatten each store into a location.
//   entries[]       -> historic:    flatten each entry into a location.
//   inflation_only[]-> inflation:   a separate time series of modelled values.
//
// The normalized dataset shape (stable contract for the rest of the app):
//
//   {
//     catalog:  { version, items[], byId: Map, itemCount },
//     locations: [ { id, name, kind, store, storeType, state, region,
//                    country, lat, lng, address, source, sourceUrl,
//                    snapshots: [ { date, ts, store, currency, source,
//                                  prices: { [itemId]: { price, normalizedPrice,
//                                                        unit, product,
//                                                        includeInIndex,
//                                                        source, notes, url, was } },
//                                  total, totalRaw, itemCount, complete, notes } ] } ],
//     inflation: [ { year, value, source, alsoReported } ],
//     meta:     { loadedAt, locationCount, snapshotCount, inflationCount,
//                 files, warnings }
//   }
//
// `kind` is 'price-check' or 'historic' and tags both the location and its
// snapshots. Price-check locations feed ranking / summary / per-item stats;
// historic locations feed the time series only. Inflation is a separate array.
//
// Pure: given the same raw input + catalog, it returns the same output, with
// no I/O and no mutation of its inputs.
// ============================================================================

import crypto from "node:crypto";

// ---------------------------------------------------------------------------
// Shape dispatch
// ---------------------------------------------------------------------------

/**
 * Classify a raw file by its top-level shape (first-match, mirroring
 * validate.py's dispatch: stores > entries > inflation_only).
 * @returns {"price-check"|"historic"|"inflation"|null}
 */
export function classify(raw) {
  if (!raw || typeof raw !== "object") return null;
  if (Array.isArray(raw.stores)) return "price-check";
  if (Array.isArray(raw.entries)) return "historic";
  if (Array.isArray(raw.inflation_only)) return "inflation";
  return null;
}

// ---------------------------------------------------------------------------
// Catalog
// ---------------------------------------------------------------------------

/**
 * Normalize a static catalog (from data/catalog.js) into the shape the rest of
 * the app expects. The catalog is now a fixed constant, not a YAML file, so
 * this is a thin pass-through that adds the byId index + itemCount.
 *
 * @param {object} catalog — { version, items[] }
 * @returns {{version:number, items:Array, byId:Map, itemCount:number}}
 */
export function normalizeCatalog(catalog) {
  const items = (catalog.items || []).map((it) => ({
    id: it.id,
    name: it.name,
    unit: it.unit ?? null,
    quantity: it.quantity ?? 1,
    includeInIndex: it.includeInIndex ?? true,
  }));

  const byId = new Map(items.map((it) => [it.id, it]));
  return {
    version: catalog.version ?? 1,
    items,
    byId,
    itemCount: items.length,
  };
}

// ---------------------------------------------------------------------------
// Price-check files -> locations
// ---------------------------------------------------------------------------

/**
 * Map a price-check file (top-level `stores[]`) into locations. Each store
 * becomes a location; stores are aggregated by identity (name + normalized
 * address) so the same store appearing in more than one file collapses to one
 * location with one snapshot per date.
 *
 * @param {object} raw — the parsed price-check file
 * @param {string} file — the source file name
 * @param {object} catalog — normalized catalog (for units + the index items)
 * @param {Array} warnings — accumulator for non-fatal issues
 * @returns {Array} locations (each with a single snapshot for this file's date)
 */
function mapPriceCheckFile(raw, file, catalog, warnings) {
  const date = raw.date;
  const ts = toEpochMs(date);
  const region = raw.region ?? null;
  const state = deriveState(region);
  const currency = raw.currency ?? "USD";
  const dateStr = isoDate(date);

  const indexItems = catalog.items.filter((it) => it.includeInIndex);
  const indexItemIds = new Set(indexItems.map((it) => it.id));

  return (raw.stores || []).map((store, i) => {
    const name = store.name ?? `unnamed store ${i + 1} (${file})`;
    const address = store.address ?? null;
    const key = locationKey("price-check", name, address, store.store_type);

    const prices = mapPriceMap(store.prices, catalog, file, store.name, warnings);
    const pricedCount = countPriced(prices, indexItemIds);
    const complete = indexItems.every((it) => {
      const p = prices[it.id];
      return p && (p.normalizedPrice ?? p.price) != null;
    });

    const snapshot = {
      date: dateStr,
      ts,
      store: store.name ?? null,
      currency,
      source: store.source ?? null,
      sourceUrl: store.source_url ?? null,
      prices,
      // The comparable index total is the normalized 9-item total; the raw
      // shelf total is kept alongside as a secondary figure.
      total: num(store.total_9_items_normalized),
      totalRaw: num(store.total_9_items),
      itemCount: pricedCount,
      complete,
      notes: store.note ?? null,
      kind: "price-check",
    };

    return {
      id: key,
      name,
      kind: "price-check",
      store: store.name ?? null,
      storeType: store.store_type ?? null,
      state,
      region,
      country: "US",
      lat: num(store.latitude),
      lng: num(store.longitude),
      address,
      source: store.source ?? null,
      sourceUrl: store.source_url ?? null,
      snapshots: [snapshot],
    };
  });
}

// ---------------------------------------------------------------------------
// Historic files -> locations
// ---------------------------------------------------------------------------

/**
 * Map a historic file (top-level `entries[]`) into locations. Each entry is a
 * single historical pricing by someone else; it becomes a location (kind
 * 'historic') with one snapshot. Entries are aggregated by identity so a store
 * with multiple dated entries collapses to one location with several snapshots.
 *
 * @param {object} raw — the parsed historic file
 * @param {string} file — the source file name
 * @param {object} catalog — normalized catalog (for units)
 * @param {Array} warnings — accumulator for non-fatal issues
 * @returns {Array} locations
 */
function mapHistoricFile(raw, file, catalog, warnings) {
  const currency = raw.currency ?? "USD";

  return (raw.entries || []).map((entry, i) => {
    // A historic entry carries its own store + address (unlike a price-check
    // store). Fall back to the reporter when the store is unstated.
    const name = entry.store || entry.who || `historic entry ${i + 1} (${file})`;
    const address = entry.address ?? null;
    const key = locationKey("historic", name, address, entry.store_type);

    const prices = mapPriceMap(entry.items, catalog, file, name, warnings, {
      brandExempt: true,
    });
    const pricedCount = countPriced(prices, null);

    const snapshot = {
      date: isoDate(entry.date),
      ts: toEpochMs(entry.date),
      store: entry.store ?? null,
      currency,
      source: entry.source ?? null,
      sourceUrl: entry.source_url ?? null,
      prices,
      // Historic totals are reported as-is (METHODOLOGY §7); no normalization.
      total: num(entry.total),
      totalRaw: null,
      itemCount: pricedCount,
      complete: false,
      notes: entry.total_note || entry.note || null,
      who: entry.who ?? null,
      verification: entry.verification ?? null,
      kind: "historic",
    };

    return {
      id: key,
      name,
      kind: "historic",
      store: entry.store ?? null,
      storeType: entry.store_type ?? null,
      state: deriveState(address),
      region: address,
      country: "US",
      lat: num(entry.latitude),
      lng: num(entry.longitude),
      address,
      source: entry.source ?? null,
      sourceUrl: entry.source_url ?? null,
      snapshots: [snapshot],
    };
  });
}

// ---------------------------------------------------------------------------
// Inflation-only files -> inflation series
// ---------------------------------------------------------------------------

/**
 * Map an inflation-only file (top-level `inflation_only[]`) into a flat list of
 * modelled values. These are NOT store pricings; they feed a separate
 * /api/inflation endpoint and never mix with real visits.
 *
 * @param {object} raw — the parsed inflation-only file
 * @returns {Array<{year:*, value:number, source:string, alsoReported:Array}>}
 */
function mapInflationFile(raw) {
  return (raw.inflation_only || []).map((row) => ({
    year: row.year ?? null,
    value: num(row.value),
    source: row.source ?? null,
    alsoReported: row.also_reported ?? null,
  }));
}

// ---------------------------------------------------------------------------
// Price-map mapping (shared by price-check stores and historic entries)
// ---------------------------------------------------------------------------

/**
 * Map a raw per-item price map (keyed by item id) into the normalized shape.
 *
 * @param {object|null} rawPrices — { [itemId]: { price, normalized_price, ... } }
 * @param {object} catalog — normalized catalog
 * @param {string} file — source file (for warnings)
 * @param {string} storeLabel — store name (for warnings)
 * @param {Array} warnings — accumulator
 * @param {object} [opts]
 * @param {boolean} [opts.brandExempt] — historic entries are brand-exempt; the
 *   mapping still records whatever the file says, it just never rejects.
 * @returns {object} { [itemId]: { price, normalizedPrice, unit, product,
 *   includeInIndex, source, notes, url, was } }
 */
function mapPriceMap(rawPrices, catalog, file, storeLabel, warnings, opts = {}) {
  const out = {};
  if (!rawPrices || typeof rawPrices !== "object") return out;

  for (const [itemId, entry] of Object.entries(rawPrices)) {
    if (entry == null) {
      // A null item within a present price map is a malformed entry; the
      // schema rejects it, but tolerate it here so one bad item doesn't drop
      // the whole store.
      warnings.push(`skipped null price entry for ${itemId} in ${file}`);
      continue;
    }
    const catItem = catalog.byId.get(itemId);
    const price = num(entry.price);
    const normalizedPrice = num(entry.normalized_price);
    out[itemId] = {
      price,
      normalizedPrice,
      // Prefer the catalog unit; fall back to a per-item unit if present.
      unit: catItem?.unit ?? entry.unit ?? null,
      product: entry.product ?? null,
      includeInIndex: entry.include_in_index ?? catItem?.includeInIndex ?? true,
      source: entry.source ?? null,
      notes: entry.normalized_note || entry.note || null,
      url: entry.url ?? null,
      was: num(entry.was),
    };
  }
  return out;
}

// ---------------------------------------------------------------------------
// Build the full dataset
// ---------------------------------------------------------------------------

/**
 * Turn raw loaded data into the normalized dataset.
 *
 * @param {object} raw — { files: [{ file, raw }] }
 * @param {object} catalog — normalized catalog
 * @returns {object} normalized dataset
 */
export function buildDataset(raw, catalog) {
  const files = raw.files || [];
  const warnings = [];

  // Aggregate locations by identity so the same store/entry appearing in more
  // than one file collapses to a single location with one snapshot per date.
  const byKey = new Map();
  const inflation = [];
  let fileCount = 0;

  for (const { file, raw: r } of files) {
    const kind = classify(r);
    if (kind === null) {
      warnings.push(`unrecognized file shape (no stores/entries/inflation_only): ${file}`);
      continue;
    }
    fileCount++;

    if (kind === "inflation") {
      for (const row of mapInflationFile(r)) inflation.push(row);
      continue;
    }

    const locations =
      kind === "price-check"
        ? mapPriceCheckFile(r, file, catalog, warnings)
        : mapHistoricFile(r, file, catalog, warnings);

    for (const loc of locations) {
      const existing = byKey.get(loc.id);
      if (!existing) {
        byKey.set(loc.id, loc);
        continue;
      }
      // Merge snapshots by date. If the same date already exists, keep the one
      // that has coordinates (or the first, as a stable tiebreak).
      for (const snap of loc.snapshots) {
        const idx = existing.snapshots.findIndex((s) => s.date === snap.date);
        if (idx === -1) {
          existing.snapshots.push(snap);
        } else if (existing.snapshots[idx].lat == null && snap.lat != null) {
          existing.snapshots[idx] = snap;
        }
      }
      // Backfill any location-level field that was null on the first occurrence.
      backfill(existing, loc);
    }
  }

  const locations = [...byKey.values()];
  for (const loc of locations) {
    loc.snapshots.sort((a, b) => (a.ts ?? 0) - (b.ts ?? 0));
  }

  const snapshotCount = locations.reduce((n, l) => n + l.snapshots.length, 0);

  // The latest snapshot timestamp (epoch ms) across the whole dataset. Because
  // every location's snapshots are sorted ascending, the last snapshot of the
  // last location with any snapshots is the newest. This anchors the API's
  // default 30-day lookback so it is relative to the data, not wall-clock "now".
  let latestDate = null;
  for (const loc of locations) {
    const snaps = loc.snapshots;
    if (snaps.length === 0) continue;
    const ts = snaps[snaps.length - 1].ts;
    if (ts != null && (latestDate == null || ts > latestDate)) latestDate = ts;
  }

  return {
    catalog,
    locations,
    inflation,
    meta: {
      loadedAt: new Date().toISOString(),
      locationCount: locations.length,
      snapshotCount,
      inflationCount: inflation.length,
      files: fileCount,
      warnings,
      latestDate,
    },
  };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Coerce a value to a number, or null when it is null/undefined/NaN. */
function num(v) {
  if (v == null) return null;
  const n = Number(v);
  return Number.isNaN(n) ? null : n;
}

/**
 * Convert a date string to epoch ms. Handles partial dates:
 *   'YYYY'      -> Jan 1 of that year
 *   'YYYY-MM'   -> day 1 of that month
 *   'YYYY-MM-DD'-> that day
 * All at UTC midnight, so ordering is deterministic. Returns null when the
 * string can't be parsed.
 */
function toEpochMs(dateStr) {
  if (dateStr == null) return null;
  const s = String(dateStr).trim();
  const m = /^(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?$/.exec(s);
  if (m) {
    const y = Number(m[1]);
    const mo = m[2] ? Number(m[2]) : 1;
    const d = m[3] ? Number(m[3]) : 1;
    return Date.UTC(y, mo - 1, d);
  }
  const t = Date.parse(s);
  return Number.isNaN(t) ? null : t;
}

/**
 * Keep the original date granularity in the snapshot's `date` field (so the
 * time series shows '1990' or '2022-11' as reported), but normalize a bare
 * 'YYYY' / 'YYYY-MM' to a full ISO date for stable display when it is a full
 * date already. Returns the trimmed string.
 */
function isoDate(dateStr) {
  if (dateStr == null) return null;
  const s = String(dateStr).trim();
  // Full dates pass through unchanged; partial dates keep their granularity.
  return s;
}

/**
 * Derive a two-letter state code from a region/address string.
 * Region strings look like "Adair County, OK", "Allentown-Bethlehem-Easton,
 * PA-NJ", "Las Animas County, CO (Trinidad)". The rule: take the segment after
 * the last comma and read the first 2-letter uppercase code. Returns null when
 * none is present (e.g. a bare "Arizona" or null address).
 */
function deriveState(region) {
  if (!region) return null;
  const afterComma = String(region).split(",").pop() || "";
  const m = /([A-Z]{2})/.exec(afterComma);
  return m ? m[1] : null;
}

/** Count priced items (a price OR a normalized price is present). */
function countPriced(prices, indexItemIds) {
  const ids = indexItemIds ? [...indexItemIds] : Object.keys(prices);
  let n = 0;
  for (const id of ids) {
    const p = prices[id];
    if (p && (p.normalizedPrice ?? p.price) != null) n++;
  }
  return n;
}

/** Stable location identity: kind + name + normalized address + store type. */
function locationKey(kind, name, address, storeType) {
  const normAddr = String(address ?? "").toLowerCase().replace(/\s+/g, " ").trim();
  const h = crypto
    .createHash("sha1")
    .update([kind, name, normAddr, storeType ?? ""].join("|"))
    .digest("hex")
    .slice(0, 16);
  return `loc-${h}`;
}

/** Backfill null location-level fields from a later occurrence of the same key. */
function backfill(existing, incoming) {
  for (const field of ["lat", "lng", "state", "region", "source", "sourceUrl"]) {
    if (existing[field] == null && incoming[field] != null) {
      existing[field] = incoming[field];
    }
  }
}
