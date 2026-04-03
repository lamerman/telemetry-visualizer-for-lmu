import { TelemetryDatabase } from "./db.js?v=20260403u";
import {
  buildChartModel,
  buildLapContext,
  buildLapSummaries,
  buildTrackMapModel,
  formatCursorDistance,
} from "./normalize.js?v=20260403u";
import { TelemetryChartCard } from "./charts.js?v=20260403u";

const SAMPLE_URL = "./data/Paul%20Ricard%20Circuit_P_2026-04-02T19_40_19Z.duckdb";
const DEFAULT_CHANNELS = ["Ground Speed", "Throttle Pos", "Brake Pos", "Steering Pos", "Gear"];
const STORAGE_KEYS = {
  selectedChannels: "lmu.telemetry.selectedChannels",
  sidebarCollapsed: "lmu.telemetry.sidebarCollapsed",
  trackMapCollapsed: "lmu.telemetry.trackMapCollapsed",
  zoomDockCollapsed: "lmu.telemetry.zoomDockCollapsed",
};

const state = {
  db: new TelemetryDatabase(),
  overview: null,
  lapOptions: [],
  selectedLap: null,
  lapContext: null,
  channelIndex: new Map(),
  selectedChannels: [],
  chartCards: new Map(),
  cursorX: 0,
  pinnedX: null,
  zoomRange: null,
  trackMap: null,
  trackMapMarker: null,
  trackMapCollapsed: false,
  zoomDockCollapsed: false,
  sidebarCollapsed: false,
  resizeFrame: 0,
};

const els = {
  appShell: document.querySelector("#app-shell"),
  fileInput: document.querySelector("#file-input"),
  loadSampleButton: document.querySelector("#load-sample-button"),
  fileName: document.querySelector("#file-name"),
  statusLine: document.querySelector("#status-line"),
  metadata: document.querySelector("#session-metadata"),
  lapSelect: document.querySelector("#lap-select"),
  lapSummary: document.querySelector("#lap-summary"),
  trackLapSelect: document.querySelector("#track-lap-select"),
  trackDock: document.querySelector("#track-dock"),
  trackMap: document.querySelector("#track-map"),
  trackMapLabel: document.querySelector("#track-map-label"),
  trackMapToggleButton: document.querySelector("#track-map-toggle-button"),
  trackMapToggleIcon: document.querySelector("#track-map-toggle-icon"),
  channelSearch: document.querySelector("#channel-search"),
  channelResults: document.querySelector("#channel-results"),
  chartStack: document.querySelector("#chart-stack"),
  workspaceTitle: document.querySelector("#workspace-title"),
  cursorReadout: document.querySelector("#cursor-readout"),
  zoomDock: document.querySelector("#zoom-dock"),
  zoomDockToggleButton: document.querySelector("#zoom-dock-toggle-button"),
  zoomDockToggleIcon: document.querySelector("#zoom-dock-toggle-icon"),
  zoomInButton: document.querySelector("#zoom-in-button"),
  zoomOutButton: document.querySelector("#zoom-out-button"),
  zoomResetButton: document.querySelector("#zoom-reset-button"),
  resetDefaultsButton: document.querySelector("#reset-defaults-button"),
  sidebarToggleButton: document.querySelector("#sidebar-toggle-button"),
  sidebarToggleIcon: document.querySelector("#sidebar-toggle-icon"),
};

const ZOOM_MIN_WIDTH = 150;
const ZOOM_FACTOR = 2;
const EDGE_EPSILON = 0.5;

function saveJson(key, value) {
  localStorage.setItem(key, JSON.stringify(value));
}

function loadJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw == null ? fallback : JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function persistSelectedChannels() {
  saveJson(STORAGE_KEYS.selectedChannels, state.selectedChannels);
}

function applySidebarState() {
  els.appShell.classList.toggle("sidebar-collapsed", state.sidebarCollapsed);
  els.sidebarToggleIcon.textContent = state.sidebarCollapsed ? ">>" : "<<";
  els.sidebarToggleButton.setAttribute(
    "aria-label",
    state.sidebarCollapsed ? "Show controls" : "Hide controls",
  );
  els.sidebarToggleButton.setAttribute(
    "title",
    state.sidebarCollapsed ? "Show controls" : "Hide controls",
  );
  scheduleChartResize();
}

function setSidebarCollapsed(collapsed) {
  state.sidebarCollapsed = collapsed;
  saveJson(STORAGE_KEYS.sidebarCollapsed, collapsed);
  applySidebarState();
}

