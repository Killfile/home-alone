// ============================================================================
// app.js — frontend controller.
//
// This is a DUMB VIEW. It fetches the API and renders what the server returns.
// All domain logic — filtering, totals, statistics, the time axis — lives
// server-side (domain/model.js, behind the mapping seam). The browser never
// computes a total or decides which locations pass a filter; it only plots and
// formats.
//
// Data flow:
//   load:  /api/meta, /api/dates, /api/catalog, /api/locations  (full dataset)
//   filter: /api/summary, /api/rank, /api/items, /api/timeseries (filtered)
//
// The map markers come from /api/rank (the server-filtered set); lat/lng and
// per-item prices are looked up from the full dataset fetched once on load.
// ============================================================================

const API = "/api";

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

const state = {
  catalog: null, // { items: [{id,name,unit,quantity,...}], itemCount }
  locations: [], // full normalized dataset (for map lookups + popups)
  locationById: new Map(),
  meta: null, // { locationCount, snapshotCount, loadedAt, warnings }
  dates: [], // sorted distinct snapshot dates
  earliest: null, // dataset's earliest full date (picker lower bound)
  latest: null, // dataset's latest full date (picker upper bound)
  // state/store are string[] (empty = "All"); currency stays a single value.
  filters: { from: null, to: null, state: [], currency: null, store: [] },
  popup: null, // { id, index } — pager state for the open popup
};

// Leaflet layer + marker registry (id -> marker) for click-to-fly.
let map = null;
let markerLayer = null;
const markers = new Map();

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

const $ = (id) => document.getElementById(id);

async function getJSON(path) {
  const res = await fetch(path);
  if (!res.ok) {
    let detail = "";
    try {
      const body = await res.json();
      detail = body.error ? `: ${body.error}` : "";
    } catch {
      /* ignore */
    }
    throw new Error(`GET ${path} failed (${res.status})${detail}`);
  }
  return res.json();
}

