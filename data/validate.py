#!/usr/bin/env python3
"""Kevin's List YAML validator.

Checks a price file against the basket spec in BASKET_SPEC.md.

Usage:
    python3 validate.py [file.yaml ...]
    With no arguments, checks every prices-*.yaml in the data/ subdirectory
    (price files live in data/, never in the repo root).

Exit code 0 when every file passes (warnings allowed), 1 if any file has errors.

Two file formats are recognised:
  * price-check files — top-level `stores` list (e.g. prices-2026-12-05-*.yaml)
  * historic files    — top-level `entries` list, one file per store
    (e.g. prices-historic-<store>.yaml); a file with only modelled
    inflation rows (`inflation_only`, no `entries`) is also allowed
    (prices-historic-inflation-only.yaml)

Rules enforced as errors (structure, arithmetic, required metadata, brand rules):
  * valid YAML; top-level mapping; currency USD; basket home-alone-1990
  * price-check: dated (YYYY-MM-DD), region set, items list is exactly the
    10 canonical item IDs, excluded_from_index names toy-soldiers with a reason
  * every store has a name, address, store_type (national_chain /
    regional_chain / local / online), and latitude/longitude in range
    (null coordinates require a note explaining why the store was not priced)
  * every store carries a source (where the prices were read from) and a
    source_url linking back to it — no asserted prices without a source
  * historic: every entry has a date, who, source and a non-negative total,
    plus a source_url linking back to the original pricing
  * price keys are only the 10 canonical IDs; a priced item has a product
    name and a non-negative price; toy-soldiers must carry include_in_index: false
  * total_9_items equals the sum of the 9 non-toy prices (within 1 cent)
    whenever all 9 are present; total_10_items likewise when the toy is priced
  * normalized totals: total_9_items_normalized equals the sum of the 9
    normalized prices (normalized_price where present, otherwise price);
    total_10_items_normalized likewise, with the toy at its shelf price.
    A normalized_price, when present, must be a non-negative number
    (see METHODOLOGY.md §5 for how it is computed)
  * historic: every entry has a date, who, source and a non-negative total;
    item keys are only the 10 canonical IDs; toy entries carry
    include_in_index: false
  * brand rules (errors since 2026-12-05, when the North Shore file was
    regenerated under the new rules): white bread must be a national name
    brand (Wonder Bread, Sara Lee, Butternut), never a store brand; plastic
    wrap must be Saran Wrap, with Glad Wrap as the accepted national-brand
    fallback — never generic or store-brand wrap
"""

import re
import sys
from pathlib import Path

try:
    import yaml
except ImportError:  # pragma: no cover
    sys.stderr.write("PyYAML is required (pip install pyyaml)\n")
    sys.exit(2)

ITEM_IDS = [
    "milk-1gal-whole",
    "tropicana-oj-52oz",
    "wonder-bread-white-loaf",
    "kraft-mac-cheese-7.25oz",
    "stouffers-turkey-dinner",
    "tide-liquid",
    "quilted-northern-toilet-paper",
    "snuggle-dryer-sheets",
    "plastic-wrap-roll",
    "toy-soldiers",
]
NON_TOY_IDS = [i for i in ITEM_IDS if i != "toy-soldiers"]
STORE_TYPES = {"national_chain", "regional_chain", "local", "online"}

# Brand heuristics for the warning-level spec rules.
STORE_BRAND_MARKERS = [
    "great value", "signature select", "kroger", "roundy's", "roundys",
    "essential everyday", "store brand", "generic",
]
NAME_BRAND_BREAD = ["wonder", "sara lee", "butternut"]

DATE_RE = re.compile(r"^\d{4}(-\d{2}(-\d{2})?)?$")


class Report:
    def __init__(self, path):
        self.path = path
        self.errors = []
        self.warnings = []

    def error(self, where, msg):
        self.errors.append(f"{where}: {msg}")

    def warn(self, where, msg):
        self.warnings.append(f"{where}: {msg}")

    @property
    def ok(self):
        return not self.errors


def _is_number(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool)


def _check_coords(rep, where, entry, require_note=True):
    lat, lon = entry.get("latitude"), entry.get("longitude")
    for name, val, lo, hi in (("latitude", lat, -90, 90), ("longitude", lon, -180, 180)):
        if val is None:
            continue
        if not _is_number(val) or not (lo <= val <= hi):
            rep.error(where, f"{name} {val!r} is not a valid coordinate")
    if (lat is None) != (lon is None):
        rep.error(where, "latitude and longitude must both be set or both be null")
    if require_note and lat is None and not entry.get("note"):
        rep.error(where, "coordinates are null but no note explains why the store was not priced")


