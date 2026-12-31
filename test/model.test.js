// ============================================================================
// test/model.test.js — tests for the pure DOMAIN layer.
//
// The domain layer (src/domain/model.js) consumes ONLY the normalized dataset
// produced by the mapping seam. These tests pin its contract: snapshot
// selection over the time axis, filtering, and the summary statistics.
//
// Run: `npm test`  (node --test test/)
//
// The new data standard folds two kinds of location into one array:
//   kind: "price-check" — a store we shopped (the comparable index)
//   kind: "historic"    — an as-reported historical figure (time-series only)
// The aggregations that feed the ranking / summary / per-item stats default to
// price-check snapshots only (a caller's explicit query.kind wins); the time
// series, by contrast, spans every kind. Unpriced stores carry a null total
// and are skipped by every aggregation.
// ============================================================================

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  latestSnapshot,
  snapshotAsOf,
  locationTotalAsOf,
  snapshotsInRange,
  representativeInRange,
  filterLocations,
  summary,
  perItemStats,
  timeSeries,
  rankLocations,
  partitionByCoords,
  baseline,
  costStops,
  colorFor,
  PALETTE,
} from "../src/domain/model.js";

// ---------------------------------------------------------------------------
// Fixtures — a normalized dataset (post-seam shape).
//
// A normalized location is a flat object:
//   { id, name, kind, state, region, country, lat, lng, store, snapshots }.
// Currency lives on each snapshot, not on the location. A snapshot's per-item
// map is `prices`, keyed by catalog id.
// ---------------------------------------------------------------------------

// A price-check snapshot. `prices` is keyed by catalog id; each entry carries a
// raw `price` and, optionally, a `normalizedPrice` (the comparable figure).
function pcSnap(date, store, prices, total, extra = {}) {
  return {
    date,
    ts: Date.parse(date),
    store,
    currency: "USD",
    source: "s",
    notes: "",
    prices,
    total,
    itemCount: total == null ? 0 : 10,
    complete: total != null,
    kind: "price-check",
    ...extra,
  };
}

// A historic snapshot: an as-reported total (no raw-vs-normalized split).
function hSnap(date, store, prices, total, extra = {}) {
  return {
    date,
    ts: Date.parse(date),
    store,
    currency: "USD",
    source: "archive",
    notes: "",
    prices,
    total,
    totalRaw: null,
    itemCount: prices ? Object.keys(prices).length : 0,
    complete: true,
    kind: "historic",
    ...extra,
  };
}

// Two price-check locations, each with dated snapshots, so the time axis is
// exercised. Both tagged kind:"price-check" so the default-injecting
// aggregations see them.
function makeDataset() {
  const mk = (id, name, kind, state, region, store, lat, lng, snaps) => ({
    id,
    name,
    kind,
    state,
    region,
    country: "US",
    lat,
    lng,
    store,
    snapshots: snaps,
  });

  const winnetka = mk("60094", "Winnetka", "price-check", "IL", "Winnetka, IL", "Grand Food Center", 42.093, -87.77, [
    pcSnap("2026-01-15", "Grand Food Center", { "milk-1gal-whole": { price: 2.49, unit: "fl oz" } }, 46.88),
    pcSnap("2026-11-20", "Grand Food Center", { "milk-1gal-whole": { price: 2.79, unit: "fl oz" } }, 50.7),
  ]);

  const westHartford = mk("06035", "West Hartford", "price-check", "CT", "West Hartford, CT", "Kroger", 41.76, -72.69, [
    pcSnap("2026-11-01", "Kroger", { "milk-1gal-whole": { price: 2.69, unit: "fl oz" } }, 49.2),
  ]);

  return {
    catalog: {
      version: 1,
      itemCount: 3,
      // `items` is an array of normalized catalog items (the seam produces this).
      // toy-soldiers is excluded from the index via includeInIndex:false.
      items: [
        { id: "milk-1gal-whole", name: "Milk, 1 gal whole", unit: "fl oz", quantity: 1, includeInIndex: true },
        { id: "tropicana-oj-52oz", name: "Tropicana orange juice", unit: "fl oz", quantity: 1, includeInIndex: true },
        { id: "toy-soldiers", name: "Toy Soldiers", unit: "each", quantity: 1, includeInIndex: false },
      ],
    },
    locations: [westHartford, winnetka],
    meta: { locationCount: 2, snapshotCount: 3 },
  };
}

// ---------------------------------------------------------------------------
// Snapshot selection (the time axis)
// ---------------------------------------------------------------------------

test("latestSnapshot: returns the most recent snapshot by ts", () => {
  const ds = makeDataset();
  const winnetka = ds.locations.find((l) => l.id === "60094");
  assert.equal(latestSnapshot(winnetka).date, "2026-11-20");
});

test("latestSnapshot: returns null for a location with no snapshots", () => {
  assert.equal(latestSnapshot({ snapshots: [] }), null);
});

test("snapshotAsOf: returns the most recent snapshot on or before the cutoff", () => {
  const ds = makeDataset();
  const winnetka = ds.locations.find((l) => l.id === "60094");
  // As of mid-March 2026, only the January snapshot exists yet.
  assert.equal(snapshotAsOf(winnetka, Date.parse("2026-03-01")).date, "2026-01-15");
  // As of December 2026, the November snapshot is the latest.
  assert.equal(snapshotAsOf(winnetka, Date.parse("2026-12-01")).date, "2026-11-20");
});

