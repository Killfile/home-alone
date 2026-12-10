// mapping.test.js — the mapping seam, end to end.
//
// The seam turns raw YAML files (the new file-centric data standard,
// data/prices.schema.json) into the normalized dataset that the domain layer
// consumes. It dispatches on each file's shape:
//   stores[]        -> price-check location(s)
//   entries[]       -> historic location(s)
//   inflation_only[]-> the inflation series
//
// These tests pin the seam's contract: classification, the normalized shapes,
// the raw-vs-normalized total split, null-total handling, partial-date parsing,
// duplicate-location merging, and the per-item includeInIndex flag.
//
// The raw shape is FLAT: a price-check store carries its fields directly
// (name, address, latitude, longitude, store_type, total_9_items,
// total_9_items_normalized, prices, source, source_url); a historic entry
// likewise (date, who, store, address, items, total, verification). The
// normalized snapshot's per-item map is `prices`; location coordinates are
// `lat`/`lng`.

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  classify,
  normalizeCatalog,
  buildDataset,
} from "../src/data/mapping.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

// A normalized catalog. normalizeCatalog is a thin pass-through that adds `byId`
// and `itemCount`; the seam's per-item lookup uses byId for unit / includeInIndex.
function normCatalog(items) {
  return normalizeCatalog({ version: 1, items });
}

// The canonical 10-item basket, but trimmed to the ids the tests exercise.
// `toy-soldiers` carries includeInIndex:false (it is not a real grocery item).
function catalog() {
  return normCatalog([
    { id: "milk-1gal-whole", name: "Milk, 1 gal whole", unit: "fl oz", quantity: 1, includeInIndex: true },
    { id: "tropicana-oj-52oz", name: "Tropicana orange juice", unit: "fl oz", quantity: 1, includeInIndex: true },
    { id: "wonder-bread-white-loaf", name: "White bread, name brand", unit: "oz", quantity: 1, includeInIndex: true },
    { id: "kraft-mac-cheese-7.25oz", name: "Kraft Macaroni & Cheese", unit: "oz", quantity: 1, includeInIndex: true },
    { id: "stouffers-turkey-dinner", name: "Stouffer's Turkey Dinner", unit: "oz", quantity: 1, includeInIndex: true },
    { id: "tide-liquid", name: "Tide Liquid Detergent", unit: "fl oz", quantity: 1, includeInIndex: true },
    { id: "quilted-northern-toilet-paper", name: "Quilted Northern TP", unit: "sq ft", quantity: 1, includeInIndex: true },
    { id: "snuggle-dryer-sheets", name: "Snuggle Dryer Sheets", unit: "sheets", quantity: 1, includeInIndex: true },
    { id: "plastic-wrap-roll", name: "Plastic Wrap", unit: "sq ft", quantity: 1, includeInIndex: true },
    { id: "toy-soldiers", name: "Toy Soldiers", unit: "each", quantity: 1, includeInIndex: false },
  ]);
}

// A raw price-check file (the new standard): one file per (date, region),
// carrying its own currency + basket and a flat list of stores.
function priceCheckFile(overrides = {}) {
  return {
    currency: "USD",
    basket: "home-alone-1990",
    date: "2026-12-05",
    region: "Adair County, OK",
    items: ["milk-1gal-whole", "tropicana-oj-52oz", "wonder-bread-white-loaf", "kraft-mac-cheese-7.25oz",
            "stouffers-turkey-dinner", "tide-liquid", "quilted-northern-toilet-paper",
            "snuggle-dryer-sheets", "plastic-wrap-roll", "toy-soldiers"],
    stores: [
      {
        name: "Walmart",
        store_type: "national_chain",
        address: "123 Main St, Stilwell, OK 74058",
        latitude: 37.13,
        longitude: -95.11,
        source: "walmart.com",
        source_url: "https://www.walmart.com",
        note: "Walmart Supercenter 81 (Stilwell)",
        prices: {
          "milk-1gal-whole": { price: 4.5, product: "Walmart Milk 1gal", source: "walmart.com", url: "https://walmart.com/x" },
          "tropicana-oj-52oz": { price: 3.25, normalized_price: 3.1, product: "Tropicana OJ", source: "walmart.com" },
          "toy-soldiers": { price: 9.99, include_in_index: false, note: "not a grocery item" },
        },
        total_9_items: 30.5,
        total_9_items_normalized: 28.75,
      },
    ],
    ...overrides,
  };
}