function money(n, currency = "USD") {
  if (n === null || n === undefined || Number.isNaN(n)) return "—";
  try {
    return new Intl.NumberFormat(undefined, {
      style: "currency",
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(n);
  } catch {
    // Some currency codes aren't known to Intl; fall back to a manual format.
    return `${currency} ${Number(n).toFixed(2)}`;
  }
}

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// Build the query string shared by every filtered endpoint. The multi-select
// state/store filters are string[] sent as repeated params
// (?state=NC&state=VA&store=Kroger&store=...), which the API normalizes to
// arrays (any-of). Repeated params also survive store names containing commas.
function buildQuery() {
  const q = new URLSearchParams();
  if (state.filters.from) q.set("from", state.filters.from);
  if (state.filters.to) q.set("to", state.filters.to);
  for (const v of state.filters.state || []) q.append("state", v);
  if (state.filters.currency) q.set("currency", state.filters.currency);
  for (const v of state.filters.store || []) q.append("store", v);
  const s = q.toString();
  return s ? `?${s}` : "";
}

// ---------------------------------------------------------------------------
// Cost -> color (diverging, colorblind-safe) is computed server-side: each row
// carries a ready-to-paint `color` (an "rgb(r, g, b)" string) on the data-
// adaptive 5-stop scale, and the baseline carries the active `stops` + `domain`
// the legend renders from. The client only paints — it never rebuilds the
// baseline or the stop math.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Init
// ---------------------------------------------------------------------------

async function init() {
  try {
    // Load the full dataset + filter options in parallel.
    const [meta, dates, catalog, locations] = await Promise.all([
      getJSON(`${API}/meta`),
      getJSON(`${API}/dates`),
      getJSON(`${API}/catalog`),
      getJSON(`${API}/locations`),
    ]);

    state.meta = meta;
    state.dates = dates.dates || [];
    state.earliest = dates.earliest;
    state.latest = dates.latest;
    state.catalog = catalog;
    state.locations = locations.locations || [];
    state.locationById = new Map(state.locations.map((l) => [l.id, l]));

    initMap();
    populateFilters();
    wireEvents();
    await refresh();
  } catch (err) {
    console.error(err);
    showError(err.message);
  }
}

function showError(message) {
  const cards = $("cards");
  if (cards) {
    cards.innerHTML =
      '<div class="card"><div class="label">Error</div>' +
      `<div class="value" style="font-size:14px;color:var(--bad)">${esc(message)}</div></div>`;
  }
}

// ---------------------------------------------------------------------------
// Filters
// ---------------------------------------------------------------------------

function populateFilters() {
  // Date range: two pickers defaulting to a 30-day lookback ending at the
  // dataset's latest date. Bounds the pickers to the dataset's date span so a
  // user can't select outside it.
  const fromInput = $("f-date-from");
  const toInput = $("f-date-to");
  if (isFullDate(state.earliest)) {
    fromInput.min = state.earliest;
    toInput.min = state.earliest;
  }
  if (isFullDate(state.latest)) {
    fromInput.max = state.latest;
    toInput.max = state.latest;
  }
  applyDefaultRange();

  // State + store are multi-select checkbox dropdowns; currency stays a
  // plain single-select. Options are the distinct values in the full dataset.
  const states = distinct(state.locations.map((l) => l.state).filter(Boolean));
  const currencies = distinct(
    state.locations.flatMap((l) => l.snapshots.map((s) => s.currency).filter(Boolean))
  );
  const stores = distinct(
    state.locations.flatMap((l) => l.snapshots.map((s) => s.store).filter(Boolean))
  );

  fillMultiList("state", states);
  fillSelect($("f-currency"), "All currencies", currencies, (v) => v);
  fillMultiList("store", stores);
  updateMultiControl("state");
  updateMultiControl("store");
}

// ---------------------------------------------------------------------------
// Multi-select dropdowns (State / Store)
//
// Closed, each control is styled to match the Currency <select> exactly.
// Open, it shows a checkbox panel (positioned fixed, clamped to the viewport
// by positionMultiPanel). The toggle label reads: "All states"/"All stores"
// when nothing is picked, the single value when one is, or "N States" /
// "N Stores" when several are — matching the requested form factor.
// ---------------------------------------------------------------------------

const MULTI_FILTERS = {
  state: { allLabel: "All states", manyLabel: (n) => `${n} States` },
  store: { allLabel: "All stores", manyLabel: (n) => `${n} Stores` },
};

function selectedValues(key) {
  const v = state.filters[key];
  return Array.isArray(v) ? v : [];
}

function fillMultiList(key, values) {
  const list = $(`f-${key}-list`);
  if (!list) return;
  list.innerHTML = "";
  for (const v of values) {
    const label = document.createElement("label");
    label.className = "multi-option";
    const input = document.createElement("input");
    input.type = "checkbox";
    input.value = v;
    input.dataset.value = v;
    const text = document.createElement("span");
    text.textContent = v;
    label.appendChild(input);
    label.appendChild(text);
    list.appendChild(label);
  }
}

// Reflect state.filters[key] into the checkboxes, toggle label, count, and
// Clear button. Called after every change to the selection.
function updateMultiControl(key) {
  const cfg = MULTI_FILTERS[key];
  const selected = selectedValues(key);

  const list = $(`f-${key}-list`);
  if (list) {
    for (const input of list.querySelectorAll('input[type="checkbox"]')) {
      input.checked = selected.includes(input.dataset.value ?? input.value);
    }
  }

  const label = $(`f-${key}-label`);
  if (label) {
    label.textContent =
      selected.length === 0
        ? cfg.allLabel
        : selected.length === 1
          ? selected[0]
          : cfg.manyLabel(selected.length);
  }

  const count = $(`f-${key}-count`);
  if (count) count.textContent = selected.length ? `${selected.length} selected` : "";

  const container = document.querySelector(`.multi-filter[data-key="${key}"]`);
  const clearBtn = container ? container.querySelector("[data-clear]") : null;
  if (clearBtn) clearBtn.disabled = selected.length === 0;
}

function isMultiOpen(key) {
  const panel = $(`f-${key}-panel`);
  return !!panel && !panel.hidden;
}

function setMultiOpen(key, open) {
  const panel = $(`f-${key}-panel`);
  const toggle = $(`f-${key}-toggle`);
  const container = document.querySelector(`.multi-filter[data-key="${key}"]`);
  if (!panel || !toggle) return;
  panel.hidden = !open;
  toggle.setAttribute("aria-expanded", String(open));
  if (container) container.classList.toggle("open", open);
  if (open) positionMultiPanel(key);
}

// Clamp the (fixed-positioned) panel inside the viewport: below its toggle,
// or above it when there isn't room below; horizontally kept on-screen.
function positionMultiPanel(key) {
  const panel = $(`f-${key}-panel`);
  const toggle = $(`f-${key}-toggle`);
  if (!panel || !toggle) return;
  const r = toggle.getBoundingClientRect();
  const w = panel.offsetWidth || Math.min(300, window.innerWidth - 16);
  const h = panel.offsetHeight || 0;
  const left = Math.min(
    Math.max(8, r.left),
    Math.max(8, window.innerWidth - w - 8)
  );
  let top = r.bottom + 6;
  if (h && top + h > window.innerHeight - 8) {
    top = Math.max(8, r.top - h - 6);
  }
  panel.style.left = `${left}px`;
  panel.style.top = `${top}px`;
}

function toggleMultiPanel(key) {
  const opening = !isMultiOpen(key);
  closeAllMultiPanels();
  if (opening) setMultiOpen(key, true);
  else flushScheduledRefresh();
}

// Close every panel; flush any pending debounced refresh so the final
// selection is what renders (rather than firing 250ms later).
function closeAllMultiPanels() {
  for (const key of Object.keys(MULTI_FILTERS)) {
    if (isMultiOpen(key)) setMultiOpen(key, false);
  }
  flushScheduledRefresh();
}

function onMultiChange(key) {
  const list = $(`f-${key}-list`);
  if (!list) return;
  const checked = [...list.querySelectorAll('input[type="checkbox"]:checked')].map(
    (input) => input.dataset.value ?? input.value
  );
  state.filters[key] = checked;
  updateMultiControl(key);
  scheduleRefresh();
}

function onMultiClear(key) {
  state.filters[key] = [];
  updateMultiControl(key);
  scheduleRefresh();
}

// True when a date string is a full YYYY-MM-DD (some snapshots are year-only,
// e.g. "1990", which an <input type=date> can't use as a bound).
function isFullDate(s) {
  return typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);
}

// Format a date (or epoch ms) as a YYYY-MM-DD string for a date input.
function isoDay(d) {
  const dt = d instanceof Date ? d : new Date(d);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const day = String(dt.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

// N days before a YYYY-MM-DD string, returned as a YYYY-MM-DD string.
function minusDays(iso, n) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return isoDay(d);
}

// Set the From/To pickers to the default 30-day lookback ending at the
// dataset's latest date, and mirror that into state.filters.
function applyDefaultRange() {
  const fromInput = $("f-date-from");
  const toInput = $("f-date-to");
  if (isFullDate(state.latest)) {
    toInput.value = state.latest;
    fromInput.value = minusDays(state.latest, 30);
  } else {
    fromInput.value = "";
    toInput.value = "";
  }
  state.filters.from = fromInput.value || null;
  state.filters.to = toInput.value || null;
}

function addOption(sel, label, value) {
  const opt = document.createElement("option");
  opt.value = value;
  opt.textContent = label;
  sel.appendChild(opt);
}

function fillSelect(sel, allLabel, values, format) {
  sel.innerHTML = "";
  addOption(sel, allLabel, "");
  for (const v of values) addOption(sel, format(v), v);
}

function distinct(arr) {
  return [...new Set(arr)].sort();
}

function wireEvents() {
  // Single-value controls: dates + currency.
  for (const id of ["f-date-from", "f-date-to", "f-currency"]) {
    $(id).addEventListener("change", onFilterChange);
  }

  // Multi-selects: toggle buttons, checkbox lists (delegated), Clear buttons.
  for (const key of Object.keys(MULTI_FILTERS)) {
    $(`f-${key}-toggle`).addEventListener("click", () => toggleMultiPanel(key));
    $(`f-${key}-list`).addEventListener("change", () => onMultiChange(key));
    const container = document.querySelector(`.multi-filter[data-key="${key}"]`);
    const clearBtn = container ? container.querySelector("[data-clear]") : null;
    if (clearBtn) {
      clearBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        onMultiClear(key);
      });
    }
  }

  // Close panels on outside click / Escape / resize / page scroll (but not
  // when scrolling inside a panel's own list).
  document.addEventListener("click", (e) => {
    if (!e.target.closest(".multi-filter")) closeAllMultiPanels();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      const wasOpen = Object.keys(MULTI_FILTERS).find(isMultiOpen);
      closeAllMultiPanels();
      if (wasOpen) $(`f-${wasOpen}-toggle`).focus();
    }
  });
  window.addEventListener("resize", closeAllMultiPanels);
  document.addEventListener(
    "scroll",
    (e) => {
      if (e.target && e.target.closest && e.target.closest(".multi-panel")) return;
      closeAllMultiPanels();
    },
    true
  );

  $("f-reset").addEventListener("click", () => {
    closeAllMultiPanels();
    $("f-currency").value = "";
    applyDefaultRange(); // date pickers -> 30-day lookback, mirrors state.filters
    state.filters.state = [];
    state.filters.currency = null;
    state.filters.store = [];
    updateMultiControl("state");
    updateMultiControl("store");
    refreshNow();
  });
}