function applyTrackMapState() {
  const hasTrackMap = Boolean(state.trackMap);
  els.trackDock.classList.toggle("hidden", !hasTrackMap);
  els.trackDock.classList.toggle("collapsed", hasTrackMap && state.trackMapCollapsed);
  els.trackMapToggleIcon.textContent = state.trackMapCollapsed ? ">>" : "<<";
  els.trackMapToggleButton.setAttribute(
    "aria-label",
    state.trackMapCollapsed ? "Show track map" : "Hide track map",
  );
  els.trackMapToggleButton.setAttribute(
    "title",
    state.trackMapCollapsed ? "Show track map" : "Hide track map",
  );
}

function setTrackMapCollapsed(collapsed) {
  state.trackMapCollapsed = collapsed;
  saveJson(STORAGE_KEYS.trackMapCollapsed, collapsed);
  applyTrackMapState();
}

function applyZoomDockState() {
  const hasCharts = state.chartCards.size > 0;
  els.zoomDock.classList.toggle("hidden", !hasCharts);
  els.zoomDock.classList.toggle("collapsed", hasCharts && state.zoomDockCollapsed);
  els.zoomDockToggleIcon.textContent = state.zoomDockCollapsed ? "<<" : ">>";
  els.zoomDockToggleButton.setAttribute(
    "aria-label",
    state.zoomDockCollapsed ? "Show zoom controls" : "Hide zoom controls",
  );
  els.zoomDockToggleButton.setAttribute(
    "title",
    state.zoomDockCollapsed ? "Show zoom controls" : "Hide zoom controls",
  );
}

function getPreferredChannels() {
  const raw = localStorage.getItem(STORAGE_KEYS.selectedChannels);
  if (raw == null) {
    return null;
  }

  try {
    const stored = JSON.parse(raw);
    return Array.isArray(stored) ? stored.filter((value) => typeof value === "string") : [];
  } catch {
    return null;
  }
}

function setStatus(text, tone = "idle") {
  els.statusLine.textContent = text;
  els.statusLine.className = `status-line ${tone}`;
}

function setWorkspaceTitle(text) {
  els.workspaceTitle.textContent = text;
}

function getFullZoomRange() {
  const max = state.lapContext?.lapDistance.length ?? 0;
  return { min: 0, max };
}

function clampZoomRange(range) {
  const full = getFullZoomRange();
  const lapLength = full.max;
  if (!lapLength) {
    return full;
  }

  const minWidth = Math.min(ZOOM_MIN_WIDTH, lapLength);
  let min = Math.max(0, Math.min(range.min, lapLength));
  let max = Math.max(0, Math.min(range.max, lapLength));
  if (max < min) {
    [min, max] = [max, min];
  }
  if (max - min < minWidth) {
    const center = (min + max) / 2;
    min = center - minWidth / 2;
    max = center + minWidth / 2;
  }
  if (min < 0) {
    max -= min;
    min = 0;
  }
  if (max > lapLength) {
    min -= max - lapLength;
    max = lapLength;
  }

  return {
    min: Math.max(0, min),
    max: Math.min(lapLength, max),
  };
}

function updateZoomControls() {
  const hasLap = Boolean(state.lapContext);
  const hasCharts = state.chartCards.size > 0;
  const full = getFullZoomRange();
  const range = state.zoomRange ?? full;
  const isZoomed =
    hasLap &&
    hasCharts &&
    (Math.abs(range.min - full.min) > 0.5 || Math.abs(range.max - full.max) > 0.5);
  const canZoomIn = hasLap && hasCharts && range.max - range.min > ZOOM_MIN_WIDTH + 1;

  els.zoomInButton.disabled = !canZoomIn;
  els.zoomOutButton.disabled = !isZoomed;
  els.zoomResetButton.disabled = !isZoomed;
  applyZoomDockState();
}

function setCursorReadout() {
  els.cursorReadout.textContent = formatCursorDistance(state.cursorX);
}