// A raw historic file: one entry per store / per topic, each its own location.
// The entry is flat: `store` is a string name (or null), `address` is a string
// (or null), `items` is the per-item price map.
function historicFile(overrides = {}) {
  return {
    currency: "USD",
    basket: "home-alone-1990",
    date_compiled: "2024-06-01",
    entries: [
      {
        date: "1985-03",
        who: "Aldi (1985 price list)",
        store: null,
        address: "456 Oak Ave, Phoenix, AZ 85001",
        source: "aldi archive",
        items: {
          "milk-1gal-whole": { price: 1.1, product: "Aldi Milk", source: "aldi archive" },
          "tropicana-oj-52oz": { price: 0.95, normalized_price: 1.0, product: "Tropicana OJ" },
        },
        total: 12.4,
        verification: "receipt scan",
      },
    ],
    ...overrides,
  };
}

// A raw inflation-only file: a modelled time series, not store prices.
function inflationFile(overrides = {}) {
  return {
    currency: "USD",
    basket: "home-alone-1990",
    inflation_only: [
      { year: 1985, value: 12.4, source: "BLS model", also_reported: [12.1, 12.7] },
      { year: 1990, value: 19.83, source: "in-film total" },
    ],
    ...overrides,
  };
}

// Wrap a single raw file the way loader.js hands it to buildDataset.
function oneFile(name, raw) {
  return { files: [{ file: name, raw }] };
}

// ---------------------------------------------------------------------------
// normalizeCatalog — the thin pass-through
// ---------------------------------------------------------------------------

test("normalizeCatalog adds byId + itemCount and does not mutate items", () => {
  const raw = {
    version: 1,
    items: [
      { id: "milk-1gal-whole", name: "Milk", unit: "fl oz", quantity: 1, includeInIndex: true },
      { id: "toy-soldiers", name: "Toy Soldiers", unit: "each", quantity: 1, includeInIndex: false },
    ],
  };
  const c = normalizeCatalog(raw);
  assert.equal(c.itemCount, 2);
  assert.ok(c.byId.get("milk-1gal-whole"));
  assert.equal(c.byId.get("toy-soldiers").includeInIndex, false);
  // The original items array is not mutated.
  assert.equal(raw.items[0].byId, undefined);
});

// ---------------------------------------------------------------------------
// classify — the file-shape dispatch (mirrors validate.py's first-match order)
// ---------------------------------------------------------------------------

test("classify dispatches stores > entries > inflation_only", () => {
  assert.equal(classify(priceCheckFile()), "price-check");
  assert.equal(classify(historicFile()), "historic");
  assert.equal(classify(inflationFile()), "inflation");
  // First-match: a file with both stores and entries is a price-check.
  assert.equal(classify({ stores: [], entries: [] }), "price-check");
  assert.equal(classify({ entries: [], inflation_only: [] }), "historic");
});

// ---------------------------------------------------------------------------
// buildDataset — price-check
// ---------------------------------------------------------------------------

test("buildDataset maps a price-check store into a location + snapshot", () => {
  const ds = buildDataset(oneFile("prices-2026-12-05-adair-county-ok.yaml", priceCheckFile()), catalog());

  assert.equal(ds.locations.length, 1);
  const loc = ds.locations[0];
  assert.equal(loc.kind, "price-check");
  assert.equal(loc.name, "Walmart");
  assert.equal(loc.storeType, "national_chain");
  assert.equal(loc.region, "Adair County, OK");
  assert.equal(loc.state, "OK"); // deriveState from the region
  assert.equal(loc.lat, 37.13);
  assert.equal(loc.lng, -95.11);

  const snap = loc.snapshots[0];
  assert.equal(snap.date, "2026-12-05");
  assert.equal(snap.ts, Date.UTC(2026, 11, 5));
  // Raw-vs-normalized total split (METHODOLOGY §5): total = normalized, totalRaw = raw.
  assert.equal(snap.total, 28.75);
  assert.equal(snap.totalRaw, 30.5);
  assert.equal(snap.kind, "price-check");

  // Per-item entry shape (the snapshot's per-item map is `prices`).
  const milk = snap.prices["milk-1gal-whole"];
  assert.equal(milk.price, 4.5);
  assert.equal(milk.unit, "fl oz"); // from the catalog
  assert.equal(milk.includeInIndex, true);
  assert.equal(milk.source, "walmart.com");

  const oj = snap.prices["tropicana-oj-52oz"];
  assert.equal(oj.price, 3.25);
  assert.equal(oj.normalizedPrice, 3.1); // normalized_price carried through

  // toy-soldiers keeps includeInIndex:false from the entry; its note is `note`.
  const toys = snap.prices["toy-soldiers"];
  assert.equal(toys.includeInIndex, false);
  assert.equal(toys.notes, "not a grocery item");
});

test("buildDataset records region/state on the location (price-check)", () => {
  const ds = buildDataset(oneFile("f.yaml", priceCheckFile({ region: "Maricopa County, AZ" })), catalog());
  const loc = ds.locations[0];
  assert.equal(loc.region, "Maricopa County, AZ");
  assert.equal(loc.state, "AZ");
});

