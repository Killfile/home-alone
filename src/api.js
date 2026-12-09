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
  filterLocations,
  locationLabel,
} from "./domain/model.js";

export function createApiRouter() {
  const router = Router();

  // Parse an optional ?asOf=YYYY-MM-DD into epoch ms. Omit -> "now" (latest).
  function asOfFromQuery(q) {
    if (!q.asOf) return undefined;
    const t = Date.parse(q.asOf);
    if (Number.isNaN(t)) throw new HttpError(400, `invalid asOf date: ${q.asOf}`);
    return t;
  }

  // Build a domain query object from request query params.
  function domainQuery(q) {
    return {
      asOf: asOfFromQuery(q),
      state: q.state || undefined,
      currency: q.currency || undefined,
      store: q.store || undefined,
    };
  }

  // Liveness probe (no data load).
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
      const result = summary(ds, domainQuery(req.query));
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  // Per-item price statistics across locations.
  router.get("/items", async (req, res, next) => {
    try {
      const ds = await getDataset();
      res.json(perItemStats(ds, domainQuery(req.query)));
    } catch (err) {
      next(err);
    }
  });

  // Time series of totals (overall, or one location via ?locationId=).
  router.get("/timeseries", async (req, res, next) => {
    try {
      const ds = await getDataset();
      const q = domainQuery(req.query);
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
      const order = req.query.order === "asc" ? "asc" : "desc";
      // The full sorted priced array (rows carry their location, with lat/lng,
      // so the partition can run before serialization).
      const full = rankLocations(ds, domainQuery(req.query), order);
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
      });
      // `rows` is the full ranked list (the table renders it unchanged);
      // `noCoords` is the additive subset the map can't plot — stores that have
      // a total but no coordinates, surfaced as a "No coordinates" list instead
      // of being silently dropped.
      const { noCoords } = partitionByCoords(full);
      res.json({
        rows: full.map(serialize),
        noCoords: noCoords.map(serialize),
      });
    } catch (err) {
      next(err);
    }
  });

  // The list of distinct dates available (for the time slider).
  router.get("/dates", async (req, res, next) => {
    try {
      const ds = await getDataset();
      const set = new Set();
      for (const l of ds.locations) for (const s of l.snapshots) set.add(s.date);
      const dates = [...set].sort();
      res.json({ dates, latest: dates[dates.length - 1] ?? null });
    } catch (err) {
      next(err);
    }
  });

  // Force a reload from disk (useful after new data lands).
  router.post("/reload", async (req, res, next) => {
    try {
      reloadDataset();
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