function renderTrackMap() {
  state.trackMapMarker = null;

  if (!state.trackMap) {
    els.trackMap.innerHTML = "";
    els.trackMapLabel.textContent = "Lap";
    applyTrackMapState();
    return;
  }

  els.trackMapLabel.textContent = state.selectedLap?.label ?? "Lap";
  els.trackMap.innerHTML = `
    <svg class="track-map-svg" viewBox="${state.trackMap.viewBox}" aria-label="Lap trajectory">
      <path class="track-map-path" d="${state.trackMap.pathData}"></path>
      <circle
        class="track-map-start"
        cx="${state.trackMap.startPoint.x.toFixed(2)}"
        cy="${state.trackMap.startPoint.y.toFixed(2)}"
        r="4"
      ></circle>
      <circle class="track-map-marker" cx="0" cy="0" r="5"></circle>
    </svg>
  `;
  state.trackMapMarker = els.trackMap.querySelector(".track-map-marker");
  applyTrackMapState();
  updateTrackMapMarker();
}

function updateTrackMapMarker() {
  if (!state.trackMap || !state.trackMapMarker) {
    return;
  }

  const marker = state.trackMap.markerAtDistance(state.cursorX);
  if (!marker) {
    return;
  }

  state.trackMapMarker.setAttribute("cx", marker.x.toFixed(2));
  state.trackMapMarker.setAttribute("cy", marker.y.toFixed(2));
}

function renderMetadata() {
  const fields = [
    ["Track", state.overview?.metadata.TrackName ?? "Not loaded"],
    ["Car", state.overview?.metadata.CarName ?? "Not loaded"],
    ["Driver", state.overview?.metadata.DriverName ?? "Not loaded"],
    ["Weather", state.overview?.metadata.WeatherConditions ?? "Not loaded"],
  ];

  els.metadata.innerHTML = "";
  for (const [label, value] of fields) {
    const wrapper = document.createElement("div");
    const term = document.createElement("dt");
    term.textContent = label;
    const description = document.createElement("dd");
    description.textContent = value;
    wrapper.append(term, description);
    els.metadata.append(wrapper);
  }
}

function renderLapOptions() {
  els.lapSelect.innerHTML = "";
  els.trackLapSelect.innerHTML = "";

  if (!state.lapOptions.length) {
    els.lapSelect.disabled = true;
    els.trackLapSelect.disabled = true;
    els.lapSummary.textContent = "No laps available.";
    return;
  }

  els.lapSelect.disabled = false;
  els.trackLapSelect.disabled = false;
  for (const lap of state.lapOptions) {
    const option = document.createElement("option");
    option.value = String(lap.lapNumber);
    option.textContent = `${lap.label} • ${lap.description}`;
    if (state.selectedLap?.lapNumber === lap.lapNumber) {
      option.selected = true;
    }
    els.lapSelect.append(option);

    const dockOption = option.cloneNode(true);
    els.trackLapSelect.append(dockOption);
  }

  els.lapSummary.innerHTML = `
    <strong>${state.selectedLap.label}</strong><br />
    ${state.selectedLap.description}<br />
    ${(state.selectedLap.endTs - state.selectedLap.startTs).toFixed(2)} s within recording
  `;
}

function renderChannelMenu() {
  const query = els.channelSearch.value.trim().toLowerCase();
  const channels = [...state.channelIndex.values()].filter((channel) =>
    channel.name.toLowerCase().includes(query),
  );

  els.channelResults.innerHTML = "";

  if (!state.overview) {
    els.channelResults.className = "channel-results empty";
    els.channelResults.textContent = "Load a file to browse channels.";
    return;
  }

  if (!channels.length) {
    els.channelResults.className = "channel-results empty";
    els.channelResults.textContent = "No channels match that search.";
    return;
  }

  els.channelResults.className = "channel-results";

  for (const channel of channels) {
    const modeLabel =
      channel.chartMode === "sampled"
        ? `${channel.frequency} Hz`
        : "event";
    const button = document.createElement("button");
    button.className = "channel-button";
    button.type = "button";
    button.disabled = state.selectedChannels.includes(channel.name);
    button.innerHTML = `
      <strong>${channel.name}</strong>
      <span>${modeLabel} • ${channel.unit || "no unit"}${
        channel.isMultiValue ? " • 4 traces" : ""
      }</span>
    `;
    button.addEventListener("click", () => addChart(channel.name));
    els.channelResults.append(button);
  }
}

function clearCharts() {
  for (const card of state.chartCards.values()) {
    card.destroy();
  }
  state.chartCards.clear();
  els.chartStack.classList.add("empty-state");
  els.chartStack.innerHTML = `
    <div class="empty-message">
      <h3>No charts yet</h3>
      <p>Use the channel list on the left to add telemetry plots for the selected lap.</p>
    </div>
  `;
  updateZoomControls();
}