test("snapshotAsOf: returns null when the cutoff predates all snapshots", () => {
  const ds = makeDataset();
  const winnetka = ds.locations.find((l) => l.id === "60094");
  assert.equal(snapshotAsOf(winnetka, Date.parse("2025-01-01")), null);
});

test("locationTotalAsOf: resolves a total at a point in time", () => {
  const ds = makeDataset();
  const winnetka = ds.locations.find((l) => l.id === "60094");
  assert.ok(Math.abs(locationTotalAsOf(winnetka, Date.parse("2026-03-01")) - 46.88) < 1e-9);
  assert.ok(Math.abs(locationTotalAsOf(winnetka, Date.parse("2026-12-01")) - 50.7) < 1e-9);
});

// ---------------------------------------------------------------------------
// snapshotsInRange / representativeInRange — the span [from, to] selector that
// replaces the single point-in-time snapshotAsOf. Inclusive on both ends.
// ---------------------------------------------------------------------------

// A location with four snapshots at controlled instants. The range primitives
// read only `location.snapshots`, so a minimal object suffices and keeps the
// test independent of the fixture's real dates.
function multiSnapLocation() {
  return {
    snapshots: [
      { ts: 100, total: 100 },
      { ts: 200, total: 200 },
      { ts: 300, total: 300 },
      { ts: 400, total: 400 },
    ],
  };
}

// A dataset with one location carrying four snapshots at controlled instants,
// so the range behavior can be tested independently of the fixture's real dates.
// The snapshots carry dates and per-item prices so the aggregations (summary,
// perItemStats) can be exercised over a range; the location carries the
// metadata (catalog, name, state, region) those aggregations read.
function rangeDataset() {
  return {
    catalog: {
      version: 1,
      itemCount: 1,
      items: [
        { id: "milk-1gal-whole", name: "Milk, 1 gal whole", unit: "fl oz", quantity: 1, includeInIndex: true },
      ],
    },
    locations: [
      {
        id: "winnetka",
        name: "Winnetka",
        kind: "price-check",
        state: "IL",
        region: "Winnetka, IL",
        country: "US",
        lat: 42.093,
        lng: -87.77,
        store: "Grand Food Center",
        snapshots: [
          { ts: 100, date: "2026-01-01", total: 100, currency: "USD", store: "X", prices: { "milk-1gal-whole": { price: 1.0, unit: "fl oz" } } },
          { ts: 200, date: "2026-02-01", total: 200, currency: "USD", store: "X", prices: { "milk-1gal-whole": { price: 2.0, unit: "fl oz" } } },
          { ts: 300, date: "2026-03-01", total: 300, currency: "USD", store: "X", prices: { "milk-1gal-whole": { price: 3.0, unit: "fl oz" } } },
          { ts: 400, date: "2026-04-01", total: 400, currency: "USD", store: "X", prices: { "milk-1gal-whole": { price: 4.0, unit: "fl oz" } } },
        ],
      },
    ],
    meta: { locationCount: 1, snapshotCount: 4 },
  };
}

test("snapshotsInRange: every snapshot within [from, to], inclusive, ascending", () => {
  const loc = multiSnapLocation();
  assert.deepEqual(snapshotsInRange(loc, 100, 300).map((s) => s.ts), [100, 200, 300]);
  assert.deepEqual(snapshotsInRange(loc, 200, 200).map((s) => s.ts), [200]);
  assert.deepEqual(snapshotsInRange(loc, 250, 350).map((s) => s.ts), [300]);
  assert.deepEqual(snapshotsInRange(loc, 0, 0), []);
  // A null/undefined bound is open-ended on that side.
  assert.deepEqual(snapshotsInRange(loc, null, null).map((s) => s.ts), [100, 200, 300, 400]);
  assert.deepEqual(snapshotsInRange(loc, 200, null).map((s) => s.ts), [200, 300, 400]);
  assert.deepEqual(snapshotsInRange(loc, null, 200).map((s) => s.ts), [100, 200]);
});

test("representativeInRange: the latest snapshot in range, or null when none", () => {
  const loc = multiSnapLocation();
  assert.equal(representativeInRange(loc, 100, 300).ts, 300);
  assert.equal(representativeInRange(loc, 200, 200).ts, 200);
  assert.equal(representativeInRange(loc, 250, 290), null); // gap between 200 and 300
  assert.equal(representativeInRange(loc, 0, 50), null); // before the first snapshot
});

// ---------------------------------------------------------------------------
// Filtering
// ---------------------------------------------------------------------------

test("filterLocations: filters by state", () => {
  const ds = makeDataset();
  const rows = filterLocations(ds, { state: "IL" });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].location.id, "60094");
});

test("filterLocations: filters by currency", () => {
  const ds = makeDataset();
  assert.equal(filterLocations(ds, { currency: "USD" }).length, 2);
  assert.equal(filterLocations(ds, { currency: "EUR" }).length, 0);
});

test("filterLocations: filters by store", () => {
  const ds = makeDataset();
  const rows = filterLocations(ds, { store: "Kroger" });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].location.id, "06035");
});