// Date/currency changed: keep the multi-select arrays as they are.
function onFilterChange() {
  state.filters.from = $("f-date-from").value || null;
  state.filters.to = $("f-date-to").value || null;
  state.filters.currency = $("f-currency").value || null;
  refreshNow();
}

// Checkbox toggles fire in bursts while picking several values, so the
// re-fetch is debounced; closing a panel (or any immediate action) flushes
// the pending refresh via refreshNow()/flushScheduledRefresh() instead of
// waiting out the debounce.
let refreshTimer = null;

function scheduleRefresh() {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    refreshTimer = null;
    refresh();
  }, 250);
}

function flushScheduledRefresh() {
  if (refreshTimer) {
    clearTimeout(refreshTimer);
    refreshTimer = null;
    refresh();
  }
}

function refreshNow() {
  clearTimeout(refreshTimer);
  refreshTimer = null;
  refresh();
}

// ---------------------------------------------------------------------------
// Refresh: fetch filtered aggregates + re-render everything
// ---------------------------------------------------------------------------

async function refresh() {
  const q = buildQuery();
  setBusy(true);
  try {
    const [summary, rank, items, series] = await Promise.all([
      getJSON(`${API}/summary${q}`),
      getJSON(`${API}/rank${q}`),
      getJSON(`${API}/items${q}`),
      getJSON(`${API}/timeseries${q}`),
    ]);
    renderMeta();
    renderFilterHint();
    renderCards(summary);
    renderRank(rank.rows);
    renderItems(items);
    renderTimeseries(series);
    renderNoCoordsTable(rank.rows, rank.noCoords);
    renderMap(rank.rows, rank.baseline);
  } catch (err) {
    console.error(err);
    showError(err.message);
  } finally {
    setBusy(false);
  }
}