function ensureChartHost() {
  if (!state.chartCards.size) {
    els.chartStack.classList.remove("empty-state");
    els.chartStack.innerHTML = "";
  }
}

function syncChartOrder() {
  if (!state.chartCards.size) {
    return;
  }

  for (const channelName of state.selectedChannels) {
    const card = state.chartCards.get(channelName);
    if (card) {
      els.chartStack.append(card.root);
    }
  }
}

function updateChartMoveControls() {
  for (const [index, channelName] of state.selectedChannels.entries()) {
    const card = state.chartCards.get(channelName);
    if (!card) {
      continue;
    }

    card.setMoveState({
      canMoveUp: index > 0,
      canMoveDown: index < state.selectedChannels.length - 1,
    });
  }
}

function resizeCharts() {
  for (const card of state.chartCards.values()) {
    card.resize();
    card.setZoomRange(state.zoomRange ?? getFullZoomRange());
    card.setPinnedX(state.pinnedX);
  }
}

function scheduleChartResize() {
  if (state.resizeFrame) {
    cancelAnimationFrame(state.resizeFrame);
  }

  state.resizeFrame = requestAnimationFrame(() => {
    state.resizeFrame = 0;
    resizeCharts();
  });
}

async function refreshChart(channelName) {
  const definition = state.channelIndex.get(channelName);
  const rows = await state.db.getTableRows(channelName);
  const model = buildChartModel(definition, rows, state.lapContext);

  let card = state.chartCards.get(channelName);
  if (!card) {
    ensureChartHost();
    card = new TelemetryChartCard({
      definition,
      container: els.chartStack,
      onRemove: removeChart,
      onMoveUp: moveChartUp,
      onMoveDown: moveChartDown,
      onCursorChange: handleCursorChange,
      onZoomRangeChange: applyZoomRange,
      onResetZoom: resetZoom,
      onPinnedChange: handlePinnedChange,
    });
    state.chartCards.set(channelName, card);
  }

  card.resize();
  card.render(model, state.lapContext, state.zoomRange ?? getFullZoomRange());
  card.setPinnedX(state.pinnedX);
  card.updateValuePanel(state.cursorX);
  syncChartOrder();
  updateChartMoveControls();
  updateZoomControls();
}

async function renderCharts() {
  if (!state.selectedChannels.length) {
    clearCharts();
    return;
  }

  ensureChartHost();
  for (const channelName of state.selectedChannels) {
    // Sequential render preserves the user's chart order.
    // eslint-disable-next-line no-await-in-loop
    await refreshChart(channelName);
  }
  syncChartOrder();
  updateChartMoveControls();
  updateAllValuePanels();
}

function updateAllValuePanels() {
  for (const card of state.chartCards.values()) {
    card.updateValuePanel(state.cursorX);
  }
  setCursorReadout();
  updateTrackMapMarker();
  updateZoomControls();
}

function updatePinnedMarkers() {
  for (const card of state.chartCards.values()) {
    card.setPinnedX(state.pinnedX);
  }
}

function handleCursorChange(xValue) {
  state.cursorX = Math.max(0, Math.min(xValue, state.lapContext?.lapDistance.length ?? xValue));
  updateAllValuePanels();
}

function handlePinnedChange(xValue) {
  const lapLength = state.lapContext?.lapDistance.length;
  if (lapLength == null) {
    return;
  }

  state.pinnedX = Math.max(0, Math.min(xValue, lapLength));
  updatePinnedMarkers();
}

function applyZoomRange(range) {
  if (!state.lapContext) {
    return;
  }

  const nextRange = clampZoomRange(range);
  state.zoomRange = nextRange;
  state.cursorX = Math.max(nextRange.min, Math.min(state.cursorX, nextRange.max));

  for (const card of state.chartCards.values()) {
    card.setZoomRange(nextRange);
  }

  updatePinnedMarkers();
  updateAllValuePanels();
}