test("filterLocations: multi-select state array matches ANY of its values", () => {
  const ds = makeDataset();
  // Both fixture locations (IL + CT) via an array (the multi-select shape).
  assert.equal(filterLocations(ds, { state: ["IL", "CT"] }).length, 2);
  // A one-element array behaves like the single string.
  const rows = filterLocations(ds, { state: ["IL"] });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].location.id, "60094");
  // An empty array is "no filter", not "match nothing".
  assert.equal(filterLocations(ds, { state: [] }).length, 2);
});

test("filterLocations: multi-select store array matches ANY (exact, case-insensitive)", () => {
  const ds = makeDataset();
  assert.equal(filterLocations(ds, { store: ["kroger", "GRAND FOOD CENTER"] }).length, 2);
  assert.equal(filterLocations(ds, { store: [] }).length, 2);
  // Combined state/store arrays intersect (any-of within each field).
  const rows = filterLocations(ds, { state: ["IL", "CT"], store: ["Kroger"] });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].location.id, "06035");
});

test("filterLocations: store filter is exact, not substring", () => {
  const ds = makeDataset();
  // "Grand" is a prefix of "Grand Food Center" but not the store's exact name.
  assert.equal(filterLocations(ds, { store: "Grand" }).length, 0);
  assert.equal(filterLocations(ds, { store: "Grand Food Center" }).length, 1);
  // Selecting a base name must not sweep in suffixed variants.
  assert.equal(filterLocations(ds, { store: "Kroger" }).length, 1);
});

test("filterLocations: filters by kind", () => {
  // filterLocations honors an explicit kind; it does NOT default to price-check.
  const ds = makeMixedDataset();
  assert.equal(filterLocations(ds, { kind: "price-check" }).length, 1);
  assert.equal(filterLocations(ds, { kind: "historic" }).length, 1);
  // No kind predicate -> every kind is returned.
  assert.equal(filterLocations(ds, {}).length, 2);
});

test("filterLocations: honors the asOf cutoff (drops locations with no snapshot yet)", () => {
  const ds = makeDataset();
  // As of Jan 1, 2025 nothing has a snapshot yet.
  assert.equal(filterLocations(ds, { asOf: Date.parse("2025-01-01") }).length, 0);
  // As of Dec 2026, both locations have a snapshot.
  assert.equal(filterLocations(ds, { asOf: Date.parse("2026-12-01") }).length, 2);
});

test("filterLocations: each row carries its resolved snapshot and total", () => {
  const ds = makeDataset();
  const rows = filterLocations(ds, { asOf: Date.parse("2026-12-01") });
  const winnetka = rows.find((r) => r.location.id === "60094");
  assert.equal(winnetka.snapshot.date, "2026-11-20");
  assert.ok(Math.abs(winnetka.total - 50.7) < 1e-9);
});

test("filterLocations: a range [from, to] carries all in-range snapshots and the representative", () => {
  const ds = rangeDataset();
  const filtered = filterLocations(ds, { from: 100, to: 300 });
  const winnetka = filtered.find((l) => l.location.id === "winnetka");
  // winnetka has snapshots at ts 100, 200, 300 — all fall in the range.
  assert.deepEqual(winnetka.inRange.map((s) => s.ts), [100, 200, 300]);
  // The representative (map marker) is the latest snapshot in range.
  assert.equal(winnetka.snapshot.ts, 300);
});

test("filterLocations: range bounds are inclusive on both ends", () => {
  const ds = rangeDataset();
  const filtered = filterLocations(ds, { from: 200, to: 200 });
  const winnetka = filtered.find((l) => l.location.id === "winnetka");
  assert.deepEqual(winnetka.inRange.map((s) => s.ts), [200]);
  assert.equal(winnetka.snapshot.ts, 200);
});

test("filterLocations: a location with no snapshot in range is excluded", () => {
  const ds = rangeDataset();
  // No snapshot exists at/after ts 500, so the range [500, 600] is empty.
  const filtered = filterLocations(ds, { from: 500, to: 600 });
  assert.equal(filtered.length, 0);
});

// ---------------------------------------------------------------------------
// Summary statistics
// ---------------------------------------------------------------------------

test("summary: highest, lowest, average, median over the filtered set", () => {
  const ds = makeDataset();
  const s = summary(ds, { asOf: Date.parse("2026-12-01") });
  assert.equal(s.count, 2);
  // Totals: 50.70 (Winnetka) and 49.20 (West Hartford).
  assert.ok(Math.abs(s.highest - 50.7) < 1e-9);
  assert.ok(Math.abs(s.lowest - 49.2) < 1e-9);
  assert.ok(Math.abs(s.average - (50.7 + 49.2) / 2) < 1e-9);
  assert.ok(Math.abs(s.median - (50.7 + 49.2) / 2) < 1e-9);
  // Labels are "Name, ST (date)".
  assert.equal(s.maxLabel, "Grand Food Center · Winnetka, IL (2026-11-20)");
  assert.equal(s.minLabel, "Kroger · West Hartford, CT (2026-11-01)");
  assert.equal(s.currency, "USD");
});