// ---------------------------------------------------------------------------
// buildDataset — null-total handling
// ---------------------------------------------------------------------------

test("an unpriced store (empty prices, no totals) yields a null-total snapshot", () => {
  const raw = priceCheckFile({
    stores: [
      {
        name: "Harps Food Stores",
        store_type: "local",
        address: "419 N 2nd St, Stilwell, OK 74078",
        latitude: null,
        longitude: null,
        prices: {},
      },
    ],
  });
  const ds = buildDataset(oneFile("f.yaml", raw), catalog());
  const snap = ds.locations[0].snapshots[0];
  assert.equal(snap.total, null);
  assert.equal(snap.totalRaw, null);
  assert.deepEqual(snap.prices, {});
  assert.equal(ds.locations[0].lat, null);
});

// ---------------------------------------------------------------------------
// buildDataset — historic
// ---------------------------------------------------------------------------

test("buildDataset maps a historic entry into a location + snapshot", () => {
  const ds = buildDataset(oneFile("prices-historic-aldi.yaml", historicFile()), catalog());

  assert.equal(ds.locations.length, 1);
  const loc = ds.locations[0];
  assert.equal(loc.kind, "historic");
  assert.equal(loc.name, "Aldi (1985 price list)"); // falls back to `who` when entry has no store
  assert.equal(loc.region, "456 Oak Ave, Phoenix, AZ 85001"); // entry address
  assert.equal(loc.state, "AZ"); // deriveState from the entry address

  const snap = loc.snapshots[0];
  assert.equal(snap.date, "1985-03");
  assert.equal(snap.ts, Date.UTC(1985, 2, 1)); // partial date -> day 1 of the month
  assert.equal(snap.total, 12.4); // as-reported total (METHODOLOGY §7)
  assert.equal(snap.totalRaw, null); // historic has no raw-vs-normalized split
  assert.equal(snap.who, "Aldi (1985 price list)");
  assert.equal(snap.verification, "receipt scan");
  assert.equal(snap.kind, "historic");
  assert.equal(snap.prices["milk-1gal-whole"].price, 1.1);
});

test("a historic entry with its own store uses that store's name + address", () => {
  const raw = historicFile({
    entries: [
      {
        date: "2024-01-15",
        store: "Walmart.com",
        store_type: "national_chain",
        address: "online, Pullman, WA 99163",
        latitude: 46.7,
        longitude: -117.2,
        items: { "milk-1gal-whole": { price: 3.8, product: "Walmart Milk" } },
        total: 22.1,
      },
    ],
  });
  const ds = buildDataset(oneFile("prices-historic-walmart.yaml", raw), catalog());
  const loc = ds.locations[0];
  assert.equal(loc.name, "Walmart.com");
  assert.equal(loc.region, "online, Pullman, WA 99163");
  assert.equal(loc.state, "WA");
  assert.equal(loc.lat, 46.7);
  assert.equal(loc.lng, -117.2);
});

// ---------------------------------------------------------------------------
// buildDataset — inflation
// ---------------------------------------------------------------------------

test("buildDataset maps an inflation-only file into the inflation series", () => {
  const ds = buildDataset(oneFile("prices-historic-inflation-only.yaml", inflationFile()), catalog());
  assert.equal(ds.locations.length, 0); // inflation is not a location
  assert.equal(ds.inflation.length, 2);
  assert.deepEqual(ds.inflation[0], { year: 1985, value: 12.4, source: "BLS model", alsoReported: [12.1, 12.7] });
  assert.deepEqual(ds.inflation[1], { year: 1990, value: 19.83, source: "in-film total", alsoReported: null });
  assert.equal(ds.meta.inflationCount, 2);
});

// ---------------------------------------------------------------------------
// buildDataset — duplicate location merging
// ---------------------------------------------------------------------------

test("two files that name the same store merge into one location with two snapshots", () => {
  // Same store (name + address + type) across two dates -> one location, two snapshots.
  const raw = {
    files: [
      {
        file: "a.yaml",
        raw: priceCheckFile({
          date: "2024-01-01",
          region: "Bridgeport, CT",
          stores: [{
            name: "Walmart",
            store_type: "national_chain",
            address: "100 Bridgeport Ave, Bridgeport, CT 06604",
            latitude: 41.18,
            longitude: -73.19,
            prices: { "milk-1gal-whole": { price: 3.5 } },
            total_9_items: 25,
            total_9_items_normalized: 24,
          }],
        }),
      },
      {
        file: "b.yaml",
        raw: priceCheckFile({
          date: "2025-06-01",
          region: "Fairfield County, CT",
          stores: [{
            name: "Walmart",
            store_type: "national_chain",
            address: "100 Bridgeport Ave, Bridgeport, CT 06604",
            latitude: 41.18,
            longitude: -73.19,
            prices: { "milk-1gal-whole": { price: 3.9 } },
            total_9_items: 27,
            total_9_items_normalized: 26,
          }],
        }),
      },
    ],
  };
  const ds = buildDataset(raw, catalog());
  assert.equal(ds.locations.length, 1);
  const loc = ds.locations[0];
  assert.equal(loc.snapshots.length, 2);
  // Snapshots are ascending by ts.
  assert.equal(loc.snapshots[0].date, "2024-01-01");
  assert.equal(loc.snapshots[1].date, "2025-06-01");
  assert.equal(ds.meta.snapshotCount, 2);
});