def _check_price_map(rep, where, prices, check_brands=True):
    if prices is None:
        return
    if not isinstance(prices, dict):
        rep.error(where, "prices must be a mapping of item id -> price entry")
        return
    for item_id, entry in prices.items():
        loc = f"{where} / {item_id}"
        if item_id not in ITEM_IDS:
            rep.error(loc, f"unknown item id {item_id!r}")
            continue
        if entry is None:
            rep.error(loc, "price entry is empty")
            continue
        if not isinstance(entry, dict):
            rep.error(loc, "price entry must be a mapping")
            continue
        price, product = entry.get("price"), entry.get("product")
        if price is not None and (not _is_number(price) or price < 0):
            rep.error(loc, f"price {price!r} is not a non-negative number")
        norm = entry.get("normalized_price")
        if norm is not None and (not _is_number(norm) or norm < 0):
            rep.error(loc, f"normalized_price {norm!r} is not a non-negative number")
        if price is not None and not (isinstance(product, str) and product.strip()):
            rep.error(loc, "priced item is missing a product name")
        if item_id == "toy-soldiers" and entry.get("include_in_index") is not False:
            rep.error(loc, "toy-soldiers must carry include_in_index: false")
        # Brand rules are errors (our own price checks only — historic
        # entries record other people's substitutions, so they are exempt).
        if not check_brands:
            continue
        if item_id == "wonder-bread-white-loaf" and isinstance(product, str):
            p = product.lower()
            if any(m in p for m in STORE_BRAND_MARKERS):
                rep.error(loc, f"bread is a store brand ({product!r}); spec requires a name-brand white loaf")
            elif not any(m in p for m in NAME_BRAND_BREAD):
                rep.error(loc, f"bread brand not recognised as a national name brand ({product!r})")
        if item_id == "plastic-wrap-roll" and isinstance(product, str):
            p = product.lower()
            if "saran" not in p and "glad" not in p:
                rep.error(loc, f"plastic wrap is neither Saran Wrap nor Glad Wrap ({product!r}); spec requires Saran Wrap, with Glad Wrap as the national-brand fallback")


def _check_totals(rep, where, store):
    prices = store.get("prices") or {}
    for label, ids, key in (
        ("9-item", NON_TOY_IDS, "total_9_items"),
        ("10-item", ITEM_IDS, "total_10_items"),
    ):
        total = store.get(key)
        present = [prices.get(i, {}).get("price") for i in ids]
        if total is None or any(p is None for p in present):
            continue
        expected = round(sum(present), 2)
        if abs(round(total, 2) - expected) > 0.01:
            rep.error(where, f"{key} is {total} but the {label} prices sum to {expected}")
    # Normalized totals use normalized_price where present, else the shelf price
    # (METHODOLOGY.md §5). The toy is never normalized.
    for label, ids, key in (
        ("9-item normalized", NON_TOY_IDS, "total_9_items_normalized"),
        ("10-item normalized", ITEM_IDS, "total_10_items_normalized"),
    ):
        total = store.get(key)
        present = [
            prices.get(i, {}).get("normalized_price", prices.get(i, {}).get("price"))
            for i in ids
        ]
        if total is None or any(p is None for p in present):
            continue
        expected = round(sum(present), 2)
        if abs(round(total, 2) - expected) > 0.01:
            rep.error(where, f"{key} is {total} but the {label} prices sum to {expected}")


def validate_price_check(rep, data):
    if not DATE_RE.match(str(data.get("date", ""))):
        rep.error("top level", f"date {data.get('date')!r} is not YYYY-MM-DD")
    if not (isinstance(data.get("region"), str) and data["region"].strip()):
        rep.error("top level", "region is missing or empty")
    items = data.get("items")
    if not isinstance(items, list) or sorted(items) != sorted(ITEM_IDS):
        rep.error("top level", f"items list must be exactly the 10 canonical item ids, got {items!r}")
    excluded = data.get("excluded_from_index") or []
    toy_excluded = any(
        isinstance(e, dict) and e.get("id") == "toy-soldiers" and e.get("reason")
        for e in excluded
    )
    if not toy_excluded:
        rep.error("top level", "excluded_from_index must name toy-soldiers with a reason")
    stores = data.get("stores")
    if not isinstance(stores, list) or not stores:
        rep.error("top level", "stores must be a non-empty list")
        return
    for store in stores:
        if not isinstance(store, dict):
            rep.error("stores", "store entry must be a mapping")
            continue
        name = store.get("name") or "<unnamed>"
        where = f"store {name}"
        if not (isinstance(store.get("address"), str) and store["address"].strip()):
            rep.error(where, "address is missing or empty")
        if store.get("store_type") not in STORE_TYPES:
            rep.error(where, f"store_type {store.get('store_type')!r} must be one of {sorted(STORE_TYPES)}")
        if not (isinstance(store.get("source"), str) and store["source"].strip()):
            rep.error(where, "source is missing or empty — name where the prices were read from")
        if not (isinstance(store.get("source_url"), str) and store["source_url"].strip()):
            rep.error(where, "source_url is missing or empty — link back to where the prices were found")
        _check_coords(rep, where, store)
        _check_price_map(rep, where, store.get("prices"))
        _check_totals(rep, where, store)


