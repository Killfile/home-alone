# Data Specification

This directory holds the dataset: a **dated, itemized record of what Kevin
McCallister's grocery list costs, by location and over time.** The site reads
these files and renders a filterable map of the country with summary statistics
(highest / lowest / average / median, over time).

> **Data gathering is a separate task.** This document defines the *shape* of the
> data so that anyone (or any agent) can add a location without breaking the site.

---

## Layout

```
data/
  locations/
    prices-*.yaml          # one file per location / source; three kinds (below)
  prices.schema.json       # the single JSON Schema every file must satisfy
  validate.py              # Python cross-check of the schema (the authority)
  check_schema.py          # regression harness: schema vs validate.py
  README.md                # this file
```

There is **no `catalog.yaml`** and **no `schema/` directory.** The basket is
fixed by [`../BASKET_SPEC.md`](../BASKET_SPEC.md) and reconstructed statically in
[`../src/data/catalog.js`](../src/data/catalog.js); the only schema on disk is
`prices.schema.json`, which every location file is checked against.

---

## The basket

The 10 items from the 1990 film are fixed. Each has a stable `id` used as the key
in every file's per-item price map:

| # | Item | `id` |
|---|------|------|
| 1 | Milk, 1 gal whole | `milk-1gal-whole` |
| 2 | Tropicana orange juice | `tropicana-oj-52oz` |
| 3 | White bread, name brand | `wonder-bread-white-loaf` |
| 4 | Kraft Macaroni & Cheese | `kraft-mac-cheese-7.25oz` |
| 5 | Stouffer's turkey dinner | `stouffers-turkey-dinner` |
| 6 | Tide liquid laundry detergent | `tide-liquid` |
| 7 | Quilted Northern toilet paper | `quilted-northern-toilet-paper` |
| 8 | Snuggle dryer sheets | `snuggle-dryer-sheets` |
| 9 | Plastic wrap | `plastic-wrap-roll` |
| 10 | Toy soldiers | `toy-soldiers` |

The **toy soldiers** item is kept for authenticity but is **excluded from the
index** — it must carry `include_in_index: false` wherever it appears. The
substitute toy varies by store and is not nationally comparable, so it never
enters the per-item statistics or the comparable totals.

---

## File kinds

Every file in `data/locations/` is one of **three kinds**, dispatched by the
**first top-level key present** (`stores` → `entries` → `inflation_only`), the
same order `validate.py` uses. All three share two required top-level fields:

| Field | Value |
|-------|-------|
| `currency` | must be exactly `USD` |
| `basket`   | must be exactly `home-alone-1990` |

### 1. Price-check — `stores[]`

A **like-for-like** basket run at one or more stores on a single date. This is
the comparable index.

```yaml
date: 2026-12-05
region: Lakeland-Winter Haven, FL
currency: USD
basket: home-alone-1990
items:
- milk-1gal-whole
- tropicana-oj-52oz
- wonder-bread-white-loaf
- kraft-mac-cheese-7.25oz
- stouffers-turkey-dinner
- tide-liquid
- quilted-northern-toilet-paper
- snuggle-dryer-sheets
- plastic-wrap-roll
- toy-soldiers
excluded_from_index:
- id: toy-soldiers
  reason: Substitute toy varies by store; not nationally comparable.
stores:
- name: Walmart
  address: 3501 S Florida Ave, Lakeland, FL 33803
  latitude: 28.000878
  longitude: -81.959246
  note: Supercenter 779, Lakeland. 9-item total $52.74 (normalized $53.25)
  prices:
    milk-1gal-whole:
      product: Great Value Whole Vitamin D Milk, Gallon, 128 fl oz
      price: 3.38
      url: https://www.walmart.com/ip/10450114
    tropicana-oj-52oz:
      product: Tropicana Pure Premium 100% Orange Juice, 46 fl oz
      price: 3.88
      was: 4.34
      normalized_price: 4.39
      normalized_note: 46 fl oz at $3.88 -> $0.0843/fl oz x 52 fl oz = $4.39
      note: No 52 oz stocked for pickup/delivery
      url: https://www.walmart.com/ip/5512318310
    # ... one entry per item; the toy entry carries include_in_index: false
  total_9_items: 52.74
  total_10_items: 54.02
  total_9_items_normalized: 53.25
  total_10_items_normalized: 54.53
  store_type: national_chain
  source: Walmart (connector, ZIP 33803)
  source_url: https://www.walmart.com
- name: Publix
  address: 2515 S Florida Ave, Lakeland, FL 33803
  latitude: 28.014903
  longitude: -81.958388
  note: ...
  prices: { ... }
  total_9_items: 76.67
  total_10_items: 77.95
  total_9_items_normalized: 76.39
  total_10_items_normalized: 77.67
  store_type: regional_chain
  source: Publix
  source_url: https://delivery.publix.com
```

