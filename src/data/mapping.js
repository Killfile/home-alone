// ============================================================================
// mapping.js — THE MAPPING SEAM.
//
// This is the single, well-documented boundary between the RAW data shape
// (whatever the YAML files happen to look like) and the NORMALIZED domain
// model that the rest of the app (domain logic + UI) consumes.
//
// WHY THIS EXISTS
// ---------------
// The data files are the part most likely to change: a new field, a renamed
// key, a different way of quoting prices, a new currency. If that shape is
// interpreted all over the codebase, every change ripples everywhere.
//
// By funneling ALL interpretation through this one module, we guarantee:
//   * The domain layer (domain/model.js) and the UI only ever see the
//     normalized model below. They never touch raw YAML.
//   * When the YAML shape changes, ONLY loader.js + this file change.
//     The domain logic, API contracts, and frontend stay stable.
//
// WHAT THIS MODULE DOES (interpretation lives here, nowhere else)
//   * Resolves defaults (currency -> USD, country -> US, store -> location.store).
//   * Normalizes dates to ISO strings + epoch-ms `ts` for sorting.
//   * Turns the raw `prices: [{item, price, ...}]` array into a lookup map
//     keyed by catalog item id.
//   * Computes the derived `total` = sum over the catalog basket of
//     price(item) * quantity(item).
//   * Rejects unknown item ids (the schema can't, since prices are free-form).
//   * Marks each snapshot `complete` (all catalog items priced) and counts
//     `itemCount`.
//
// The functions below are pure: same inputs -> same outputs, no I/O.
// ============================================================================

// ---------------------------------------------------------------------------
// Catalog
// ---------------------------------------------------------------------------

/**
 * Normalize the raw catalog into the domain model.
 *
 * @param {object} rawCatalog — parsed from catalog.yaml
 * @returns {{
 *   version: number,
 *   items: Array<{id:string,name:string,category:string,unit:string,quantity:number,notes?:string}>,
 *   byId: Map<string, object>,
 *   itemCount: number
 * }}
 */
export function mapCatalog(rawCatalog) {
  if (!rawCatalog || typeof rawCatalog !== "object") {
    throw new Error("catalog: expected an object");
  }
  const basket = rawCatalog.basket;
  if (!Array.isArray(basket)) {
    throw new Error("catalog: 'basket' must be an array");
  }

  const items = basket.map((raw, i) => {
    if (!raw || typeof raw !== "object") {
      throw new Error(`catalog.basket[${i}]: expected an object`);
    }
    if (!raw.id || typeof raw.id !== "string") {
      throw new Error(`catalog.basket[${i}]: missing string 'id'`);
    }
    return {
      id: raw.id,
      name: raw.name ?? raw.id,
      category: raw.category ?? "uncategorized",
      unit: raw.unit ?? "unit",
      quantity: Number.isFinite(raw.quantity) ? raw.quantity : 1,
      notes: raw.notes,
    };
  });

  // Detect duplicate ids up front — they'd silently clobber in the map.
  const byId = new Map();
  for (const item of items) {
    if (byId.has(item.id)) {
      throw new Error(`catalog: duplicate item id '${item.id}'`);
    }
    byId.set(item.id, item);
  }

  return {
    version: rawCatalog.version ?? 1,
    items,
    byId,
    itemCount: items.length,
  };
}

// ---------------------------------------------------------------------------
// Locations
// ---------------------------------------------------------------------------

/**
 * Normalize one raw location file into the domain model.
 *
 * @param {object} rawLocation — parsed from a locations/*.yaml file
 * @param {object} catalog — normalized catalog (from mapCatalog)
 * @param {object} [opts]
 * @param {boolean} [opts.strict=true] — throw on unknown item ids / bad dates.
 *   When false, unknown items are dropped and a `warnings` array is returned.
 * @returns {{
 *   location: object,
 *   warnings: string[]
 * }}
 */
export function mapLocation(rawLocation, catalog, { strict = true } = {}) {
  const warnings = [];
  if (!rawLocation || typeof rawLocation !== "object") {
    throw new Error("location: expected an object");
  }

  const rawLoc = rawLocation.location ?? rawLocation;
  const loc = {
    id: String(rawLoc.id),
    name: rawLoc.name ?? rawLoc.id,
    state: rawLoc.state ?? null,
    country: rawLoc.country ?? "US",
    lat: num(rawLoc.lat),
    lng: num(rawLoc.lng),
    store: rawLoc.store ?? null,
  };

  if (loc.lat === null || loc.lng === null) {
    const msg = `location ${loc.id}: missing or non-numeric lat/lng`;
    if (strict) throw new Error(msg);
    warnings.push(msg);
  }

  const rawSnapshots = rawLocation.snapshots ?? [];
  if (!Array.isArray(rawSnapshots)) {
    throw new Error(`location ${loc.id}: 'snapshots' must be an array`);
  }

  const snapshots = rawSnapshots.map((rawSnap, i) =>
    mapSnapshot(rawSnap, loc, catalog, { strict, warnings, index: i })
  ).sort((a, b) => a.ts - b.ts);

  return { location: loc, snapshots, warnings };
}

/**
 * Normalize one raw snapshot.
 *
 * @returns {object} normalized snapshot with derived total/itemCount/complete.
 */