function setBusy(busy) {
  const hint = $("filter-hint");
  if (hint && busy) hint.textContent = "Loading…";
}

// ---------------------------------------------------------------------------
// Render: header meta + filter hint
// ---------------------------------------------------------------------------

function renderMeta() {
  const m = state.meta;
  const host = $("meta");
  if (!m || !host) return;
  const warn = m.warnings && m.warnings.length
    ? ` · <b style="color:var(--warn)">${m.warnings.length} warning(s)</b>`
    : "";
  host.innerHTML =
    `<b>${m.locationCount}</b> location(s) · <b>${m.snapshotCount}</b> snapshot(s)` +
    warn +
    `<br>loaded ${new Date(m.loadedAt).toLocaleString()}`;

  const footer = $("footer-note");
  if (footer) {
    footer.textContent =
      `Kevin's 10-item grocery list (Home Alone, 1990 · Grand Food Center, Winnetka IL · ` +
      `1990 total $19.83). Data: ${m.files ? m.files.length : 0} file(s). ` +
      `Totals read from each location's data file (normalized 9-item index).`;
  }
}

function renderFilterHint() {
  const hint = $("filter-hint");
  if (!hint) return;
  const f = state.filters;
  const active = [];
  if (f.from || f.to) {
    active.push(`${f.from || "…"} → ${f.to || "…"}`);
  }
  const states = Array.isArray(f.state) ? f.state : [];
  if (states.length) {
    active.push(states.length === 1 ? `state ${states[0]}` : `states ${states.join(", ")}`);
  }
  if (f.currency) active.push(`currency ${f.currency}`);
  const stores = Array.isArray(f.store) ? f.store : [];
  if (stores.length) {
    active.push(
      stores.length === 1
        ? `store “${stores[0]}”`
        : `stores ${stores.map((s) => `“${s}”`).join(", ")}`
    );
  }
  hint.textContent = active.length
    ? `Filtered: ${active.join(" · ")}`
    : "Showing all locations, latest snapshot each.";
}

// ---------------------------------------------------------------------------
// Render: summary cards
// ---------------------------------------------------------------------------

