# Kevin's List — Data Methodology

How the Home Alone grocery basket is priced, compared, and recorded. This is the
document that makes the numbers defensible: every rule below is applied the same
way at every store, and every exception is written into the price file it affects.

## 1. What the index measures

The basket is the 10 items Kevin McCallister buys in *Home Alone* (1990). The
comparable figure is the **9-item total** — the 10 items minus the toy soldiers.
The toy is kept in each price file for authenticity but is **excluded from national
comparisons** (`include_in_index: false`): the substitute toy varies by store and
is not nationally comparable. The in-film total was $19.83 after a $1 coupon.

## 2. Basket and reference sizes

Each item has a reference size. When a store stocks a different size, the price
is normalized to the reference size (see §5). The reference size is the size the
basket is defined in, and the size most commonly stocked.

| Item | Reference size | Unit |
| --- | --- | --- |
| Milk, 1 gal whole | 1 gallon (128 fl oz) | fl oz |
| Tropicana orange juice | 52 fl oz | fl oz |
| White bread, name brand | 20 oz loaf | oz |
| Kraft Macaroni & Cheese | 7.25 oz box | oz |
| Stouffer's turkey dinner | 9.625 oz single-serve meal | oz |
| Tide liquid | 100 fl oz | fl oz |
| Quilted Northern toilet paper | 12 Mega Rolls, 255 sheets/roll (3,060 sheets) | sheets |
| Snuggle dryer sheets | 120 sheets | sheets |
| Plastic wrap | 200 sq ft | sq ft |
| Toy soldiers | (excluded from the index) | — |

## 3. Price collection

- Prices come from **each store's own website, with that store selected** as the
  pickup / in-store location. Nothing is bought.
- The price recorded is the **sale / "Your Price" shown on the site that day,
  before tax**.
- A price counts only if the item is **available for pickup / in-store at that
  store**. Shipping-only listings and marketplace sellers are not store prices:
  the item is recorded as unpriced with a note. (This is why Saran Wrap at
  $8.41 — an online-only Walmart listing — is never used as a store price.)
- **Digital coupons are not applied.** Only the price any shopper sees.
- Every store carries `source` (where the prices were read from) and
  `source_url` linking back to it. Where available, each item also carries a
  `url` to its product or search page. No asserted prices without a source.
  Known gap: the first North Shore check (Dec 5, 2026) predates per-item URLs,
  so its items carry only the store-level `source_url`. Newer checks record
  per-item URLs.
- Pricing channel: prices are the store's own shelf / "Your Price" for
  pickup at that store. If a store's own site routes pickup pricing through
  a third-party storefront (e.g. Publix's Instacart-powered pickup
  storefront, Dec 5, 2026), use that storefront's prices and say so in the
  store's `source` and note, including any statement by the store that those
  prices run higher than in-store shelf prices. Such a total is flagged as
  not directly comparable to shelf-price totals.

## 4. Brand rules and fallbacks

Leaving an item unpriced breaks the comparison — a store with a missing item has
no 9-item total, so it can't be compared at all. So when the specified brand
isn't stocked at a store, fall back to **another national brand** for that item,
and record the fallback in the item's `note`. **Never a store brand or generic.**

- **White bread:** name-brand white loaf — Wonder Bread where stocked, else a
  national brand such as Sara Lee Classic White or Butternut. Never store brand.
- **Plastic wrap:** Saran Wrap (SC Johnson) preferred. **Glad Wrap is an
  acceptable national-brand fallback** where Saran isn't stocked (decided
  2026-12-05, after Saran proved unstockable at the North Shore, Houston, and
  Los Angeles stores). Never generic or store-brand wrap.
- The same principle applies to any other item: if the specified brand isn't
  there, take a national brand, not a store brand, and say so in the note.
- The validator enforces the bread and wrap brand rules as **errors**.

## 5. Size normalization (unit-price math)