test("summary: empty set yields null stats (not zeros)", () => {
  const ds = makeDataset();
  // As of Jan 1, 2025 no snapshot exists yet, so the filtered set is empty.
  const s = summary(ds, { asOf: Date.parse("2025-01-01") });
  assert.equal(s.count, 0);
  assert.equal(s.highest, null);
  assert.equal(s.lowest, null);
  assert.equal(s.average, null);
  assert.equal(s.median, null);
  assert.equal(s.stdev, null);
  assert.equal(s.maxLabel, null);
  assert.equal(s.minLabel, null);
});

test("summary: skips unpriced stores (null totals)", () => {
  // A price-check location with a null total must not enter the statistics.
  const ds = makeDataset();
  ds.locations.push(nullTotalLocation());
  const s = summary(ds, { asOf: Date.parse("2026-12-01") });
  // Still just the two priced locations.
  assert.equal(s.count, 2);
  assert.ok(Math.abs(s.highest - 50.7) < 1e-9);
  assert.ok(Math.abs(s.lowest - 49.2) < 1e-9);
});

test("summary: defaults to price-check only when no date is chosen", () => {
  const ds = makeMixedDataset();
  // No asOf: the comparable index is price-check snapshots only, so the
  // historic figure is excluded even though it exists in the dataset.
  const pc = summary(ds, {});
  assert.equal(pc.count, 1);
  assert.equal(pc.maxLabel, "Grand Food Center · Winnetka, IL (2026-11-20)");
});

test("summary: an explicit date spans every kind (historic included)", () => {
  // A chosen date is a point in time, so it must surface whatever data exists
  // as of then — including historic figures that have no price-check snapshot.
  const ds = makeMixedDataset();
  // 2026-12-01: both the price-check (Nov 2026) and the historic (1985) figures.
  const all = summary(ds, { asOf: Date.parse("2026-12-01") });
  assert.equal(all.count, 2);
  // 1990-06-01: only the 1985 historic figure exists yet.
  const old = summary(ds, { asOf: Date.parse("1990-06-01") });
  assert.equal(old.count, 1);
  assert.equal(old.maxLabel, "Aldi · Phoenix, AZ (1985-03)");
});

test("summary: an explicit kind still wins over the date-driven default", () => {
  const ds = makeMixedDataset();
  const hist = summary(ds, { asOf: Date.parse("2026-12-01"), kind: "historic" });
  assert.equal(hist.count, 1);
  assert.equal(hist.maxLabel, "Aldi · Phoenix, AZ (1985-03)");
});

test("summary: label falls back to region when state is null", () => {
  // A location whose state couldn't be derived (a bare "Arizona" region) still
  // gets a sensible label from its free-text region.
  const ds = makeDataset();
  const loc = regionOnlyLocation();
  loc.lat = 32.22;
  loc.lng = -110.97;
  ds.locations.push(loc);
  const s = summary(ds, { asOf: Date.parse("2026-12-01") });
  // Albertsons (55.0) is the new highest; its label uses the region.
  assert.equal(s.maxLabel, "Albertsons · Albertsons, Arizona (2026-09-01)");
});

test("summary: label uses the cleaned region, not the store name (county)", () => {
  // A store whose name ("Walmart") differs from its region ("Adair County,
  // OK"): the label must read the region, not the store name.
  const ds = makeDataset();
  const loc = storeInCountyLocation();
  loc.lat = 35.79;
  loc.lng = -94.62;
  ds.locations.push(loc);
  const s = summary(ds, { asOf: Date.parse("2026-12-31") });
  // 60.0 is the new highest; its label is the cleaned county region.
  assert.equal(s.maxLabel, "Walmart · Adair County, OK (2026-12-05)");
});

test("summary: label cleans a full street address down to City, ST", () => {
  // A store whose region is a full street address must be reduced to the
  // city + state, dropping the street and ZIP.
  const ds = makeDataset();
  const loc = streetAddressLocation();
  loc.lat = 42.09;
  loc.lng = -87.77;
  ds.locations.push(loc);
  const s = summary(ds, { asOf: Date.parse("2026-12-31") });
  // 70.0 is the new highest; its label is "Winnetka, IL".
  assert.equal(s.maxLabel, "Grand Food Center · Winnetka, IL (2026-12-05)");
});

// A range [from, to] aggregates EVERY in-range snapshot of every location
// (not just the latest-per-location), so the popup can page through them and
// the summary reflects the whole window.
test("summary: a range aggregates every in-range snapshot", () => {
  const ds = rangeDataset();
  const s = summary(ds, { from: 100, to: 300 });
  // winnetka has snapshots at ts 100/200/300/400; the range keeps 100/200/300.
  assert.equal(s.count, 3);
  assert.equal(s.highest, 300);
  assert.equal(s.lowest, 100);
  assert.ok(Math.abs(s.average - 200) < 1e-9);
  assert.ok(Math.abs(s.median - 200) < 1e-9);
  // Labels name the snapshot that set the extremes, by its own date.
  assert.equal(s.maxLabel, "X · Winnetka, IL (2026-03-01)");
  assert.equal(s.minLabel, "X · Winnetka, IL (2026-01-01)");
});

test("summary: a range spans every kind (historic included)", () => {
  // A [from, to] window is a span of time, so — like an explicit asOf — it must
  // surface whatever data exists in the window, including historic figures.
  const ds = makeMixedDataset();
  const s = summary(ds, { from: 0 });
  assert.equal(s.count, 2);
  assert.equal(s.highest, 50.7);
  assert.equal(s.lowest, 12.4);
});