def _check_inflation(rep, inflation):
    if inflation is None:
        return
    if not isinstance(inflation, list) or not inflation:
        rep.error("inflation_only", "inflation_only must be a non-empty list")
        return
    for row in inflation:
        if not isinstance(row, dict) or not _is_number(row.get("value")):
            rep.error("inflation_only", f"bad row {row!r}")
        elif not (isinstance(row.get("source"), str) and row["source"].strip()):
            rep.error("inflation_only", f"row {row!r} is missing a source")


def validate_historic(rep, data):
    if not data.get("date_compiled"):
        rep.error("top level", "date_compiled is missing")
    entries = data.get("entries")
    inflation = data.get("inflation_only")
    if entries is None and inflation is not None:
        # Inflation-only file (prices-historic-inflation-only.yaml): modelled
        # rows with no store entries. Entries are not required here.
        _check_inflation(rep, inflation)
        return
    if not isinstance(entries, list) or not entries:
        rep.error("top level", "entries must be a non-empty list")
        return
    for entry in entries:
        if not isinstance(entry, dict):
            rep.error("entries", "entry must be a mapping")
            continue
        where = f"entry {entry.get('date', '?')} ({entry.get('who', '?')})"
        if not DATE_RE.match(str(entry.get("date", ""))):
            rep.error(where, f"date {entry.get('date')!r} is not a date (YYYY, YYYY-MM or YYYY-MM-DD)")
        for field in ("who", "source"):
            if not (isinstance(entry.get(field), str) and entry[field].strip()):
                rep.error(where, f"{field} is missing or empty")
        # Every entry links back to where the pricing was found — no exceptions.
        if not (isinstance(entry.get("source_url"), str) and entry["source_url"].strip()):
            rep.error(where, "source_url is missing or empty — link back to the original pricing")
        total = entry.get("total")
        if not _is_number(total) or total < 0:
            rep.error(where, f"total {total!r} is not a non-negative number")
        # Historic entries often have no locatable store (online, modelled,
        # or unstated), so null coordinates need no explanatory note here.
        _check_coords(rep, where, entry, require_note=False)
        _check_price_map(rep, where, entry.get("items"), check_brands=False)
    _check_inflation(rep, data.get("inflation_only"))


def validate_file(path):
    rep = Report(path)
    try:
        data = yaml.safe_load(Path(path).read_text())
    except Exception as exc:  # noqa: BLE001 - report any parse failure
        rep.error("parse", str(exc))
        return rep
    if not isinstance(data, dict):
        rep.error("top level", "file must be a YAML mapping")
        return rep
    if data.get("currency") != "USD":
        rep.error("top level", f"currency must be USD, got {data.get('currency')!r}")
    if data.get("basket") != "home-alone-1990":
        rep.error("top level", f"basket must be home-alone-1990, got {data.get('basket')!r}")
    if "stores" in data:
        validate_price_check(rep, data)
    elif "entries" in data:
        validate_historic(rep, data)
    elif "inflation_only" in data:
        validate_historic(rep, data)
    else:
        rep.error("top level", "file has neither 'stores' (price check), 'entries' (historic) nor 'inflation_only'")
    return rep


def main(argv):
    paths = argv[1:] or sorted(str(p) for p in Path(__file__).parent.glob("data/prices-*.yaml"))
    if not paths:
        print("No YAML files found.")
        return 1
    failed = False
    for path in paths:
        rep = validate_file(path)
        status = "PASS" if rep.ok else "FAIL"
        print(f"{status}: {path}")
        for msg in rep.errors:
            print(f"  ERROR: {msg}")
        for msg in rep.warnings:
            print(f"  warning: {msg}")
        if not rep.ok:
            failed = True
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
