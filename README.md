# 🏠 Home Alone — The Cost of Kevin's Grocery List

A map of the United States showing what **Kevin McCallister's grocery list** from
*Home Alone* (1990) costs today — by location, over time.

The 10-item trip cost **$19.83** in 1990. This project tracks how that basket
prices out across the country and across time, and renders it as a **filterable
map** with summary statistics: **highest, lowest, and average** price per item and
per total list cost.

## The list

The basket is fixed by [`BASKET_SPEC.md`](BASKET_SPEC.md) and reconstructed
statically in [`src/data/catalog.js`](src/data/catalog.js) — there is no catalog
file on disk. Each item has a stable `id` used as the key in every location's
`prices` map:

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
index** (`include_in_index: false`): the substitute toy varies by store and is not
nationally comparable. It appears on the map and in item lists, but never in the
per-item statistics or the comparable totals.

## How it works

- **Data** is a set of YAML files in [`data/locations/`](data/locations/), each
  holding dated, itemized prices for one or more stores. There are three kinds
  (see [`data/README.md`](data/README.md)):
  - **price-check** — a like-for-like basket run at one or more stores on a date
    (the comparable index);
  - **historic** — other people's pricings of the basket, collected for the time
    axis (not like-for-like);
  - **inflation-only** — modelled inflation adjustments of the $19.83 film total,
    kept separate so they never mix with real store visits.
- **Time axis** — each location has one or more dated *snapshots*, so the site
  can show price history and "as-of" cross-sections.
- **Map** — locations are plotted by lat/lng; the UI filters by date, state,
  store, and item, and shows highest / lowest / average / median.
- **Validation** — every file is checked against a single JSON Schema in
  [`data/prices.schema.json`](data/prices.schema.json).

> **The full data specification is in [`data/README.md`](data/README.md).**
> That is the contract for anyone adding data.

## Architecture

The pipeline has a clean **mapping seam** between the raw data and the rest of the
app, so the YAML shape can change without touching domain or UI code:

```
data/locations/prices-*.yaml
    │
    ▼  loader.js        file I/O only — reads YAML, nothing else
    ▼  mapping.js       THE SEAM — raw YAML → normalized domain model
    │                   (classify file kind, defaults, per-item normalization,
    │                    date coercion all live here)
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
npm run test:coverage  # same tests, with c8 coverage (text + lcov)
npm run validate   # check every data file against prices.schema.json
```

Configuration is environment-driven (see [`src/config.js`](src/config.js)):
`DATA_DIR` (default `data`), `SCHEMA_DIR` (default `data`, where
`prices.schema.json` lives), `PUBLIC_DIR`, and `PORT` (default `3000`).

## Docker

```bash
docker build -t home-alone .
docker run -p 3000:3000 home-alone   # http://localhost:3000
```

The image is a two-stage `node:20-alpine` build: dependencies are installed in a
cached layer, then the source, frontend, and a one-time **seed** of the dataset
are copied in. It runs as a non-root user and ships a `fetch`-based health check.

The dataset is a **runtime store**, not part of the image. On first boot
[`entrypoint.sh`](entrypoint.sh) copies the baked seed (`/app/data-seed`) into the
writable store (`/app/data`) so the app has its baseline dataset; on later boots a
populated store is left untouched. That is what lets a new `data/locations/` file
appear without a `docker build` and survive a redeploy.

For local development, [`docker-compose.yml`](docker-compose.yml) bind-mounts
`./data` into `/app/data`, so your working tree **is** the store: add or edit a
file under `data/locations/` and it is picked up live — no rebuild — and
`POST /api/reload` re-reads it on demand.

```bash
docker compose up --build   # http://localhost:3000
```

## Deploy to Railway

1. Push the repo to GitHub.
2. In Railway, **New Project → Deploy from GitHub repo** and select it.
3. Add a **Volume** mounted at `/app/data` — this is the persistent store that
   holds data across redeploys.
4. Railway's Nixpacks builds the service ([`nixpacks.toml`](nixpacks.toml) bakes
   the seed to `/app/data-seed`) and runs the `web` process from
   [`Procfile`](Procfile) through `entrypoint.sh`, which seeds the empty volume on
   first boot, then execs the server.
5. The app reads the `PORT` Railway injects (default `3000`).

No `docker build` is needed for data changes: the dataset lives in the volume, and
`POST /api/reload` re-reads it on demand. A redeploy reuses the persisted volume
instead of reseeding it, so files added to the store survive.

## Repo layout

```
home-alone/
  data/
    locations/              # one YAML file per location (prices-*.yaml)
    prices.schema.json      # JSON Schema for every location file
    validate.py             # Python cross-check of the schema
    check_schema.py         # regression harness (schema vs validate.py)
    README.md               # the data specification
  src/
    config.js               # paths + env (the only place that knows where data lives)
    server.js               # Express app: API router + static frontend
    api.js                  # HTTP surface (thin: delegates to the domain layer)
    data/
      catalog.js            # the static 10-item basket (reconstructed from BASKET_SPEC.md)
      loader.js             # file I/O only (reads YAML, nothing else)
      mapping.js            # THE SEAM: raw YAML -> normalized domain model
      validate.js           # JSON Schema validation at load time
      dataset.js            # cached dataset + reload
    domain/
      model.js              # pure functions over the normalized model
  public/                   # static frontend (Leaflet map, filters, chart)
  test/                     # node:test suites (mapping + domain)
  BASKET_SPEC.md            # the canonical basket definition
  METHODOLOGY.md           # how totals are normalized and compared
  Dockerfile                # container image (bakes a one-time dataset seed)
  entrypoint.sh             # seed an empty store on first boot, then run the app
  docker-compose.yml        # local dev: bind-mount ./data into the runtime store
  nixpacks.toml             # Railway build: bake the seed to /app/data-seed
  Procfile                  # Railway / Nixpacks process definition
  README.md
```

## Status

- [x] **Data model** — `prices.schema.json` (draft 2020-12) + static catalog.
- [x] **Data gathering** — 225 location files (200 price-check, 24 historic, 1 inflation).
- [x] **App** — filterable map + summary UI (Express API + Leaflet frontend).
- [x] **Local dev** — Docker container.
- [x] **Deploy** — Railway (config in `Procfile`; `railway.json` optional).

## Contributing data

See [`data/README.md`](data/README.md). In short: add a `prices-*.yaml` file to
`data/locations/` in one of the three kinds, validate it against
`data/prices.schema.json`, and open a pull request.