// ---------------------------------------------------------------------------
// Per-item statistics
// ---------------------------------------------------------------------------

test("perItemStats: min/max/average per catalog item", () => {
  const ds = makeDataset();
  const stats = perItemStats(ds, { asOf: Date.parse("2026-12-01") });
  const milk = stats.find((s) => s.id === "milk-1gal-whole");
  // Milk prices across the two latest snapshots: 2.79 (Winnetka Nov) and
  // 2.69 (West Hartford).
  assert.ok(Math.abs(milk.min - 2.69) < 1e-9);
  assert.ok(Math.abs(milk.max - 2.79) < 1e-9);
  assert.ok(Math.abs(milk.average - (2.79 + 2.69) / 2) < 1e-9);
  assert.equal(milk.count, 2);
});

test("perItemStats: drops items excluded from the index (includeInIndex:false)", () => {
  const ds = makeDataset();
  // Winnetka's Nov snapshot carries a toy-soldiers price, but toy-soldiers is
  // not a grocery item and must not appear in the per-item stats.
  ds.locations.find((l) => l.id === "60094").snapshots[1].prices["toy-soldiers"] = {
    price: 9.99,
    unit: "each",
    includeInIndex: false,
  };
  const stats = perItemStats(ds, { asOf: Date.parse("2026-12-01") });
  const ids = stats.map((s) => s.id);
  assert.ok(ids.includes("milk-1gal-whole"));
  assert.ok(!ids.includes("toy-soldiers"));
});

test("perItemStats: prefers normalizedPrice, falling back to price", () => {
  const ds = makeDataset();
  // Winnetka's latest snapshot carries a normalized price; West Hartford's does
  // not, so it falls back to the raw price.
  ds.locations.find((l) => l.id === "60094").snapshots[1].prices["milk-1gal-whole"] = {
    price: 2.79,
    normalizedPrice: 2.5,
    unit: "fl oz",
  };
  const stats = perItemStats(ds, { asOf: Date.parse("2026-12-01") });
  const milk = stats.find((s) => s.id === "milk-1gal-whole");
  // 2.5 (normalized, Winnetka) and 2.69 (raw, West Hartford).
  assert.ok(Math.abs(milk.min - 2.5) < 1e-9);
  assert.ok(Math.abs(milk.max - 2.69) < 1e-9);
  assert.equal(milk.count, 2);
});

test("perItemStats: an item with no prices reports count 0 and null stats", () => {
  const ds = makeDataset();
  const stats = perItemStats(ds, { asOf: Date.parse("2026-12-01") });
  const oj = stats.find((s) => s.id === "tropicana-oj-52oz");
  assert.equal(oj.count, 0);
  assert.equal(oj.min, null);
  assert.equal(oj.max, null);
  assert.equal(oj.average, null);
});

test("perItemStats: a range aggregates every in-range snapshot", () => {
  const ds = rangeDataset();
  const stats = perItemStats(ds, { from: 100, to: 300 });
  const milk = stats.find((s) => s.id === "milk-1gal-whole");
  // winnetka's milk prices are 1/2/3/4 across ts 100/200/300/400; the range
  // keeps ts 100/200/300, so milk is 1/2/3.
  assert.equal(milk.count, 3);
  assert.ok(Math.abs(milk.min - 1.0) < 1e-9);
  assert.ok(Math.abs(milk.max - 3.0) < 1e-9);
  assert.ok(Math.abs(milk.average - 2.0) < 1e-9);
});

// ---------------------------------------------------------------------------
// Time series
// ---------------------------------------------------------------------------

test("timeSeries: aggregates totals by date across all locations", () => {
  const ds = makeDataset();
  const series = timeSeries(ds, {});
  // Three distinct snapshot dates: 2026-01-15, 2026-11-01, 2026-11-20.
  assert.equal(series.length, 3);
  assert.deepEqual(
    series.map((p) => p.date),
    ["2026-01-15", "2026-11-01", "2026-11-20"],
  );
  // Each point carries a total and a count of contributing locations.
  const jan = series.find((p) => p.date === "2026-01-15");
  assert.equal(jan.count, 1);
  assert.ok(Math.abs(jan.total - 46.88) < 1e-9);
});

test("timeSeries: can be restricted to a single location", () => {
  const ds = makeDataset();
  const series = timeSeries(ds, { locationId: "60094" });
  assert.equal(series.length, 2);
  assert.deepEqual(
    series.map((p) => p.date),
    ["2026-01-15", "2026-11-20"],
  );
});

test("timeSeries: skips unpriced stores (null totals)", () => {
  const ds = makeDataset();
  // A null-total snapshot on its own date must not create a series point.
  ds.locations.push(nullTotalLocation());
  const series = timeSeries(ds, {});
  assert.equal(series.length, 3);
  assert.ok(!series.some((p) => p.date === "2026-06-01"));
});

test("timeSeries: spans every kind (price-check + historic)", () => {
  // Unlike the ranking/summary aggregations, the time series does NOT default
  // to price-check: historic figures are part of the timeline.
  const ds = makeMixedDataset();
  const series = timeSeries(ds, {});
  const dates = series.map((p) => p.date).sort();
  assert.ok(dates.includes("1985-03")); // historic
  assert.ok(dates.includes("2026-11-20")); // price-check
});