function zoomRelative(factor) {
  if (!state.lapContext) {
    return;
  }

  const current = state.zoomRange ?? getFullZoomRange();
  const full = getFullZoomRange();
  const width = current.max - current.min;
  const nextWidth = factor > 1 ? width / factor : width * Math.abs(factor);
  const anchor = state.pinnedX != null ? Math.max(full.min, Math.min(state.pinnedX, full.max)) : null;
  let unclamped;

  if (anchor == null) {
    const center = current.min + width / 2;
    unclamped = {
      min: center - nextWidth / 2,
      max: center + nextWidth / 2,
    };
  } else {
    const isLeftAnchored = current.min <= full.min + EDGE_EPSILON && anchor <= current.min + width / 2;
    const isRightAnchored = current.max >= full.max - EDGE_EPSILON && anchor >= current.max - width / 2;

    if (isLeftAnchored) {
      unclamped = {
        min: full.min,
        max: full.min + nextWidth,
      };
    } else if (isRightAnchored) {
      unclamped = {
        min: full.max - nextWidth,
        max: full.max,
      };
    } else {
      unclamped = {
        min: anchor - nextWidth / 2,
        max: anchor + nextWidth / 2,
      };
    }
  }

  const nextRange = clampZoomRange(unclamped);

  if (nextRange.max - nextRange.min >= full.max - full.min - 1) {
    state.zoomRange = full;
  } else {
    state.zoomRange = nextRange;
  }

  for (const card of state.chartCards.values()) {
    card.setZoomRange(state.zoomRange);
  }
  updatePinnedMarkers();
  updateAllValuePanels();
}

function resetZoom() {
  if (!state.lapContext) {
    return;
  }
  state.zoomRange = getFullZoomRange();
  for (const card of state.chartCards.values()) {
    card.setZoomRange(state.zoomRange);
  }
  updatePinnedMarkers();
  updateAllValuePanels();
}

function removeChart(channelName) {
  state.selectedChannels = state.selectedChannels.filter((name) => name !== channelName);
  persistSelectedChannels();
  const card = state.chartCards.get(channelName);
  if (card) {
    card.destroy();
    state.chartCards.delete(channelName);
  }

  if (!state.selectedChannels.length) {
    clearCharts();
  }

  syncChartOrder();
  updateChartMoveControls();
  renderChannelMenu();
  updateZoomControls();
}

async function addChart(channelName) {
  if (state.selectedChannels.includes(channelName)) {
    return;
  }

  state.selectedChannels.push(channelName);
  persistSelectedChannels();
  await refreshChart(channelName);
  syncChartOrder();
  updateChartMoveControls();
  renderChannelMenu();
}

function moveChart(channelName, direction) {
  const index = state.selectedChannels.indexOf(channelName);
  if (index < 0) {
    return;
  }

  const nextIndex = index + direction;
  if (nextIndex < 0 || nextIndex >= state.selectedChannels.length) {
    return;
  }

  const [moved] = state.selectedChannels.splice(index, 1);
  state.selectedChannels.splice(nextIndex, 0, moved);
  persistSelectedChannels();
  syncChartOrder();
  updateChartMoveControls();
}

function moveChartUp(channelName) {
  moveChart(channelName, -1);
}

function moveChartDown(channelName) {
  moveChart(channelName, 1);
}

async function resetDefaultCharts() {
  state.selectedChannels = [];
  persistSelectedChannels();
  clearCharts();

  const defaults = DEFAULT_CHANNELS.filter((channel) => state.channelIndex.has(channel));
  for (const channelName of defaults) {
    // Sequential add keeps chart order stable.
    // eslint-disable-next-line no-await-in-loop
    await addChart(channelName);
  }
}

async function selectLap(lapNumber) {
  const lap = state.lapOptions.find((entry) => entry.lapNumber === lapNumber);
  if (!lap) {
    return;
  }

  state.selectedLap = lap;
  const [lapDistRows, latitudeRows, longitudeRows] = await Promise.all([
    state.db.getTableRows("Lap Dist"),
    state.channelIndex.has("GPS Latitude") ? state.db.getTableRows("GPS Latitude") : Promise.resolve([]),
    state.channelIndex.has("GPS Longitude") ? state.db.getTableRows("GPS Longitude") : Promise.resolve([]),
  ]);
  state.lapContext = buildLapContext(state.overview, lap, lapDistRows);
  state.trackMap = buildTrackMapModel(state.overview, latitudeRows, longitudeRows, state.lapContext);
  state.cursorX = 0;
  state.pinnedX = null;
  state.zoomRange = getFullZoomRange();

  renderLapOptions();
  renderTrackMap();
  setWorkspaceTitle(
    `${state.overview.metadata.TrackName} • ${lap.label} • ${lap.description}`,
  );
  await renderCharts();
}