**File-level fields**

| Field | Required | Meaning |
|-------|:--------:|---------|
| `date` | yes | The price-check date (`YYYY`, `YYYY-MM`, or `YYYY-MM-DD`). |
| `region` | yes | Non-empty region label, e.g. `Lakeland-Winter Haven, FL`. |
| `items` | yes | Exactly the 10 canonical `id`s, in any order. |
| `excluded_from_index` | yes | At least one entry naming `toy-soldiers` with a non-empty `reason`. |
| `stores` | yes | One or more store blocks (below). |

**Store block**

| Field | Required | Meaning |
|-------|:--------:|---------|
| `name` | no | Store name (used for the label). |
| `address` | yes | Non-empty street address. |
| `store_type` | yes | `national_chain` · `regional_chain` · `local` · `online`. |
| `source` | yes | Non-empty provenance for the store's prices. |
| `source_url` | yes | Non-empty URL for the source. |
| `latitude` / `longitude` | — | Both present (numbers) or both absent/null. A store with **no coordinates must carry a `note`** explaining why it was not priced. |
| `note` | — | Free text; required when coordinates are null. |
| `prices` | — | A map of item `id` → price entry (or null). |
| `total_9_items` | — | Sum of the 9 non-toy prices (raw). |
| `total_10_items` | — | Sum of all 10 prices (raw). |
| `total_9_items_normalized` | — | Sum of the 9 normalized prices — **the comparable index total.** |
| `total_10_items_normalized` | — | Sum of all 10 normalized prices (toy at shelf price). |

**Per-item price entry** (a value in the `prices` map)

| Field | Required | Meaning |
|-------|:--------:|---------|
| `price` | — | Unit price in `USD`; `null` when the item was not priced. |
| `normalized_price` | — | Price normalized to the reference size (see §Totals). |
| `product` | — | The actual product bought. **Required and non-empty when `price` is set.** |
| `include_in_index` | — | `false` for `toy-soldiers`; otherwise defaults to `true`. |
| `was` | — | Optional "was" / regular price. |
| `url` | — | Per-item product URL. |
| `note` | — | Free text (substitution, size note, …). |
| `normalized_note` | — | How `normalized_price` was derived. |

**Brand rules (price-check only).** White bread must be a national name brand
(`Wonder` / `Sara Lee` / `Butternut`), never a store brand; plastic wrap must be
`Saran` or `Glad`. Historic entries are brand-exempt.

### 2. Historic — `entries[]`

**Other people's pricings** of the basket, collected for the time axis. They are
**not like-for-like** — baskets vary by store, brand, size and coupon, and tax is
sometimes included and sometimes not. They feed the time series but are excluded
from the ranking / summary / per-item statistics.

```yaml
date_compiled: 2026-12-05
basket: home-alone-1990
currency: USD
store: Albertsons
entries:
- date: 2023-12-11
  who: Chuck Warren, Breaking Battlegrounds (Substack)
  source: Breaking Battlegrounds Substack
  source_url: https://breakingbattlegrounds.substack.com/p/is-the-kevin-mccallister-grocery
  store: Albertsons
  address: Arizona
  latitude: null
  longitude: null
  store_type: national_chain
  total: 54.19
  total_note: After discounts; $59.71 before tax
  items:
    toy-soldiers:
      product: Plastic army figurines (Walmart)
      price: 9.66
      include_in_index: false
  note: ...
  verification: index
```

**File-level fields**

| Field | Required | Meaning |
|-------|:--------:|---------|
| `date_compiled` | yes | When the file was compiled (truthy). |
| `entries` | — | One or more historic entries (below). At least one of `entries` / `inflation_only` must be present. |

**Historic entry**