test("timeSeries: a range constrains the timeline to the window", () => {
  // A [from, to] window trims the timeline to the snapshots that fall in it,
  // so the "cost over time" chart shows only the selected span.
  const ds = makeDataset();
  const series = timeSeries(ds, {
    from: Date.parse("2026-11-01"),
    to: Date.parse("2026-11-30"),
  });
  // Only the November snapshots fall in the window: 2026-11-01 (West Hartford)
  // and 2026-11-20 (Winnetka). The January snapshot is excluded.
  assert.deepEqual(
    series.map((p) => p.date),
    ["2026-11-01", "2026-11-20"],
  );
});

// ---------------------------------------------------------------------------
// Ranking
// ---------------------------------------------------------------------------

test("rankLocations: orders by total, descending by default", () => {
  const ds = makeDataset();
  const rows = rankLocations(ds, { asOf: Date.parse("2026-12-01") });
  assert.equal(rows[0].location.id, "60094"); // 50.70
  assert.equal(rows[1].location.id, "06035"); // 49.20
});

test("rankLocations: ascending order when requested", () => {
  const ds = makeDataset();
  const rows = rankLocations(ds, { asOf: Date.parse("2026-12-01") }, "asc");
  assert.equal(rows[0].location.id, "06035");
  assert.equal(rows[1].location.id, "60094");
});

test("rankLocations: skips unpriced stores (null totals)", () => {
  const ds = makeDataset();
  ds.locations.push(nullTotalLocation());
  const rows = rankLocations(ds, { asOf: Date.parse("2026-12-01") });
  // The null-total location is dropped; only the two priced ones remain.
  assert.equal(rows.length, 2);
  assert.ok(rows.every((r) => r.total != null));
});

test("rankLocations: a range ranks by the representative (latest in range)", () => {
  // The ranking is one marker per location, so a range ranks by the latest
  // snapshot in range — not by the most extreme snapshot anywhere in it.
  const ds = rangeDataset();
  const rows = rankLocations(ds, { from: 100, to: 300 });
  // winnetka's snapshots are ts 100/200/300/400; the range [100,300] keeps
  // 100/200/300, so the representative is ts 300 (total 300), not 400.
  assert.equal(rows.length, 1);
  assert.equal(rows[0].total, 300);
  assert.equal(rows[0].snapshot.ts, 300);
});

// ---------------------------------------------------------------------------
// Extra fixtures for the kind / null-total / region behaviors
// ---------------------------------------------------------------------------

// A price-check location with a null total (an unpriced store).
function nullTotalLocation() {
  return {
    id: "harps",
    name: "Harps Food Stores",
    kind: "price-check",
    state: "OK",
    region: "Adair County, OK",
    country: "US",
    lat: null,
    lng: null,
    store: "Harps Food Stores",
    snapshots: [pcSnap("2026-06-01", "Harps Food Stores", {}, null)],
  };
}

// A price-check location whose state couldn't be derived (bare "Arizona"), so
// its label must fall back to the free-text region.
function regionOnlyLocation() {
  return {
    id: "tucson",
    name: "Albertsons",
    kind: "price-check",
    state: null,
    region: "Arizona",
    country: "US",
    lat: null,
    lng: null,
    store: "Albertsons",
    snapshots: [pcSnap("2026-09-01", "Albertsons", { "milk-1gal-whole": { price: 3.0, unit: "fl oz" } }, 55.0)],
  };
}

// A price-check location whose store name differs from its region, so the
// label must use the (cleaned) region, not the store name.
function storeInCountyLocation() {
  return {
    id: "adair-walmart",
    name: "Walmart",
    kind: "price-check",
    state: "OK",
    region: "Adair County, OK",
    country: "US",
    lat: null,
    lng: null,
    store: "Walmart",
    snapshots: [pcSnap("2026-12-05", "Walmart", { "milk-1gal-whole": { price: 3.5, unit: "fl oz" } }, 60.0)],
  };
}

// A price-check location whose region is a full street address, so the label
// must strip the leading street and trailing ZIP and keep "City, ST".
function streetAddressLocation() {
  return {
    id: "grand-winnetka",
    name: "Grand Food Center",
    kind: "price-check",
    state: "IL",
    region: "606 Green Bay Rd, Winnetka, IL 60093",
    country: "US",
    lat: null,
    lng: null,
    store: "Grand Food Center",
    snapshots: [pcSnap("2026-12-05", "Grand Food Center", { "milk-1gal-whole": { price: 2.99, unit: "fl oz" } }, 70.0)],
  };
}

// A dataset mixing a price-check location and a historic one, for the kind
// default-injection behavior.
function makeMixedDataset() {
  const winnetka = {
    id: "60094",
    name: "Winnetka",
    kind: "price-check",
    state: "IL",
    region: "Winnetka, IL",
    country: "US",
    lat: 42.093,
    lng: -87.77,
    store: "Grand Food Center",
    snapshots: [pcSnap("2026-11-20", "Grand Food Center", { "milk-1gal-whole": { price: 2.79, unit: "fl oz" } }, 50.7)],
  };

  const aldi = {
    id: "aldi-1985",
    name: "Aldi",
    kind: "historic",
    state: "AZ",
    region: "456 Oak Ave, Phoenix, AZ 85001",
    country: "US",
    lat: 33.45,
    lng: -112.07,
    store: "Aldi",
    snapshots: [hSnap("1985-03", "Aldi", { "milk-1gal-whole": { price: 1.1, unit: "fl oz" } }, 12.4)],
  };

  return {
    catalog: {
      version: 1,
      itemCount: 2,
      items: [
        { id: "milk-1gal-whole", name: "Milk, 1 gal whole", unit: "fl oz", quantity: 1, includeInIndex: true },
        { id: "tropicana-oj-52oz", name: "Tropicana orange juice", unit: "fl oz", quantity: 1, includeInIndex: true },
      ],
    },
    locations: [winnetka, aldi],
    meta: { locationCount: 2, snapshotCount: 2 },
  };
}

