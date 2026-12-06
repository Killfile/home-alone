// ============================================================================
// test/mapping.test.js — tests for THE MAPPING SEAM.
//
// The mapping seam (src/data/mapping.js) is the single boundary between the raw
// YAML shape and the normalized domain model. These tests pin its contract:
// defaults, total computation, unknown-item rejection, and ordering. If the YAML
// shape changes, these tests are what break first — and the domain/UI stay stable.
//
// Run: `npm test`  (node --test test/)
// ============================================================================

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  mapCatalog,
  mapLocation,
  buildDataset,
  toEpochMs,
} from "../src/data/mapping.js";

// ---------------------------------------------------------------------------
// Fixtures — raw objects shaped exactly like the parsed YAML.
// ---------------------------------------------------------------------------

const RAW_CATALOG = {
  version: 1,
  basket: [
    { id: "milk", name: "Whole milk", category: "dairy", unit: "half-gallon", quantity: 1 },
    { id: "orange-juice", name: "Orange juice", category: "beverages", unit: "carton", quantity: 1 },
    { id: "bread", name: "White bread", category: "bakery", unit: "loaf", quantity: 1 },
    { id: "macaroni-cheese", name: "Microwavable mac & cheese", category: "frozen", unit: "box", quantity: 1 },
    { id: "tv-dinner", name: "Microwavable TV dinner", category: "frozen", unit: "box", quantity: 1 },
    { id: "laundry-detergent", name: "Laundry detergent", category: "household", unit: "bottle", quantity: 1 },
    { id: "toilet-paper", name: "Toilet paper", category: "household", unit: "pack", quantity: 1 },
    { id: "dryer-sheets", name: "Dryer sheets", category: "household", unit: "pack", quantity: 1 },
    { id: "plastic-wrap", name: "Plastic wrap", category: "household", unit: "roll", quantity: 1 },
    { id: "army-men", name: "Plastic army men", category: "toys", unit: "bag", quantity: 1 },
  ],
};

// A complete snapshot of all 10 items at known prices.
function completePrices() {
  return [
    { item: "milk", price: 2.49, unit: "half-gallon" },
    { item: "orange-juice", price: 3.99, unit: "carton" },
    { item: "bread", price: 1.98, unit: "loaf" },
    { item: "macaroni-cheese", price: 2.49, unit: "box" },
    { item: "tv-dinner", price: 5.99, unit: "box" },
    { item: "laundry-detergent", price: 11.49, unit: "bottle" },
    { item: "toilet-paper", price: 6.98, unit: "pack" },
    { item: "dryer-sheets", price: 2.49, unit: "pack" },
    { item: "plastic-wrap", price: 2.99, unit: "roll" },
    { item: "army-men", price: 5.99, unit: "bag" },
  ];
}

// The known total of the complete basket above: 46.88.
const EXPECTED_TOTAL =
  2.49 + 3.99 + 1.98 + 2.49 + 5.99 + 11.49 + 6.98 + 2.49 + 2.99 + 5.99; // 46.88

function rawLocation(overrides = {}) {
  return {
    version: 1,
    location: {
      id: "60094",
      name: "Winnetka",
      state: "IL",
      country: "US",
      lat: 42.093,
      lng: -87.77,
      store: "Grand Food Center",
      ...overrides,
    },
    snapshots: [
      {
        date: "2026-01-15",
        store: "Grand Food Center",
        currency: "USD",
        source: "observed",
        prices: completePrices(),
      },
    ],
  };
}

// ---------------------------------------------------------------------------
// mapCatalog
// ---------------------------------------------------------------------------

test("mapCatalog: keys items by id and carries through quantity/unit", () => {
  const catalog = mapCatalog(RAW_CATALOG);
  assert.equal(catalog.version, 1);
  assert.equal(catalog.itemCount, 10);
  // `items` is an array of normalized items; `byId` is a Map for lookup.
  assert.equal(catalog.items.length, 10);
  assert.equal(catalog.byId.get("milk").unit, "half-gallon");
  assert.equal(catalog.byId.get("milk").quantity, 1);
  assert.equal(catalog.byId.get("army-men").name, "Plastic army men");
  // Every catalog item is reachable by its id.
  for (const item of RAW_CATALOG.basket) {
    assert.ok(catalog.byId.has(item.id), `missing catalog item ${item.id}`);
  }
});

// ---------------------------------------------------------------------------
// mapLocation — defaults, total, completeness
// ---------------------------------------------------------------------------

test("mapLocation: resolves defaults (currency USD, country US, store from location)", () => {
  const catalog = mapCatalog(RAW_CATALOG);
  // Omit currency on the snapshot; it should default to USD.
  const raw = rawLocation();
  delete raw.snapshots[0].currency;
  const { location, snapshots, warnings } = mapLocation(raw, catalog, { strict: true });

  // The location is FLAT and carries no currency — currency lives on the snapshot.
  assert.equal(location.country, "US");
  assert.equal(location.store, "Grand Food Center");
  assert.equal(location.currency, undefined);
  // Snapshot inherits the location's store when it omits its own, and defaults
  // its currency to USD.
  assert.equal(snapshots[0].store, "Grand Food Center");
  assert.equal(snapshots[0].currency, "USD");
  assert.equal(warnings.length, 0);
});

