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

## Architecture

The pipeline has a clean **mapping seam** between the raw data and the rest of the
app, so the YAML shape can change without touching domain or UI code:

```
data/*.yaml
   │
   ▼  loader.js        file I/O only — reads YAML, nothing else
   ▼  mapping.js       THE SEAM — raw YAML → normalized domain model
   │                   (defaults, total = Σ price·quantity, unknown-item
   │                    rejection, date coercion all live here)
   ▼  domain/model.js  pure functions over the normalized model
   │                   (filter, summary, rank, per-item stats, time series)
   ▼  api.js / public/ consume the normalized model only
```

If the YAML shape ever changes, only `loader.js` and `mapping.js` need to change;
`domain/model.js` and the frontend never see raw YAML.

## Running locally

```bash
npm install
npm start          # http://localhost:3000
npm run dev        # same, with --watch
npm test           # node:test suites (mapping + domain)
npm run validate   # check every data file against its JSON Schema
```

Configuration is environment-driven (see [`src/config.js`](src/config.js)):
`DATA_DIR`, `SCHEMA_DIR`, `PUBLIC_DIR`, `PORT` (default `3000`),
`INCLUDE_EXAMPLES` (default `true` — loads the `*.example.yaml` templates so the
map isn't empty), and `VALIDATE` (default `true`).

## Docker

```bash
docker build -t home-alone .
docker run -p 3000:3000 home-alone   # http://localhost:3000
```

The image is a two-stage `node:20-alpine` build: dependencies are installed in a
cached layer, then the source, frontend, and dataset are copied in. It runs as a
non-root user and ships a `fetch`-based health check.

## Deploy to Railway

1. Push the repo to GitHub.
2. In Railway, **New Project → Deploy from GitHub repo** and select it.
3. Railway's Nixpacks auto-detects this Node service and runs the `web` process
   from [`Procfile`](Procfile) (`node src/server.js`), assigning a public URL.
4. The app reads the `PORT` Railway injects (default `3000`).

No build step is needed — the dataset ships in the repo, so the deploy is a
straightforward runtime. To stop showing the example templates in production, set
the `INCLUDE_EXAMPLES` environment variable to `false`.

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
  src/
    config.js               # paths + env (the only place that knows where data lives)
    server.js               # Express app: API router + static frontend
    api.js                  # HTTP surface (thin: delegates to the domain layer)
    data/
      loader.js             # file I/O only (reads YAML, nothing else)
      mapping.js            # THE SEAM: raw YAML -> normalized domain model
      validate.js           # JSON Schema validation at load time
      dataset.js            # cached dataset + reload
    domain/
      model.js              # pure functions over the normalized model
  public/                   # static frontend (Leaflet map, filters, chart)
  test/                     # node:test suites (mapping + domain)
  Dockerfile                # container image
  Procfile                  # Railway / Nixpacks process definition
  README.md
```

## Status

- [x] **Data model** — YAML structure, catalog, and JSON Schemas defined.
- [ ] **Data gathering** — location files (in progress by other agents).
- [x] **App** — filterable map + summary UI (Express API + Leaflet frontend).
- [x] **Local dev** — Docker container.
- [x] **Deploy** — Railway (config in `Procfile`; `railway.json` optional).

## Contributing data

See [`data/README.md`](data/README.md). In short: copy a
`locations/*.example.yaml` template, fill in a location and a dated snapshot of all
10 items, validate against `schema/`, and open a pull request.
