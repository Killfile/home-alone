// The 10-item "Kevin's List" basket, reconstructed statically from BASKET_SPEC.md
// and METHODOLOGY.md §2. The new data standard (data/prices.schema.json) carries no
// catalog file — the basket is fixed by the spec — so it lives here in code.
//
// Item ids match the canonical ids used as keys in the per-store `prices` maps in
// data/locations/prices-*.yaml (see data/prices.schema.json `itemIds`).
//
// `includeInIndex` mirrors the schema rule that `toy-soldiers` must carry
// `include_in_index: false`: it is kept for display/authenticity but excluded from
// per-item statistics and the index (it is not a real grocery item).

const VERSION = 1;

const ITEMS = [
  { id: "milk-1gal-whole", name: "Milk, 1 gal whole", unit: "fl oz", quantity: 1, includeInIndex: true },
  { id: "tropicana-oj-52oz", name: "Tropicana orange juice", unit: "fl oz", quantity: 1, includeInIndex: true },
  { id: "wonder-bread-white-loaf", name: "White bread, name brand", unit: "oz", quantity: 1, includeInIndex: true },
  { id: "kraft-mac-cheese-7.25oz", name: "Kraft Macaroni & Cheese", unit: "oz", quantity: 1, includeInIndex: true },
  { id: "stouffers-turkey-dinner", name: "Stouffer's turkey dinner", unit: "oz", quantity: 1, includeInIndex: true },
  { id: "tide-liquid", name: "Tide liquid laundry detergent", unit: "fl oz", quantity: 1, includeInIndex: true },
  { id: "quilted-northern-toilet-paper", name: "Quilted Northern toilet paper", unit: "sheets", quantity: 1, includeInIndex: true },
  { id: "snuggle-dryer-sheets", name: "Snuggle dryer sheets", unit: "sheets", quantity: 1, includeInIndex: true },
  { id: "plastic-wrap-roll", name: "Plastic wrap", unit: "sq ft", quantity: 1, includeInIndex: true },
  { id: "toy-soldiers", name: "Toy soldiers", unit: "—", quantity: 1, includeInIndex: false }
];

// Build a fresh catalog object each call so consumers can't mutate the shared list.
function getCatalog() {
  const items = ITEMS.map((i) => ({ ...i }));
  const byId = new Map(items.map((i) => [i.id, i]));
  return { version: VERSION, items, byId, itemCount: items.length };
}

export { getCatalog, ITEMS, VERSION };
