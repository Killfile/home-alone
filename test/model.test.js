// ============================================================================
// test/model.test.js — tests for the pure DOMAIN layer.
//
// The domain layer (src/domain/model.js) consumes ONLY the normalized dataset
// produced by the mapping seam. These tests pin its contract: snapshot
// selection over the time axis, filtering, and the summary statistics.
//
// Run: `npm test`  (node --test test/)
// ============================================================================

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  latestSnapshot,
  snapshotAsOf,
  locationTotalAsOf,
  filterLocations,
  summary,
  perItemStats,
  timeSeries,
  rankLocations,
} from "../src/domain/model.js";

// ---------------------------------------------------------------------------
// Fixtures — a normalized dataset (post-seam shape).
//
// The mapping seam flattens the raw `location:` key, so a normalized location is
// a flat object: { id, name, state, country, lat, lng, store, snapshots }.
// Currency lives on each snapshot, not on the location.
// ---------------------------------------------------------------------------

// Two locations, each with two dated snapshots, so the time axis is exercised.
function makeDataset() {
  const mk = (id, name, state, store, lat, lng, snaps) => ({
    id,
    name,
    state,
    country: "US",
    lat,
    lng,
    store,
    snapshots: snaps,
  });

  const winnetka = mk("60094", "Winnetka", "IL", "Grand Food Center", 42.093, -87.77, [
    {
      date: "2026-01-15",
      ts: Date.parse("2026-01-15"),
      store: "Grand Food Center",
      currency: "USD",
      source: "s1",
      notes: "",
      prices: { milk: { price: 2.49, unit: "half-gallon" }, "army-men": { price: 5.99, unit: "bag" } },
      total: 46.88,
      itemCount: 10,
      complete: true,
    },
    {
      date: "2026-11-20",
      ts: Date.parse("2026-11-20"),
      store: "Grand Food Center",
      currency: "USD",
      source: "s2",
      notes: "",
      prices: { milk: { price: 2.79, unit: "half-gallon" }, "army-men": { price: 6.49, unit: "bag" } },
      total: 50.7,
      itemCount: 10,
      complete: true,
    },
  ]);

  const westHartford = mk("06035", "West Hartford", "CT", "Kroger", 41.76, -72.69, [
    {
      date: "2026-11-01",
      ts: Date.parse("2026-11-01"),
      store: "Kroger",
      currency: "USD",
      source: "s1",
      notes: "",
      prices: { milk: { price: 2.69, unit: "half-gallon" }, "army-men": { price: 6.29, unit: "bag" } },
      total: 49.2,
      itemCount: 10,
      complete: true,
    },
  ]);

  return {
    catalog: {
      version: 1,
      itemCount: 2,
      // `items` is an array of normalized catalog items (the seam produces this).
      items: [
        { id: "milk", name: "Whole milk", unit: "half-gallon", quantity: 1 },
        { id: "army-men", name: "Plastic army men", unit: "bag", quantity: 1 },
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
  assert.equal(s.maxLabel, "Winnetka, IL (2026-11-20)");
  assert.equal(s.minLabel, "West Hartford, CT (2026-11-01)");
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

test("perItemStats: min/max/average per catalog item", () => {
  const ds = makeDataset();
  const stats = perItemStats(ds, { asOf: Date.parse("2026-12-01") });
  const milk = stats.find((s) => s.id === "milk");
  // Milk prices across the two latest snapshots: 2.79 (Winnetka Nov) and
  // 2.69 (West Hartford).
  assert.ok(Math.abs(milk.min - 2.69) < 1e-9);
  assert.ok(Math.abs(milk.max - 2.79) < 1e-9);
  assert.ok(Math.abs(milk.average - (2.79 + 2.69) / 2) < 1e-9);
  assert.equal(milk.count, 2);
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