| Field | Required | Meaning |
|-------|:--------:|---------|
| `date` | yes | The pricing date (`YYYY`, `YYYY-MM`, or `YYYY-MM-DD`). |
| `who` | yes | Non-empty attribution. |
| `source` | yes | Non-empty source name. |
| `source_url` | yes | Non-empty source URL. |
| `total` | yes | Non-negative reported total (**as reported**, not normalized). |
| `store` | — | Store name (a string or `null`; falls back to `who` for the label). |
| `address` | — | A string (may be a bare state like `Arizona`) or `null`. |
| `latitude` / `longitude` | — | Both present or both null (no `note` required here). |
| `store_type` | — | As in price-check. |
| `total_note` | — | Free text. |
| `items` | — | A brand-exempt price map (or `null`). |
| `note` | — | Free text. |
| `verification` | — | Free text. |

### 3. Inflation-only — `inflation_only[]`

Modelled inflation adjustments of the $19.83 film total — **not store pricings.**
Kept separate so they never mix with real visits. Exposed via `/api/inflation`.

```yaml
date_compiled: 2026-12-05
basket: home-alone-1990
currency: USD
inflation_only:
- year: 2023
  value: 46.59
  source: BLS buying power, via PolitiFact
  also_reported:
  - value: 47.13
    source: The Dispatch, Nov 2023
  - value: 45.6
    source: Cheapism
```

**Inflation row**

| Field | Required | Meaning |
|-------|:--------:|---------|
| `value` | yes | The modelled value (a number). |
| `source` | yes | Non-empty source. |
| `year` | — | The year the value refers to. |
| `also_reported` | — | A list of `{ value, source }` alternative figures. |

---

## Totals and normalization

See [`../METHODOLOGY.md`](../METHODOLOGY.md) for the full method. In short:

- **Price-check totals are stored, not computed.** `total_9_items_normalized` is
  the **comparable index total** (prices normalized to reference sizes by unit
  price); `total_9_items` is the raw sum. The site reads these directly — it does
  **not** recompute them from the catalog.
- **Historic totals are as-reported** (`total`), never normalized.
- **Unpriced stores** (an empty `prices` map) carry `null` totals and are excluded
  from the ranking / summary / per-item statistics.
- The **toy soldiers** item is always `include_in_index: false` and is dropped from
  per-item statistics and the index.

---

## The time axis

Each price-check file carries a `date`; each historic entry carries a `date`. The
site can therefore show a location's **price history**, an **"as of" cross-section**
(all locations at one date), and **summary stats over time.** Add a new dated
snapshot (a new store, or a new `entries` item) to extend the history.

---

## Conventions

- **One file per location / source**, named `prices-*.yaml` in `data/locations/`.
- **Quote dates** (`'2023-12-11'`) so YAML keeps them as strings; bare
  `YYYY-MM-DD` is also accepted.
- **Always include `date`** (price-check) or `date_compiled` (historic). A
  snapshot with no date is useless on the time axis.
- **Prefer real prices with a `source` and `source_url`.** Provenance makes the
  data trustworthy.
- **Flag the toy** with `include_in_index: false` wherever it appears.
- **No `*.example.yaml` templates** — copy a real file and adapt it.

---

## Adding a location (quick start)

1. Copy an existing file of the kind you want:
   - a price-check: `cp data/locations/prices-2026-12-05-lakeland.yaml data/locations/prices-<date>-<region>.yaml`
   - a historic: `cp data/locations/prices-historic-albertsons.yaml data/locations/prices-historic-<source>.yaml`
   - an inflation-only: `cp data/locations/prices-historic-inflation-only.yaml data/locations/prices-historic-<source>.yaml`
2. Fill in the fields for your kind (above).
3. Validate (below).
4. Commit and open a pull request.

---

## Validation

Every file is checked against the single JSON Schema,
[`prices.schema.json`](prices.schema.json). From the repo root:

```bash
npm run validate            # Node: checks every data/locations/prices-*.yaml
python3 data/validate.py data/locations/prices-*.yaml   # Python cross-check (the authority)
```

`validate.py` is the **authority**: the JSON Schema is faithful to it wherever
JSON Schema can express a rule. Three classes of rule are **documented, not
enforced** by the schema (see the schema's `description`):

1. **Arithmetic totals** — the `total_*` fields must equal the sum of the
   (normalized) item prices within 1 cent. The schema checks presence and type
   only.
2. **First-match dispatch** — a file is validated by its highest-priority branch
   (`stores` > `entries` > `inflation_only`), matching the validator.
3. **Absent-vs-null coordinates** — an absent `latitude`/`longitude` is treated as
   `null`; a null coordinate (price-check only) still requires a `note`.

`check_schema.py` is a regression harness that confirms the schema and `validate.py`
agree on every file.