function renderCards(s) {
  const host = $("cards");
  if (!host) return;
  const cur = s.currency || "USD";
  const cards = [
    {
      cls: "highest",
      label: "Highest",
      value: money(s.highest, cur),
      sub: s.maxLabel || "—",
      locationId: s.maxLocationId,
    },
    {
      cls: "lowest",
      label: "Lowest",
      value: money(s.lowest, cur),
      sub: s.minLabel || "—",
      locationId: s.minLocationId,
    },
    {
      cls: "average",
      label: "Average",
      value: money(s.average, cur),
      sub: s.count ? `${s.count} location(s)` : "no data",
    },
    {
      cls: "",
      label: "Median",
      value: money(s.median, cur),
      sub: s.stdev !== null ? `± ${money(s.stdev, cur)} stdev` : "—",
    },
  ];
  host.innerHTML = cards
    .map((c) => {
      const pinHtml = c.locationId
        ? ` <button type="button" class="card-pin" data-id="${esc(c.locationId)}" title="Zoom to location" aria-label="Zoom to location">` +
          `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"></path><circle cx="12" cy="10" r="3"></circle></svg>` +
          `</button>`
        : "";
      return (
        `<div class="card ${c.cls}">` +
        `<div class="label">${esc(c.label)}</div>` +
        `<div class="value">${c.value}</div>` +
        `<div class="sub">${esc(c.sub)}${pinHtml}</div>` +
        `</div>`
      );
    })
    .join("");

  host.querySelectorAll(".card-pin").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const id = btn.getAttribute("data-id");
      if (id) flyTo(id);
    });
  });
}

// ---------------------------------------------------------------------------
// Render: ranked table
// ---------------------------------------------------------------------------

function renderRank(rows) {
  const body = $("rank-body");
  if (!body) return;
  if (!rows.length) {
    body.innerHTML = '<tr><td colspan="5" class="ts-empty">No locations match this filter.</td></tr>';
    return;
  }
  body.innerHTML = rows
    .map((r, i) => {
      const where = r.label
        ? esc(r.label)
        : r.state
          ? `${esc(r.name)}, ${esc(r.state)}`
          : esc(r.name);
      return (
        `<tr data-id="${esc(r.id)}">` +
        `<td class="col-rank">${i + 1}</td>` +
        `<td class="col-loc">${where}</td>` +
        `<td class="col-store">${esc(r.store || "—")}</td>` +
        `<td class="col-date">${esc(r.date)}</td>` +
        `<td class="col-total rank-total">${money(r.total, r.currency)}</td>` +
        `</tr>`
      );
    })
    .join("");

  // Click a row -> fly the map to that location and open its popup.
  body.querySelectorAll("tr[data-id]").forEach((tr) => {
    tr.addEventListener("click", () => flyTo(tr.getAttribute("data-id")));
  });
}

// ---------------------------------------------------------------------------
// Render: per-item table
// ---------------------------------------------------------------------------

function renderItems(items) {
  const body = $("items-body");
  if (!body) return;
  if (!items.length) {
    body.innerHTML = '<tr><td colspan="5" class="ts-empty">No item data.</td></tr>';
    return;
  }
  body.innerHTML = items
    .map((it) => {
      const has = it.count > 0;
      return (
        `<tr>` +
        `<td>${esc(it.name)}</td>` +
        `<td class="col-unit">${esc(it.unit)}</td>` +
        `<td class="col-num">${has ? money(it.min, "USD") : "—"}</td>` +
        `<td class="col-num">${has ? money(it.average, "USD") : "—"}</td>` +
        `<td class="col-num">${has ? money(it.max, "USD") : "—"}</td>` +
        `</tr>`
      );
    })
    .join("");
}

// ---------------------------------------------------------------------------
// Render: time-series line chart (SVG)
// ---------------------------------------------------------------------------

