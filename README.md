# 🏠 Home Alone — The Cost of Kevin's Grocery List

A map of the United States showing what **Kevin McCallister's grocery list** from
*Home Alone* (1990) costs today — by location, over time.

The 10-item trip cost **$19.83** in 1990. This project tracks how that basket
prices out across the country and across time, and renders it as a **filterable
map** with summary statistics: **highest, lowest, and average** price per item and
per total list cost.

## The list

The canonical basket lives in [`data/catalog.yaml`](data/catalog.yaml):

| # | Item | Unit |
|---|------|------|
| 1 | Whole milk | half-gallon |
| 2 | Orange juice (Tropicana) | carton |
| 3 | White bread (Wonder, 20 oz) | loaf |
| 4 | Microwavable mac & cheese (Kraft, 12 oz) | box |
| 5 | Microwavable TV dinner (Stouffer's) | box |
| 6 | Laundry detergent (Tide) | bottle |
| 7 | Toilet paper (Quilted Northern, 4 rolls) | pack |
| 8 | Dryer sheets (Snuggle, 20 ct) | pack |
| 9 | Plastic wrap (Wrappit!, 100 sq ft) | roll |
| 10 | Plastic army men | bag |

## How it works

- **Data** is a set of YAML files in [`data/`](data/): a locked
  [`catalog.yaml`](data/catalog.yaml) plus one file per location in
  [`data/locations/`](data/locations/), each holding dated, itemized prices.
- **Time axis** — each location has one or more dated *snapshots*, so the site
  can show price history and "as-of" cross-sections.
- **Map** — locations are plotted by lat/lng; the UI filters by date, state,
  store, and item, and shows highest / lowest / average / median.
- **Validation** — every file is checked against a JSON Schema in
  [`schema/`](schema/).

> **The full data specification is in [`data/README.md`](data/README.md).**
> That is the contract for anyone adding data.

## Repo layout

```
home-alone/
  data/
    catalog.yaml            # canonical item list (the basket) — LOCKED
    locations/              # one YAML file per location (dated snapshots)
    README.md               # the data specification
  schema/
    catalog.schema.json     # JSON Schema for catalog.yaml
    location.schema.json    # JSON Schema for locations/*.yaml
  README.md
```

## Status

- [x] **Data model** — YAML structure, catalog, and JSON Schemas defined.
- [ ] **Data gathering** — location files (in progress by other agents).
- [ ] **App** — filterable map + summary UI.
- [ ] **Local dev** — Docker container.
- [ ] **Deploy** — Railway.

## Contributing data

See [`data/README.md`](data/README.md). In short: copy a
`locations/*.example.yaml` template, fill in a location and a dated snapshot of all
10 items, validate against `schema/`, and open a pull request.