Stores stock wildly different sizes of the same item (Tide at 29, 73, 80, 100,
and 125 fl oz; Snuggle at 40, 80, 105, and 120 sheets; Tropicana at 46 oz
instead of 52 oz). Raw totals from those sizes aren't comparable, so prices are
normalized to the reference sizes in §2:

1. Take the **closest available size** of the item at that store (closest to the
   reference size; the same brand/variant where possible).
2. Work out the **unit price**: shelf price ÷ shelf size.
3. Multiply out to the reference size: **normalized price = unit price ×
   reference size**.
4. Round to the nearest cent, halves up.

Both figures are kept in the file, so the raw data is never lost:

- `price` — the actual shelf price at that store, for the size actually stocked.
- `normalized_price` — the comparable figure, scaled to the reference size.
  Present only when the stocked size differs from the reference size; when it is
  absent, the normalized price equals `price`.
- `normalized_note` — the working, e.g. "46 fl oz at $3.88 → $0.0843/fl oz ×
  52 fl oz = $4.39".

Totals:

- `total_9_items` — the sum of the 9 raw shelf prices (what the basket would
  actually cost at that store, in the sizes stocked).
- `total_9_items_normalized` — the sum of the 9 normalized prices. **This is
  the comparable index total.**
- `total_10_items` / `total_10_items_normalized` — the same, including the toy
  substitute at its shelf price (the toy is never normalized). Not comparable
  across stores; recorded for completeness.
- A total is `null` when any item it needs is unpriced.

Limitations, stated plainly:

- Normalization adjusts **size only, not formulation or variant**. Tide Ultra Oxi
  Boost and Tide Original are different products; the normalized price still
  compares them by volume, and the product name in the file shows which variant
  was priced.
- Paper goods normalize **per sheet**, so the sheet count must be recorded. Where
  a sheet count wasn't recorded at the time (North Shore Quilted Northern at all
  three stores, H-E-B Quilted Northern, Ralphs Quilted Northern), the raw price
  stands un-normalized and the file says so in the store note.

## 6. Substitutions

- **Tropicana 52 oz:** not stocked at any store checked so far (Dec 5, 2026);
  46 oz is used everywhere and normalized to 52 oz.
- **Toy soldiers:** where Green Army Men aren't stocked, substitute an
  equivalently low-cost plastic toy appropriate for a kid's age, and note it.
- **Stouffer's:** the single-serve meal is the reference (9.625 oz); the 16 oz
  family size is normalized down to it.
- Every substitution and size difference is flagged in the item's `note`.

## 7. Historic pricings

Historic entries (1990–2026) are other people's pricings, collected in research.
They are kept one file per store (`prices-historic-<store>.yaml`), with totals as
reported — **not** re-derived or normalized, because the underlying item sizes
usually aren't recoverable. Where an original source is gone, the file links the
best secondary coverage and says so. Non-USD pricings are excluded from the
index. Modelled inflation-only rows live in `prices-historic-inflation-only.yaml`.

## 8. Validation

`validate.py` checks every price file against this methodology and the basket
spec (`BASKET_SPEC.md`):

- Structure, coordinates, store types, and the source + source_url rule.
- Totals arithmetic — for both the raw totals and the normalized totals.
- Brand rules (bread, wrap) as errors.
- Historic entries: date, source, source_url, and non-negative total.

Run the validator before uploading anything to the Drive store (Chris's rule);
it plays the role CI plays for GitHub pull requests.

## 9. Files and workflow

- All YAML price files live in `data/`; the validator, spec, and this file live
  at the repo root.
- Price-check files are one per check date and region
  (`prices-YYYY-MM-DD-<region>.yaml`); historic files are one per store.
- Every price-list push goes via pull request — wait for the CI check to pass,
  then merge; never push price files directly to main. (The one exception is the
  very first push, which goes straight to main because there is no main branch
  or CI yet.)
- While GitHub pushes are blocked, Google Drive is the store for price files.
  The same rules apply: validate first, then upload.