function renderTimeseries(series) {
  const host = $("timeseries");
  if (!host) return;
  if (!series || series.length === 0) {
    host.innerHTML = '<div class="ts-empty">No time-series data for this filter.</div>';
    return;
  }

  const W = 380;
  const H = 140;
  const pad = { l: 44, r: 12, t: 12, b: 24 };
  const iw = W - pad.l - pad.r;
  const ih = H - pad.t - pad.b;

  const xs = series.map((d) => d.ts);
  const ys = series.map((d) => d.total);
  const xMin = Math.min(...xs);
  const xMax = Math.max(...xs);
  const yMin = Math.min(...ys);
  const yMax = Math.max(...ys);
  const yPad = (yMax - yMin || yMax || 1) * 0.15;
  const yLo = yMin - yPad;
  const yHi = yMax + yPad;

  const px = (ts) =>
    pad.l + (xMax === xMin ? iw / 2 : ((ts - xMin) / (xMax - xMin)) * iw);
  const py = (v) =>
    pad.t + (yHi === yLo ? ih / 2 : (1 - (v - yLo) / (yHi - yLo)) * ih);

  // Gridlines + y labels (min / max).
  let grid = "";
  for (const v of [yLo, yHi]) {
    const y = py(v);
    grid +=
      `<line x1="${pad.l}" y1="${y}" x2="${W - pad.r}" y2="${y}" ` +
      `stroke="rgba(159,176,192,0.15)" stroke-width="1"/>` +
      `<text x="${pad.l - 6}" y="${y + 3}" text-anchor="end" ` +
      `class="ts-axis">${money(v, "USD")}</text>`;
  }

  // X labels (first + last date).
  const first = series[0];
  const last = series[series.length - 1];
  const xLabels =
    `<text x="${px(first.ts)}" y="${H - 6}" text-anchor="start" class="ts-axis">${esc(first.date)}</text>` +
    `<text x="${px(last.ts)}" y="${H - 6}" text-anchor="end" class="ts-axis">${esc(last.date)}</text>`;

  // The line + points.
  const points = series.map((d) => `${px(d.ts)},${py(d.total)}`).join(" ");
  const dots = series
    .map(
      (d) =>
        `<circle cx="${px(d.ts)}" cy="${py(d.total)}" r="3.5" ` +
        `fill="var(--accent)" stroke="var(--bg)" stroke-width="1.5">` +
        `<title>${esc(d.date)}: ${money(d.total, "USD")} (avg of ${d.count})</title></circle>`
    )
    .join("");

  host.innerHTML =
    `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet" role="img" ` +
    `aria-label="Average total over time">` +
    grid +
    `<polyline points="${points}" fill="none" stroke="var(--accent)" ` +
    `stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>` +
    dots +
    xLabels +
    `</svg>`;
}

// ---------------------------------------------------------------------------
// Render: map
// ---------------------------------------------------------------------------

function initMap() {
  map = L.map("map", {
    center: [39.5, -98.35], // continental US center
    zoom: 4,
    minZoom: 3,
    worldCopyJump: true,
  });

  // OSM tiles load at runtime (needs internet). Dark-ish base.
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    attribution: "&copy; OpenStreetMap contributors",
    maxZoom: 18,
  }).addTo(map);

  markerLayer = L.layerGroup().addTo(map);

  // The container is sized by CSS; nudge Leaflet to pick up its real size.
  setTimeout(() => map.invalidateSize(), 0);

  renderLegend();
}

function renderMap(rows, baseline = null) {
  if (!markerLayer) return;
  markerLayer.clearLayers();
  markers.clear();

  if (!rows.length) {
    renderLegend(null);
    return;
  }

  for (const r of rows) {
    const loc = state.locationById.get(r.id);
    if (!loc || loc.lat === null || loc.lng === null) continue; // can't plot

    // `color` is the server-computed diverging color on the data-adaptive
    // scale; the client just paints it. Fall back to neutral gray if absent.
    const color = r.color || "rgb(140, 145, 150)";
    const marker = L.circleMarker([loc.lat, loc.lng], {
      radius: 8,
      color: "#0f1419",
      weight: 1.5,
      fillColor: color,
      fillOpacity: 0.95,
    });
    marker.bindPopup(popupHtml(r, 0), {
      closeButton: true,
      maxWidth: Math.max(240, Math.min(320, window.innerWidth - 56)),
    });
    // On open, page to the representative snapshot (the one that drove the
    // marker) and wire the prev/next controls through the in-range snapshots.
    marker.on("popupopen", () => {
      state.popup = { id: r.id, index: representativeIndex(r) };
      marker.setPopupContent(popupHtml(r, state.popup.index));
      wirePopup(marker, r);
    });
    marker.addTo(markerLayer);
    markers.set(r.id, marker);
  }

  // Fit the view to the plotted markers.
  if (markers.size) {
    const group = L.featureGroup([...markers.values()]);
    map.fitBounds(group.getBounds().pad(0.3));
  }

  renderLegend(baseline);
}