// ---------------------------------------------------------------------------
// Coordinate partition (map plotting vs. the "no coordinates" list)
//
// rankLocations returns rows of the shape { location, snapshot, total }. The
// map can only plot a row whose location carries coordinates; the rest are
// surfaced as a "No coordinates" list rather than silently dropped.
// ---------------------------------------------------------------------------

// Build a rankLocations-style row from a location fixture.
function row(loc, total) {
  return { location: loc, snapshot: loc.snapshots[0], total };
}

test("partitionByCoords: splits rows into plottable and no-coords", () => {
  const plottable = row(makeDataset().locations.find((l) => l.id === "60094"), 50.7);
  const noCoords = row(storeInCountyLocation(), 60.0);
  const out = partitionByCoords([plottable, noCoords]);
  assert.equal(out.plottable.length, 1);
  assert.equal(out.noCoords.length, 1);
  assert.equal(out.plottable[0].location.id, "60094");
  assert.equal(out.noCoords[0].location.id, "adair-walmart");
});

test("partitionByCoords: preserves input order within each bucket", () => {
  // Feed rows pre-sorted descending (as rankLocations returns them): 70, 60, 55.
  const rows = [
    row(streetAddressLocation(), 70.0), // grand-winnetka, no coords
    row(storeInCountyLocation(), 60.0), // adair-walmart, no coords
    row(regionOnlyLocation(), 55.0), // tucson, no coords
  ];
  const { noCoords } = partitionByCoords(rows);
  assert.deepEqual(
    noCoords.map((r) => r.location.id),
    ["grand-winnetka", "adair-walmart", "tucson"],
  );
});

test("partitionByCoords: all-plottable yields an empty no-coords bucket", () => {
  const ds = makeDataset();
  const rows = [
    row(ds.locations.find((l) => l.id === "60094"), 50.7),
    row(ds.locations.find((l) => l.id === "06035"), 49.2),
  ];
  const { plottable, noCoords } = partitionByCoords(rows);
  assert.equal(plottable.length, 2);
  assert.equal(noCoords.length, 0);
});

test("partitionByCoords: a row with no location lands in no-coords", () => {
  const { noCoords } = partitionByCoords([{ location: null, snapshot: {}, total: 10 }]);
  assert.equal(noCoords.length, 1);
  assert.equal(noCoords[0].location, null);
});

test("partitionByCoords: a row with null coords lands in no-coords", () => {
  const { noCoords } = partitionByCoords([row(storeInCountyLocation(), 60.0)]);
  assert.equal(noCoords.length, 1);
});

// ---------------------------------------------------------------------------
// Diverging baseline (national, view-independent)
//
// The map colors each marker by how its basket total compares to a stable
// national-median baseline. The baseline is computed over the full dataset
// (ignoring state/store filters) so a marker's color means the same thing
// regardless of which slice is on screen.
// ---------------------------------------------------------------------------

test("baseline: national median/min/max/stdev over representative totals", () => {
  const ds = makeDataset();
  const b = baseline(ds, {});
  // winnetka representative = 50.7, westHartford = 49.2
  assert.equal(b.count, 2);
  assert.ok(Math.abs(b.median - 49.95) < 1e-9);
  assert.ok(Math.abs(b.min - 49.2) < 1e-9);
  assert.ok(Math.abs(b.max - 50.7) < 1e-9);
  // stdev of {49.2, 50.7} = 0.75
  assert.ok(Math.abs(b.stdev - 0.75) < 1e-9);
  // domain is [min, max]
  assert.deepEqual(b.domain, [49.2, 50.7]);
  assert.equal(b.currency, "USD");
});

test("baseline: surfaces the active color stops (data-adaptive)", () => {
  const ds = makeDataset();
  const b = baseline(ds, {});
  // {49.2, 50.7}: median 49.95, σ 0.75. min/max sit exactly at median ± σ, so
  // no tail beyond 1σ → no blue/red; a tight 3-stop green/gray/orange scale.
  assert.equal(b.stops.length, 3);
  assert.deepEqual(b.stops[0], { value: 49.2, color: PALETTE.green });
  assert.deepEqual(b.stops[1], { value: 49.95, color: PALETTE.gray });
  assert.deepEqual(b.stops[2], { value: 50.7, color: PALETTE.orange });
});

test("baseline: ignores state/store filters (view-independent)", () => {
  const ds = makeDataset();
  const national = baseline(ds, {});
  const byState = baseline(ds, { state: "IL" });
  const byStore = baseline(ds, { store: "Kroger" });
  assert.equal(byState.median, national.median);
  assert.equal(byState.count, national.count);
  assert.equal(byStore.median, national.median);
  assert.equal(byStore.count, national.count);
});