async function handleLoadedTelemetry(sourceLabel) {
  state.overview = await state.db.getOverview();
  state.channelIndex = new Map(
    [...state.overview.channelDefs, ...state.overview.eventDefs].map((definition) => [
      definition.name,
      definition,
    ]),
  );
  state.lapOptions = buildLapSummaries(state.overview.lapRows, state.overview.recording);
  state.selectedChannels = [];
  renderMetadata();
  els.channelSearch.disabled = false;
  els.lapSelect.disabled = false;
  els.trackLapSelect.disabled = false;
  els.fileName.textContent = sourceLabel;
  renderChannelMenu();

  await selectLap(state.lapOptions.at(-2)?.lapNumber ?? state.lapOptions[0].lapNumber);
  const storedChannels = getPreferredChannels();
  const preferredChannels = storedChannels?.filter((channel) => state.channelIndex.has(channel)) ?? null;
  if (preferredChannels !== null) {
    state.selectedChannels = [];
    clearCharts();
    for (const channelName of preferredChannels) {
      // Sequential add keeps chart order stable and matches stored preference.
      // eslint-disable-next-line no-await-in-loop
      await addChart(channelName);
    }
  } else {
    await resetDefaultCharts();
  }
}

async function loadSample() {
  try {
    setStatus("Loading bundled sample DuckDB file…", "loading");
    await state.db.attachUrl(SAMPLE_URL);
    await handleLoadedTelemetry("Bundled sample: Paul Ricard Circuit_P_2026-04-02T19_40_19Z.duckdb");
    setStatus("Sample loaded. You can add or remove charts now.", "ready");
  } catch (error) {
    console.error(error);
    setStatus(error.message, "error");
  }
}

async function loadFile(file) {
  try {
    setStatus(`Loading ${file.name}…`, "loading");
    await state.db.attachFileHandle(file);
    await handleLoadedTelemetry(file.name);
    setStatus("Telemetry loaded. Lap and channel menus are ready.", "ready");
  } catch (error) {
    console.error(error);
    setStatus(error.message, "error");
  }
}

els.fileInput.addEventListener("change", async (event) => {
  const [file] = event.target.files ?? [];
  if (!file) {
    return;
  }
  await loadFile(file);
});

els.loadSampleButton.addEventListener("click", loadSample);

els.lapSelect.addEventListener("change", async (event) => {
  const lapNumber = Number(event.target.value);
  await selectLap(lapNumber);
});
els.trackLapSelect.addEventListener("change", async (event) => {
  const lapNumber = Number(event.target.value);
  await selectLap(lapNumber);
});

els.channelSearch.addEventListener("input", renderChannelMenu);
els.resetDefaultsButton.addEventListener("click", async () => {
  if (!state.overview) {
    return;
  }
  await resetDefaultCharts();
  renderChannelMenu();
});
els.zoomInButton.addEventListener("click", () => {
  zoomRelative(ZOOM_FACTOR);
});
els.zoomOutButton.addEventListener("click", () => {
  zoomRelative(-ZOOM_FACTOR);
});
els.zoomResetButton.addEventListener("click", resetZoom);
els.sidebarToggleButton.addEventListener("click", () => {
  setSidebarCollapsed(!state.sidebarCollapsed);
});
els.trackMapToggleButton.addEventListener("click", () => {
  setTrackMapCollapsed(!state.trackMapCollapsed);
});
els.zoomDockToggleButton.addEventListener("click", () => {
  state.zoomDockCollapsed = !state.zoomDockCollapsed;
  saveJson(STORAGE_KEYS.zoomDockCollapsed, state.zoomDockCollapsed);
  applyZoomDockState();
});

window.addEventListener("resize", () => {
  scheduleChartResize();
});

if ("ResizeObserver" in window) {
  const resizeObserver = new ResizeObserver(() => {
    scheduleChartResize();
  });
  resizeObserver.observe(els.chartStack);
  resizeObserver.observe(els.appShell);
}

state.sidebarCollapsed = loadJson(STORAGE_KEYS.sidebarCollapsed, false) === true;
state.trackMapCollapsed = loadJson(STORAGE_KEYS.trackMapCollapsed, false) === true;
state.zoomDockCollapsed = loadJson(STORAGE_KEYS.zoomDockCollapsed, false) === true;
applySidebarState();
applyTrackMapState();
applyZoomDockState();
renderMetadata();
renderTrackMap();
renderChannelMenu();
setCursorReadout();
updateZoomControls();
setWorkspaceTitle("No telemetry loaded");
