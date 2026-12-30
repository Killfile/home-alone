// ============================================================================
// api.js — HTTP surface.
//
// The API is a thin adapter: it reads query params, calls the pure domain
// functions in domain/model.js, and serializes the result to JSON. It holds no
// business logic and never touches raw YAML.
// ============================================================================

import { Router } from "express";
import { getDataset, reloadDataset } from "./data/dataset.js";
import {
  summary,
  perItemStats,
  timeSeries,
  rankLocations,
  partitionByCoords,
  baseline,
  colorFor,
  filterLocations,
  locationLabel,
} from "./domain/model.js";

export function createApiRouter() {
  const router = Router();

  // One day in epoch ms — the unit of the default 30-day lookback.
  const DAY_MS = 24 * 60 * 60 * 1000;

  // Parse an optional ?date=YYYY-MM-DD param into epoch ms. An empty/absent
  // value yields null (an open-ended bound); an unparseable value is a 400.
  function parseDateParam(v, label) {
    if (v == null || v === "") return null;
    const t = Date.parse(v);
    if (Number.isNaN(t)) throw new HttpError(400, `invalid ${label} date: ${v}`);
    return t;
  }

  // Build a [from, to] span (epoch ms, inclusive both ends) from ?from / ?to.
  // A missing bound is anchored to the dataset's latest date, so the default is
  // a 30-day lookback relative to the newest snapshot, not wall-clock "now":
  //   - both absent  -> [latest - 30d, latest]
  //   - only ?to     -> [to - 30d, to]
  //   - only ?from   -> [from, latest]
  // A null latestDate (empty dataset) leaves both bounds open-ended.
  function rangeFromQuery(q, latestDate) {
    const to = parseDateParam(q.to, "to");
    const from = parseDateParam(q.from, "from");
    const toBound = to != null ? to : latestDate;
    const fromBound = from != null ? from : (toBound != null ? toBound - 30 * DAY_MS : null);
    return { from: fromBound, to: toBound };
  }

  // Normalize a multi-valued query param to a string array (or undefined).
  // Accepts repeated params (?state=NC&state=VA, delivered by Express as an
  // array) or a single value. With `splitCommas`, a comma-separated string
  // (?state=NC,VA) is also accepted — safe for state codes only: real store
  // names contain commas ("Jewel, near Winnetka, IL"), so `store` is never
  // comma-split (the UI sends repeated params for it).
  function listParam(v, { splitCommas = false } = {}) {
    if (v == null) return undefined;
    const list = (Array.isArray(v) ? v : [v])
      .flatMap((x) => (splitCommas ? String(x).split(",") : [String(x)]))
      .map((x) => x.trim())
      .filter(Boolean);
    return list.length ? list : undefined;
  }

  // Build a domain query object from request query params. The time axis is a
  // [from, to] span; both bounds default to a 30-day lookback from the
  // dataset's latest date when the caller omits them.
  function domainQuery(q, latestDate) {
    const { from, to } = rangeFromQuery(q, latestDate);
    return {
      from,
      to,
      state: listParam(q.state, { splitCommas: true }),
      currency: q.currency || undefined,
      store: listParam(q.store),
    };
  }

// Cache for default summary / rank / catalog views to protect against traffic spikes.
  // TTL: 60 seconds. Only caches requests without complex filter/date params (default view).
  let defaultViewCache = {
    summary: null,
    rank: null,
    timestamp: 0,
  };
  const CACHE_TTL_MS = 60000;

  function isDefaultQuery(q) {
    return !q.from && !q.to && !q.state && !q.currency && !q.store && !q.order && !q.locationId;
  }
  router.get("/health", (req, res) => {
    res.json({ status: "ok", time: new Date().toISOString() });
  });

  // The canonical catalog (basket of items).
  router.get("/catalog", async (req, res, next) => {
    try {
      const ds = await getDataset();
      res.json({
        version: ds.catalog.version,
        items: ds.catalog.items,
        itemCount: ds.catalog.itemCount,
      });
    } catch (err) {
      next(err);
    }
  });

  // The full normalized dataset (locations + snapshots).
  router.get("/locations", async (req, res, next) => {
    try {
      const ds = await getDataset();
      res.json({
        locations: ds.locations,
        meta: ds.meta,
      });
    } catch (err) {
      next(err);
    }
  });

  // Dataset metadata (counts, source files, warnings).
  router.get("/meta", async (req, res, next) => {
    try {
      const ds = await getDataset();
      res.json(ds.meta);
    } catch (err) {
      next(err);
    }
  });

  // Summary statistics (highest/lowest/average/median/…), as of a date.
  router.get("/summary", async (req, res, next) => {
    try {
      const ds = await getDataset();
      const now = Date.now();
      if (isDefaultQuery(req.query) && defaultViewCache.summary && (now - defaultViewCache.timestamp < CACHE_TTL_MS)) {
        return res.json(defaultViewCache.summary);
      }
      const result = summary(ds, domainQuery(req.query, ds.meta.latestDate));
      if (isDefaultQuery(req.query)) {
        defaultViewCache.summary = result;
        defaultViewCache.timestamp = now;
      }
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  // Per-item price statistics across locations.
  router.get("/items", async (req, res, next) => {
    try {
      const ds = await getDataset();
      res.json(perItemStats(ds, domainQuery(req.query, ds.meta.latestDate)));
    } catch (err) {
      next(err);
    }
  });

  // Time series of totals (overall, or one location via ?locationId=).
  router.get("/timeseries", async (req, res, next) => {
    try {
      const ds = await getDataset();
      const q = domainQuery(req.query, ds.meta.latestDate);
      if (req.query.locationId) q.locationId = String(req.query.locationId);
      res.json(timeSeries(ds, q));
    } catch (err) {
      next(err);
    }
  });

  // Modelled inflation series (inflation-only files). These are NOT store
  // pricings; they're a separate time series of modelled values.
  router.get("/inflation", async (req, res, next) => {
    try {
      const ds = await getDataset();
      res.json(ds.inflation);
    } catch (err) {
      next(err);
    }
  });

  // Ranked locations by total.
  router.get("/rank", async (req, res, next) => {
    try {
      const ds = await getDataset();
      const now = Date.now();
      if (isDefaultQuery(req.query) && defaultViewCache.rank && (now - defaultViewCache.timestamp < CACHE_TTL_MS)) {
        return res.json(defaultViewCache.rank);
      }

      const order = req.query.order === "asc" ? "asc" : "desc";
      // The baseline is national (state/store-agnostic) so a marker's color is
      // absolute and comparable across views; the ranked rows are still filtered
      // by the current view.
      const q = domainQuery(req.query, ds.meta.latestDate);
      const base = baseline(ds, q);
      // The full sorted priced array (rows carry their location, with lat/lng,
      // so the partition can run before serialization).
      const full = rankLocations(ds, q, order);
      const serialize = (r) => ({
        id: r.location.id,
        name: r.location.name,
        state: r.location.state,
        store: r.snapshot.store,
        date: r.snapshot.date,
        total: r.total,
        currency: r.snapshot.currency,
        // Server-computed "where" descriptor (e.g. "Adair County, OK",
        // "Winnetka, IL") so the client never rebuilds it from the store name.
        label: locationLabel(r.location),
        // Server-computed color on the diverging scale, so the client paints a
        // marker without rebuilding the baseline or the stop math.
        color: colorFor(r.total, base.stops),
      });
      // `rows` is the full ranked list (the table renders it unchanged);
      // `noCoords` is the additive subset the map can't plot — stores that have
      // a total but no coordinates, surfaced as a "No coordinates" list instead
      // of being silently dropped.
      const { noCoords } = partitionByCoords(full);
      const responsePayload = {
        rows: full.map(serialize),
        noCoords: noCoords.map(serialize),
        // The national baseline the colors are measured against: median / min /
        // max + stdev + currency, plus the active `stops` (value-space, RGB
        // colors) and `domain: [min, max]` the legend renders the gradient from.
        baseline: base,
      };

      if (isDefaultQuery(req.query)) {
        defaultViewCache.rank = responsePayload;
        defaultViewCache.timestamp = now;
      }
      res.json(responsePayload);
    } catch (err) {
      next(err);
    }
  });

  // The list of distinct dates available (for the time pickers). `earliest`
  // and `latest` bound the pickers; the API's default 30-day lookback is
  // anchored to `latest`.
  router.get("/dates", async (req, res, next) => {
    try {
      const ds = await getDataset();
      const set = new Set();
      for (const l of ds.locations) for (const s of l.snapshots) set.add(s.date);
      const dates = [...set].sort();
      res.json({
        dates,
        earliest: dates[0] ?? null,
        latest: dates[dates.length - 1] ?? null,
      });
    } catch (err) {
      next(err);
    }
  });

  // Force a reload from disk (useful after new data lands).
  router.post("/reload", async (req, res, next) => {
    try {
      reloadDataset();
      defaultViewCache.summary = null;
      defaultViewCache.rank = null;
      defaultViewCache.timestamp = 0;
      const ds = await getDataset();
      res.json({ reloaded: true, locationCount: ds.meta.locationCount });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

// A small error type so the API can return clean HTTP status codes.
export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