// Render the "Without coordinates" pane under the map: ranked rows that have
// a total but no lat/lng, so the map can't plot them. They stay visible here
// (and in "Ranked by total") rather than being silently dropped. The leading
// "#" is each row's position in the full ranked list, not its position within
// this subset; rows aren't clickable — there is no marker to fly to.
function renderNoCoordsTable(rows, noCoords) {
  const pane = $("no-coords-pane");
  const body = $("no-coords-body");
  const title = $("no-coords-title");
  if (!pane || !body) return;
  if (!noCoords || !noCoords.length) {
    pane.hidden = true;
    body.innerHTML = "";
    // The map column shrank; let Leaflet re-measure before it next paints.
    if (map) setTimeout(() => map.invalidateSize(), 0);
    return;
  }
  const rankById = new Map((rows || []).map((r, i) => [r.id, i + 1]));
  if (title) title.textContent = `Without coordinates (${noCoords.length})`;
  body.innerHTML = noCoords
    .map((r) => {
      const where = r.label
        ? esc(r.label)
        : r.state
          ? `${esc(r.name)}, ${esc(r.state)}`
          : esc(r.name);
      const rank = rankById.get(r.id);
      return (
        `<tr>` +
        `<td class="col-rank">${rank != null ? rank : "—"}</td>` +
        `<td class="col-loc">${where}</td>` +
        `<td class="col-store">${esc(r.store || "—")}</td>` +
        `<td class="col-date">${esc(r.date)}</td>` +
        `<td class="col-total rank-total">${money(r.total, r.currency)}</td>` +
        `</tr>`
      );
    })
    .join("");
  pane.hidden = false;
  // The map column grew; let Leaflet re-measure before it next paints.
  if (map) setTimeout(() => map.invalidateSize(), 0);
}

function flyTo(id) {
  const marker = markers.get(id);
  if (marker) {
    map.flyTo(marker.getLatLng(), Math.max(map.getZoom(), 6), {
      duration: 0.6,
    });
    marker.openPopup();
  }
}

// The location's snapshots within the current [from, to] range, ascending by
// ts. Mirrors the server's snapshotsInRange so the popup pages the same set the
// map ranked. A null bound is open-ended on that side.
function inRangeSnapshots(loc) {
  if (!loc || !loc.snapshots) return [];
  const fromTs = state.filters.from ? Date.parse(state.filters.from) : null;
  const toTs = state.filters.to ? Date.parse(state.filters.to) : null;
  return loc.snapshots.filter((s) => {
    if (fromTs != null && s.ts < fromTs) return false;
    if (toTs != null && s.ts > toTs) return false;
    return true;
  });
}

// The index, within the in-range snapshots, of the snapshot that drove the
// marker (match date + store, else the latest in range).
function representativeIndex(row) {
  const snaps = inRangeSnapshots(state.locationById.get(row.id));
  if (!snaps.length) return 0;
  const i = snaps.findIndex(
    (s) => s.date === row.date && (!row.store || s.store === row.store)
  );
  return i >= 0 ? i : snaps.length - 1;
}

// Build a popup for one in-range snapshot of a location, with prev/next pager
// controls when the location has more than one snapshot in the current range.
function popupHtml(row, index) {
  const loc = state.locationById.get(row.id);
  const snaps = inRangeSnapshots(loc);
  const snap = snaps[index] || (loc ? findSnapshot(loc, row.date, row.store) : null);
  const where =
    row.label || (loc && loc.state ? `${row.name}, ${loc.state}` : row.name);
  const cur = snap ? snap.currency : row.currency || "USD";

  let itemsHtml = "";
  if (snap && state.catalog) {
    itemsHtml = state.catalog.items
      .map((item) => {
        const p = snap.prices[item.id];
        if (!p) return "";
        const qty = item.quantity || 1;
        const line = p.price * qty;
        const qtyNote = qty > 1 ? ` ×${qty}` : "";
        return (
          `<div class="row"><span class="n">${esc(item.name)}${qtyNote}` +
          `<span style="color:var(--text-faint)"> / ${esc(p.unit || item.unit)}</span></span>` +
          `<span class="p">${money(line, cur)}</span></div>`
        );
      })
      .join("");
  }

  const complete = snap ? snap.complete : null;
  const warn =
    complete === false
      ? `<div class="popup-warn">⚠ ${snap.itemCount}/${state.catalog ? state.catalog.itemCount : "?"} items priced</div>`
      : "";

  const total = snap ? snap.total : row.total;
  const sub = snap ? `${snap.store || "—"} · ${snap.date}` : `${row.store || "—"} · ${row.date}`;

  // Pager: only when the location has more than one snapshot in range.
  let pager = "";
  if (snaps.length > 1) {
    pager =
      `<div class="popup-pager">` +
      `<button class="popup-prev" data-act="prev" ${index <= 0 ? "disabled" : ""}>‹</button>` +
      `<span class="popup-pager-label">${index + 1} / ${snaps.length}</span>` +
      `<button class="popup-next" data-act="next" ${index >= snaps.length - 1 ? "disabled" : ""}>›</button>` +
      `</div>`;
  }

  return (
    `<div class="popup-title">${esc(where)}</div>` +
    `<div class="popup-sub">${esc(sub)}</div>` +
    `<div class="popup-total">${money(total, cur)}</div>` +
    `<div class="popup-items">${itemsHtml || '<div class="popup-warn">No item detail</div>'}</div>` +
    warn +
    pager
  );
}

