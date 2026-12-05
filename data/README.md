# Data Specification

This directory holds the dataset: a **dated, itemized record of what Kevin
McCallister's grocery list costs, by location.** The site reads these files and
renders a filterable map of the country with summary statistics
(highest / lowest / average, over time).

> **Data gathering is a separate task.** This document defines the *shape* of the
> data so that anyone (or any agent) can add a location without breaking the site.

---

## Layout

```
data/
  catalog.yaml              # the canonical list of items (the "basket") — LOCKED
  locations/
    <zip>.yaml              # one file per location, one or more dated snapshots
    <zip>.example.yaml      # templates — the app IGNORES *.example.yaml
  README.md                 # this file
../schema/
  catalog.schema.json       # JSON Schema for catalog.yaml
  location.schema.json      # JSON Schema for locations/*.yaml
```

---

## 1. The catalog — `catalog.yaml`

The catalog is the **single source of truth** for *what* is being compared. It
lists the 10 items from the 1990 film, each with a stable `id`.

```yaml
version: 1

basket:
  - id: milk
    name: Whole milk
    category: dairy
    unit: half-gallon
    quantity: 1
    notes: "Whole milk, 1/2 gallon"
  # ... 9 more items
```

| Field      | Type   | Meaning                                                        |
|------------|--------|---------------------------------------------------------------|
| `id`       | string | Stable slug referenced by location files. `^[a-z0-9-]+$`.     |
| `name`     | string | Human-readable name.                                           |
| `category` | string | UI grouping: `dairy`, `beverages`, `bakery`, `frozen`, `household`, `toys`. |
| `unit`     | string | Canonical size the item is priced in (`half-gallon`, `loaf`, …). |
| `quantity` | number | How many of the item are in the trip. Multiplies into the total. |
| `notes`    | string | Optional (brand, size, etc.).                                  |

**The catalog is locked.** Do not add, remove, or rename items without a
coordinated change to `catalog.yaml` *and* `schema/catalog.schema.json`. Location
files may only reference the `id` values defined here.

### Total cost of the list

For a snapshot, the **total** is computed by the site (not stored) as:

```
total = Σ  price(item) * quantity(item)     over every catalog item
```

Each `price` is quoted in the item's `unit` (the catalog's canonical unit unless
the snapshot overrides it).

---

## 2. Location files — `locations/<zip>.yaml`

One file per location. Each file has a `location` block (where) and a `snapshots`
array (when + what it cost).

```yaml
version: 1

location:
  id: "06035"          # ZIP code, quoted to keep leading zeros
  name: West Hartford
  state: CT
  country: US
  lat: 41.7600
  lng: -72.6900
  store: Kroger        # optional default store for this location

snapshots:
  - date: 2026-11-01
    store: Kroger      # optional; overrides location.store
    currency: USD      # optional; defaults to USD
    source: "Kroger website, 2026-11-01"   # optional provenance
    prices:
      - item: milk
        price: 2.69
        unit: half-gallon        # optional; defaults to the catalog unit
      - item: orange-juice
        price: 4.19
      # ... one entry per catalog item
```

### `location` block

| Field     | Required | Meaning                                                        |
|-----------|:--------:|---------------------------------------------------------------|
| `id`      | yes      | US ZIP code, **quoted** (`"06035"`). May be ZIP+4.            |
| `name`    | yes      | City or store name.                                            |
| `state`   | yes      | Two-letter state/territory code (`CT`).                        |
| `country` | no       | ISO alpha-2, defaults to `US`.                                 |
| `lat`     | yes      | Latitude (-90…90).                                             |
| `lng`     | yes      | Longitude (-180…180).                                          |
| `store`   | no       | Default store name for this location.                          |

### `snapshots` array

Each snapshot is one shopping trip (a store, on a date). The **time axis** is the
`date` of each snapshot, so a single location can have many.

| Field      | Required | Meaning                                                        |
|------------|:--------:|---------------------------------------------------------------|
| `date`     | yes      | ISO 8601 calendar date, e.g. `2026-01-15`.                    |
| `store`    | no       | Store for this snapshot; overrides `location.store`.           |
| `currency` | no       | ISO 4217 code, defaults to `USD`.                              |
| `source`   | no       | Provenance for the whole snapshot.                             |
| `prices`   | yes      | One entry per catalog item observed.                           |

### `prices` entries

| Field    | Required | Meaning                                                        |
|----------|:--------:|---------------------------------------------------------------|
| `item`   | yes      | Catalog `id` this price is for (e.g. `milk`).                 |
| `price`  | yes      | Unit price in the snapshot currency.                           |
| `unit`   | no       | Size the price is quoted in; defaults to the catalog unit.     |
| `source` | no       | Per-item provenance (`shelf price`, `online`, …).             |
| `notes`  | no       | Free text (`on sale`, `store brand`, …).                      |

---

## 3. The time axis

Each snapshot carries a `date`. The site can therefore:

- show a location's **price history** (one location, many dates),
- show a **cross-section** "as of" a chosen date (all locations, one date),
- compute **summary stats over time** (e.g. how the average total has moved).

Add a new dated snapshot to a location's `snapshots` array to extend the history.

---

## 4. Summary data

The site derives these from the data (nothing is pre-computed or stored):

- **Per location:** total list cost, and per-item prices, for a chosen date.
- **Per item, across locations:** highest / lowest / average / median unit price.
- **Across locations:** highest / lowest / average **total** list cost.
- **Over time:** how each of the above moves across snapshot dates.

---

## 5. Conventions

- **One file per location**, named by ZIP: `locations/60094.yaml`.
- **Coordinate by location.** Each location file is "owned" by whoever is
  gathering it, so parallel agents rarely touch the same file. If two people work
  the same ZIP, coordinate to avoid merge conflicts.
- **Quote ZIP codes** (`"06035"`) so YAML doesn't strip the leading zero.
- **Price in the catalog unit.** If a store sells a different size, record the
  actual `unit` and note it; the site can normalize later.
- **Always include `date`.** A snapshot with no date is useless on the time axis.
- **Prefer real prices with a `source`.** Provenance makes the data trustworthy.
- **Templates are `*.example.yaml`.** The app ignores them. Copy one, rename it,
  and fill in real data.

---

## 6. Adding a location (quick start)

1. `cp data/locations/06035.example.yaml data/locations/<your-zip>.yaml`
2. Fill in the `location` block (ZIP, city, state, lat/lng, store).
3. Fill in one `snapshots` entry: a `date` and a `prices` list for all 10 items.
4. Validate (below).
5. Commit and open a pull request.

## 7. Validation

Every file is checked against its JSON Schema in `../schema/`. From the repo root:

```bash
# with ajv-cli:
npx ajv-cli validate -s schema/location.schema.json -d "data/locations/*.yaml"
npx ajv-cli validate -s schema/catalog.schema.json -d data/catalog.yaml
```

(Any JSON-Schema 2020-12 validator works. The site's build step will run this too.)