test("baseline: respects the currency filter", () => {
  const ds = makeDataset();
  const b = baseline(ds, { currency: "EUR" });
  assert.equal(b.count, 0);
  assert.equal(b.median, null);
});

// ---------------------------------------------------------------------------
// Diverging cost color scale (data-adaptive, colorblind-safe)
//
// costStops builds the active stops from the national baseline stats; the outer
// stops (blue / red) appear only when the data reaches more than 2σ out.
// colorFor interpolates a total to a color on those stops.
// ---------------------------------------------------------------------------

test("costStops: tight data yields a 3-stop green/gray/orange scale", () => {
  // median 49.95, σ 0.75, min/max sit exactly at median ± σ → no tails.
  const stops = costStops(49.95, 0.75, 49.2, 50.7);
  assert.equal(stops.length, 3);
  assert.deepEqual(stops[0], { value: 49.2, color: PALETTE.green });
  assert.deepEqual(stops[1], { value: 49.95, color: PALETTE.gray });
  assert.deepEqual(stops[2], { value: 50.7, color: PALETTE.orange });
});

test("costStops: a high tail (max > median + σ) adds a red stop", () => {
  // median 50, σ 5: min 45 == median − σ (no blue), max 70 > median + σ (red).
  const stops = costStops(50, 5, 45, 70);
  assert.equal(stops.length, 4);
  assert.deepEqual(stops[0], { value: 45, color: PALETTE.green });
  assert.deepEqual(stops[1], { value: 50, color: PALETTE.gray });
  assert.deepEqual(stops[2], { value: 55, color: PALETTE.orange });
  assert.deepEqual(stops[3], { value: 60, color: PALETTE.red });
});

test("costStops: a low tail (min < median − σ) adds a blue stop", () => {
  // median 50, σ 5: min 30 < median − σ (blue), max 55 == median + σ (no red).
  const stops = costStops(50, 5, 30, 55);
  assert.equal(stops.length, 4);
  assert.deepEqual(stops[0], { value: 40, color: PALETTE.blue });
  assert.deepEqual(stops[1], { value: 45, color: PALETTE.green });
  assert.deepEqual(stops[2], { value: 50, color: PALETTE.gray });
  assert.deepEqual(stops[3], { value: 55, color: PALETTE.orange });
});

test("costStops: both tails yield the full 5-stop scale", () => {
  // median 50, σ 5: min 30 < median − σ and max 70 > median + σ.
  const stops = costStops(50, 5, 30, 70);
  assert.equal(stops.length, 5);
  assert.deepEqual(stops[0], { value: 40, color: PALETTE.blue });
  assert.deepEqual(stops[1], { value: 45, color: PALETTE.green });
  assert.deepEqual(stops[2], { value: 50, color: PALETTE.gray });
  assert.deepEqual(stops[3], { value: 55, color: PALETTE.orange });
  assert.deepEqual(stops[4], { value: 60, color: PALETTE.red });
});

test("costStops: zero spread collapses to a single gray stop", () => {
  assert.deepEqual(costStops(50, 0, 50, 50), [{ value: 50, color: PALETTE.gray }]);
});

test("costStops: a null median (no data) yields no stops", () => {
  assert.deepEqual(costStops(null, null, null, null), []);
});

test("costStops: green/orange clamp to min/max when inside 1σ", () => {
  // min 47, max 53, median 50, σ 5: green = max(47, 45) = 47, orange = min(53, 55) = 53.
  const stops = costStops(50, 5, 47, 53);
  assert.equal(stops.length, 3);
  assert.deepEqual(stops[0], { value: 47, color: PALETTE.green });
  assert.deepEqual(stops[1], { value: 50, color: PALETTE.gray });
  assert.deepEqual(stops[2], { value: 53, color: PALETTE.orange });
});

test("colorFor: returns the stop color at a stop value", () => {
  const stops = costStops(50, 5, 30, 70);
  assert.equal(colorFor(50, stops), `rgb(${PALETTE.gray.join(", ")})`);
  assert.equal(colorFor(60, stops), `rgb(${PALETTE.red.join(", ")})`);
});

test("colorFor: interpolates between stops", () => {
  const stops = costStops(50, 5, 30, 70);
  // halfway (f=0.5) between gray [140,145,150] and orange [253,141,60]:
  //   r = round(140 + 113*0.5) = 197
  //   g = round(145 + (-4)*0.5) = 143
  //   b = round(150 + (-90)*0.5) = 105
  // (channels need not be monotonic — gray's green exceeds orange's.)
  assert.equal(colorFor(52.5, stops), "rgb(197, 143, 105)");
});

test("colorFor: clamps below the first and above the last stop", () => {
  const stops = costStops(50, 5, 30, 70);
  assert.equal(colorFor(0, stops), `rgb(${PALETTE.blue.join(", ")})`);
  assert.equal(colorFor(100, stops), `rgb(${PALETTE.red.join(", ")})`);
});

test("colorFor: no stops yields neutral gray", () => {
  assert.equal(colorFor(50, []), `rgb(${PALETTE.gray.join(", ")})`);
  assert.equal(colorFor(50, null), `rgb(${PALETTE.gray.join(", ")})`);
});
