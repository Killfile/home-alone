# Kevin's List — Basket Spec

Decisions from Chris, 2026-12-05. These define the basket for all future price checks, so totals stay comparable across stores and regions.

How these prices are collected, normalized, and compared is documented in `METHODOLOGY.md`.

## Basket rules

- **White bread: name-brand white loaf.** Use Wonder Bread where stocked; where it isn't, use a national name brand (e.g. Sara Lee Classic White). Never a store brand — national comparability is the point.
- **Plastic wrap: Saran Wrap** (SC Johnson) preferred. **Glad Wrap is an acceptable national-brand fallback** where Saran isn't stocked (decided 2026-12-05 after Saran proved unstockable at the North Shore, Houston, and LA stores). Never generic or store-brand wrap.

## Basket (10 items)

1. Milk, 1 gal whole
2. Tropicana orange juice (52 oz where available; 46 oz noted as substitute)
3. Name-brand white bread loaf (see above)
4. Kraft Macaroni & Cheese, 7.25 oz
5. Stouffer's turkey dinner
6. Tide liquid laundry detergent
7. Quilted Northern toilet paper (12 mega rolls)
8. Snuggle dryer sheets
9. Saran Wrap plastic wrap roll (see above)
10. Toy soldiers (or an equivalently low-cost plastic toy for a kid of an appropriate age where Green Army Men aren't stocked). **Flagged `include_in_index: false` in every price file — kept for authenticity, excluded from national comparisons**, since the substitute toy varies by store. The 9-item total is the comparable index total.

## Fallbacks

Leaving an item unpriced breaks the comparison — a store with a missing item has no 9-item total, so it can't be compared at all. When the specified brand isn't stocked at a store, fall back to another **national brand** for that item, and record the fallback in the item's note. Never a store brand or generic. Examples already in use: Sara Lee Classic White where Wonder Bread isn't stocked; Glad Wrap where Saran Wrap isn't stocked. The fallback keeps the basket complete and comparable; the note keeps it honest about what was actually priced.

Every store entry carries `store_type`, because the two kinds of store behave very differently for the index:

- **national_chain** — Walmart, Target, Kroger, Dollar General, etc. Same assortment and pricing systems everywhere, so data is easy to pull and comparable across metros. These are the repeatable backbone of the index.
- **regional_chain** — Jewel-Osco, Mariano's, Schnucks, etc. Present in one region only.
- **local** — independent or single-area shops, like Grand Food Center in Winnetka — the kind of store within walking distance of Kevin's house. Harder to pull data from (often no online pricing), but they are the most authentic layer and the most interesting comparison against the chains.
- **online** — a website-only pricing with no physical store (e.g. Kroger.com, Target.com).

The rollout plan: start with the North Shore as the template, then two shops in each of the 100 largest US metro areas. Aim for one national chain and one local or regional shop per metro where possible, so the map shows both layers.

## Sources

Every price in every file links back to where it was found — otherwise we're just asserting it.

- **Price-check files:** every store carries `source` (where the prices were read from, e.g. "Jewel-Osco website") and `source_url` (a link to that site). Prices are read from the store's own site with that store selected.
- **Historic files:** every entry carries `source` and `source_url` linking back to the original pricing (article, video, post). When the original is gone, link the best secondary coverage and say so in the entry's note. The 1990 film entry links to the film's IMDb page.
- **Modelled rows** (`inflation_only`) carry a `source` too.

The validator enforces all of this.

## Repository layout

All price files live in `data/` (`data/prices-*.yaml`) — nothing YAML in the repo root. The validator (`validate.py`) and this spec sit at the root. A GitHub Actions workflow (`.github/workflows/validate-yaml.yml`) runs the validator on every price file changed in a pull request; warnings don't fail the build, errors do.

**Historic pricings are one file per store** (`data/prices-historic-<store>.yaml`). Each store's file holds all of that store's dated pricings as entries, so a store's time series stays together (e.g. the Schnucks Rockford series, 2022–2025, is one file). Chain-level online pricings are one file per chain (e.g. `prices-historic-walmart-online.yaml`). Entries that are multi-chain composites, modelled averages, or have no single identifiable store get their own sensibly-named file rather than being forced into a store group (e.g. `prices-historic-knoxville-multi-store.yaml`, `prices-historic-clarke-us-average.yaml`). Modelled inflation-only rows live in their own file, `prices-historic-inflation-only.yaml`, so they never mix with real store visits. The dated price-check files stay as-is: one file per check date/region, with its stores inside.

## Notes

- Prices are the sale / "Your Price" shown on the store's own site that day, before tax, with that store selected. Nothing bought.
- A price counts only if the item is available for pickup / in-store at that store. Shipping-only or marketplace listings are not store prices — record the item as unpriced with a note (rule applied from the Houston check onward, 2026-12-05).
- Substitutions and size differences are flagged per item in each price file.
- In-film total (1990): $19.83 after a $1 coupon.

## Push workflow (Chris, 2026-12-05)

Every price-list push to the GitHub repo (Killfile/home-alone) goes via pull request: open a PR, wait for the CI suite (the validate-yaml workflow) to run green and validate the formatting, then merge. Never push price files directly to main. (The one exception is the very first repo setup push, since there's no main branch to open a PR against yet.)