// Wire the prev/next controls in the open popup to page through the location's
// in-range snapshots, re-rendering the popup content on each step.
function wirePopup(marker, row) {
  const el = marker.getPopup().getElement();
  if (!el) return;
  el.querySelectorAll("[data-act]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (!state.popup) return;
      const snaps = inRangeSnapshots(state.locationById.get(row.id));
      if (!snaps.length) return;
      let idx = state.popup.index;
      if (btn.dataset.act === "prev") idx = Math.max(0, idx - 1);
      else if (btn.dataset.act === "next") idx = Math.min(snaps.length - 1, idx + 1);
      state.popup.index = idx;
      marker.setPopupContent(popupHtml(row, idx));
      wirePopup(marker, row);
    });
  });
}

// Find the snapshot a rank row refers to (match date, then store, then latest).
function findSnapshot(loc, date, store) {
  const s = loc.snapshots;
  let m = s.find((x) => x.date === date && (!store || x.store === store));
  if (m) return m;
  m = s.find((x) => x.date === date);
  return m || s[s.length - 1] || null;
}

// ---------------------------------------------------------------------------
// Render: legend
// ---------------------------------------------------------------------------

// Build a CSS linear-gradient from the server's value-space stops over the
// [min, max] domain. Each stop is positioned at its percent within the domain
// (clamped to [0,100]); the outer colors extend to the bar's ends, matching how
// markers clamp. A single stop (no spread) renders as a solid fill. Pure
// presentation: the stop values and colors come from the baseline.
function scaleGradient(stops, domain) {
  if (!stops || stops.length === 0) return "rgb(140, 145, 150)";
  const rgb = (c) => `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
  const [lo, hi] = domain || [];
  if (stops.length === 1 || lo == null || hi == null || hi === lo) {
    return rgb(stops[0].color);
  }
  const span = hi - lo;
  const parts = stops.map((s) => {
    const pct = Math.max(0, Math.min(100, ((s.value - lo) / span) * 100));
    return `${rgb(s.color)} ${pct}%`;
  });
  return `linear-gradient(to right, ${parts.join(", ")})`;
}

function renderLegend(baseline) {
  const host = $("legend");
  if (!host) return;
  if (!baseline || baseline.median == null) {
    host.innerHTML =
      '<div class="legend-title">Basket vs. national median</div><div class="ts-empty" style="padding:4px 0">no data</div>';
    return;
  }
  const cur = baseline.currency || "USD";
  // The gradient is rendered from the server's active stops over [min, max];
  // the labels stay min / median / max in the baseline currency.
  const gradient = scaleGradient(baseline.stops, baseline.domain);
  host.innerHTML =
    '<div class="legend-title">Basket vs. national median</div>' +
    `<div class="scale"><div class="scale-bar" style="background:${gradient}"></div></div>` +
    `<div class="scale-ends"><span>${money(baseline.min, cur)}</span>` +
    `<span>${money(baseline.median, cur)}</span>` +
    `<span>${money(baseline.max, cur)}</span></div>`;
}

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------

// A little style for the SVG axis labels, injected once.
const styleEl = document.createElement("style");
styleEl.textContent =
  ".ts-axis{fill:var(--text-faint);font-size:10px;font-family:var(--mono)}";
document.head.appendChild(styleEl);

init();