function mapSnapshot(rawSnap, loc, catalog, { strict, warnings, index }) {
  if (!rawSnap || typeof rawSnap !== "object") {
    throw new Error(`location ${loc.id}: snapshot[${index}] expected an object`);
  }

  const date = rawSnap.date;
  const ts = toEpochMs(date);
  if (ts === null) {
    const msg = `location ${loc.id}: snapshot date '${date}' is not a valid ISO date`;
    if (strict) throw new Error(msg);
    warnings.push(msg);
  }

  // Resolve the effective store/currency for this snapshot.
  const store = rawSnap.store ?? loc.store ?? null;
  const currency = rawSnap.currency ?? "USD";

  // Turn the raw prices array into a lookup keyed by catalog item id, and
  // compute the derived total. This is the core interpretation.
  const rawPrices = Array.isArray(rawSnap.prices) ? rawSnap.prices : [];
  const prices = {};
  let total = 0;
  let itemCount = 0;
  const seen = new Set();

  for (const p of rawPrices) {
    if (!p || typeof p !== "object") continue;
    const itemId = p.item;
    const item = catalog.byId.get(itemId);
    if (!item) {
      const msg = `location ${loc.id}: unknown catalog item '${itemId}' (not in catalog.yaml)`;
      if (strict) throw new Error(msg);
      warnings.push(msg);
      continue;
    }
    if (seen.has(itemId)) {
      warnings.push(`location ${loc.id}: duplicate price for '${itemId}' (last wins)`);
    }
    seen.add(itemId);

    const price = num(p.price);
    if (price === null) {
      const msg = `location ${loc.id}: price for '${itemId}' is not a number`;
      if (strict) throw new Error(msg);
      warnings.push(msg);
      continue;
    }

    // A price may override the catalog's canonical unit (e.g. a different
    // package size). Record the effective unit for display.
    const unit = p.unit ?? item.unit;
    prices[itemId] = { price, unit, source: p.source, notes: p.notes };

    // Total = price * catalog quantity. The catalog is the single source of
    // truth for how many of each item are in the trip.
    total += price * item.quantity;
    itemCount += 1;
  }

  // Round to cents to avoid floating-point dust (e.g. 19.830000000000001).
  total = Math.round(total * 100) / 100;
  const complete = itemCount === catalog.itemCount;

  return {
    date: ts === null ? String(date) : isoDate(date),
    ts: ts ?? 0,
    store,
    currency,
    source: rawSnap.source,
    prices,
    total,
    itemCount,
    complete,
    notes: rawSnap.notes,
  };
}

// ---------------------------------------------------------------------------
// Dataset (the full normalized model the domain layer consumes)
// ---------------------------------------------------------------------------

/**
 * Build the complete normalized dataset from raw catalog + location files.
 *
 * @param {object} rawCatalog — parsed catalog.yaml
 * @param {Array<{file:string, raw:object}>} rawLocations
 * @param {object} [opts]
 * @param {boolean} [opts.strict=true]
 * @returns {{
 *   catalog: object,
 *   locations: Array<object>,
 *   meta: {
 *     loadedAt: string,
 *     locationCount: number,
 *     snapshotCount: number,
 *     files: string[],
 *     warnings: string[],
 *   }
 * }}
 */
export function buildDataset(rawCatalog, rawLocations, { strict = true } = {}) {
  const catalog = mapCatalog(rawCatalog);
  const locations = [];
  const allWarnings = [];
  const files = [];

  for (const { file, raw } of rawLocations) {
    files.push(file);
    let mapped;
    try {
      mapped = mapLocation(raw, catalog, { strict });
    } catch (err) {
      if (strict) throw new Error(`${file}: ${err.message}`);
      allWarnings.push(`${file}: ${err.message}`);
      continue;
    }
    for (const w of mapped.warnings) allWarnings.push(`${file}: ${w}`);
    locations.push({ ...mapped.location, snapshots: mapped.snapshots });
  }

  // Deterministic order by location id.
  locations.sort((a, b) => a.id.localeCompare(b.id));

  const snapshotCount = locations.reduce((n, l) => n + l.snapshots.length, 0);

  return {
    catalog,
    locations,
    meta: {
      loadedAt: new Date().toISOString(),
      locationCount: locations.length,
      snapshotCount,
      files,
      warnings: allWarnings,
    },
  };
}

// ---------------------------------------------------------------------------
// Helpers (pure, local to the seam)
// ---------------------------------------------------------------------------

/** Coerce to a finite number, or null. */
function num(v) {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

/**
 * Parse an ISO-ish date to epoch milliseconds.
 * Accepts 'YYYY-MM-DD' (and full ISO). Returns null if unparseable.
 *
 * Exported because date normalization is part of the seam's public contract:
 * the domain layer sorts and compares snapshots by `ts`, so how a raw date
 * string becomes an epoch is a decision that lives here, not in the domain.
 */
export function toEpochMs(date) {
  if (date instanceof Date) return Number.isNaN(date.getTime()) ? null : date.getTime();
  if (typeof date === "string") {
    // Normalize 'YYYY-MM-DD' to a UTC date so the epoch is stable.
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
    if (m) return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    const t = Date.parse(date);
    return Number.isNaN(t) ? null : t;
  }
  return null;
}

/** Format an epoch ms back to 'YYYY-MM-DD' (UTC). */
function isoDate(ts) {
  const d = new Date(ts);
  return d.toISOString().slice(0, 10);
}