// ---------------------------------------------------------------------------
// buildDataset — per-item tolerance
// ---------------------------------------------------------------------------

test("an unknown item id is recorded with a null unit (no catalog match)", () => {
  const raw = priceCheckFile({
    stores: [{
      name: "Walmart",
      store_type: "national_chain",
      address: "x",
      latitude: null,
      longitude: null,
      prices: { "not-a-real-item": { price: 1.0 } },
      total_9_items: 1.0,
      total_9_items_normalized: 1.0,
    }],
  });
  const ds = buildDataset(oneFile("f.yaml", raw), catalog());
  const item = ds.locations[0].snapshots[0].prices["not-a-real-item"];
  // The seam records what it sees; an unknown id has no catalog unit.
  assert.equal(item.price, 1.0);
  assert.equal(item.unit, null);
  assert.equal(item.includeInIndex, true); // falls back to the default
});

test("a null price entry is skipped and warned", () => {
  const raw = priceCheckFile({
    stores: [{
      name: "Walmart",
      store_type: "national_chain",
      address: "x",
      latitude: null,
      longitude: null,
      prices: { "milk-1gal-whole": null },
      total_9_items: 0,
      total_9_items_normalized: 0,
    }],
  });
  const ds = buildDataset(oneFile("f.yaml", raw), catalog());
  assert.equal(ds.locations[0].snapshots[0].prices["milk-1gal-whole"], undefined);
  assert.ok(ds.meta.warnings.some((w) => /null price/i.test(w)));
});

// ---------------------------------------------------------------------------
// buildDataset — meta
// ---------------------------------------------------------------------------

test("buildDataset reports meta counts for a mixed corpus", () => {
  const raw = {
    files: [
      { file: "pc.yaml", raw: priceCheckFile() },
      { file: "hist.yaml", raw: historicFile() },
      { file: "inf.yaml", raw: inflationFile() },
    ],
  };
  const ds = buildDataset(raw, catalog());
  assert.equal(ds.locations.length, 2); // 1 price-check + 1 historic
  assert.equal(ds.inflation.length, 2);
  assert.equal(ds.meta.inflationCount, 2);
  assert.equal(ds.meta.locationCount, 2);
  assert.equal(ds.meta.files, 3);
  assert.ok(ds.meta.loadedAt);
  // latestDate is the newest snapshot ts (epoch ms) across the dataset — here the
  // 2026-12-05 price-check snapshot, not the 1985-03 historic one.
  assert.equal(ds.meta.latestDate, Date.UTC(2026, 11, 5));
});

// ---------------------------------------------------------------------------
// buildDataset — partial-date parsing (tested via the snapshot ts/date)
// ---------------------------------------------------------------------------

test("partial dates parse to the start of their period (UTC)", () => {
  const raw = {
    files: [
      {
        file: "year.yaml",
        raw: historicFile({
          entries: [{ date: "1985", who: "A", store: null, address: "1 A St, Austin, TX 78701", items: {}, total: 10 }],
        }),
      },
      {
        file: "month.yaml",
        raw: historicFile({
          entries: [{ date: "1985-03", who: "B", store: null, address: "2 B St, Austin, TX 78701", items: {}, total: 11 }],
        }),
      },
      {
        file: "day.yaml",
        raw: historicFile({
          entries: [{ date: "1985-03-15", who: "C", store: null, address: "3 C St, Austin, TX 78701", items: {}, total: 12 }],
        }),
      },
    ],
  };
  const ds = buildDataset(raw, catalog());
  const byName = Object.fromEntries(ds.locations.map((l) => [l.name, l.snapshots[0]]));
  assert.equal(byName.A.date, "1985");
  assert.equal(byName.A.ts, Date.UTC(1985, 0, 1));
  assert.equal(byName.B.date, "1985-03");
  assert.equal(byName.B.ts, Date.UTC(1985, 2, 1));
  assert.equal(byName.C.date, "1985-03-15");
  assert.equal(byName.C.ts, Date.UTC(1985, 2, 15));
});