test("mapLocation: total = Σ price * quantity over catalog items", () => {
  const catalog = mapCatalog(RAW_CATALOG);
  const { snapshots } = mapLocation(rawLocation(), catalog, { strict: true });
  assert.ok(Math.abs(snapshots[0].total - EXPECTED_TOTAL) < 1e-9, "total mismatch");
  assert.equal(snapshots[0].itemCount, 10);
  assert.equal(snapshots[0].complete, true);
});

test("mapLocation: prices are keyed by catalog item id in the normalized model", () => {
  const catalog = mapCatalog(RAW_CATALOG);
  const { snapshots } = mapLocation(rawLocation(), catalog, { strict: true });
  const prices = snapshots[0].prices;
  assert.equal(typeof prices, "object");
  assert.equal(prices.milk.price, 2.49);
  assert.equal(prices.milk.unit, "half-gallon");
  // Not keyed by name or by array position — only by id.
  assert.equal(prices["Whole milk"], undefined);
});

test("mapLocation: unknown item id is rejected in strict mode", () => {
  const catalog = mapCatalog(RAW_CATALOG);
  const raw = rawLocation();
  raw.snapshots[0].prices.push({ item: "not-a-real-item", price: 9.99, unit: "box" });
  assert.throws(
    () => mapLocation(raw, catalog, { strict: true }),
    /unknown/i,
    "strict mode should throw on an unknown item id",
  );
});

test("mapLocation: unknown item id is a warning (not fatal) when not strict", () => {
  const catalog = mapCatalog(RAW_CATALOG);
  const raw = rawLocation();
  raw.snapshots[0].prices.push({ item: "not-a-real-item", price: 9.99, unit: "box" });
  const { warnings } = mapLocation(raw, catalog, { strict: false });
  assert.ok(warnings.some((w) => /unknown/i.test(w)), "expected an unknown-item warning");
});

test("mapLocation: a missing catalog item marks the snapshot incomplete", () => {
  const catalog = mapCatalog(RAW_CATALOG);
  const raw = rawLocation();
  // Drop the last item so the snapshot is missing army-men.
  raw.snapshots[0].prices = completePrices().slice(0, 9);
  const { snapshots, warnings } = mapLocation(raw, catalog, { strict: true });
  assert.equal(snapshots[0].complete, false);
  assert.equal(snapshots[0].itemCount, 9);
  // A missing item is not an error — only completeness/itemCount reflect it.
  assert.equal(warnings.length, 0);
});

test("mapLocation: tolerates a top-level location: key or a bare location object", () => {
  const catalog = mapCatalog(RAW_CATALOG);
  // Shape A: nested under `location:` (the YAML shape).
  const a = mapLocation(rawLocation(), catalog, { strict: true });
  assert.equal(a.location.id, "60094");
  // Shape B: the location fields at the top level (tolerant fallback).
  const bare = {
    id: "06035",
    name: "West Hartford",
    state: "CT",
    country: "US",
    lat: 41.76,
    lng: -72.69,
    store: "Kroger",
    snapshots: [
      {
        date: "2026-11-01",
        store: "Kroger",
        currency: "USD",
        source: "kroger",
        prices: completePrices(),
      },
    ],
  };
  const b = mapLocation(bare, catalog, { strict: true });
  assert.equal(b.location.id, "06035");
});

// ---------------------------------------------------------------------------
// buildDataset — ordering
// ---------------------------------------------------------------------------

test("buildDataset: sorts locations by id and snapshots by ts ascending", () => {
  // buildDataset takes (rawCatalog, rawLocations, opts) where rawLocations is an
  // array of { file, raw } — the shape loader.js produces.
  const rawLocations = [
    {
      file: "60094.example.yaml",
      raw: rawLocation({ id: "60094", name: "Winnetka", state: "IL", store: "Grand Food Center" }),
    },
    {
      file: "06035.example.yaml",
      raw: rawLocation({ id: "06035", name: "West Hartford", state: "CT", store: "Kroger" }),
    },
  ];
  // Give the 60094 location two snapshots in reverse chronological order.
  rawLocations[0].raw.snapshots = [
    { date: "2026-11-20", store: "Grand Food Center", currency: "USD", source: "s2", prices: completePrices() },
    { date: "2026-01-15", store: "Grand Food Center", currency: "USD", source: "s1", prices: completePrices() },
  ];

  const dataset = buildDataset(RAW_CATALOG, rawLocations, { strict: true });

  // Locations sorted ascending by id: "06035" < "60094". Output locations are flat.
  assert.deepEqual(dataset.locations.map((l) => l.id), ["06035", "60094"]);
  // Snapshots for 60094 sorted ascending by ts: Jan before Nov.
  const winnetka = dataset.locations.find((l) => l.id === "60094");
  assert.deepEqual(
    winnetka.snapshots.map((s) => s.date),
    ["2026-01-15", "2026-11-20"],
  );
});

// ---------------------------------------------------------------------------
// toEpochMs — handles both Date and string
// ---------------------------------------------------------------------------

test("toEpochMs: accepts an ISO string and a Date object", () => {
  const asString = toEpochMs("2026-01-15");
  const asDate = toEpochMs(new Date("2026-01-15"));
  assert.equal(asString, asDate);
  assert.ok(asString > 0);
});

test("toEpochMs: returns null for an unparseable date", () => {
  assert.equal(toEpochMs("not-a-date"), null);
  assert.equal(toEpochMs(undefined), null);
});
