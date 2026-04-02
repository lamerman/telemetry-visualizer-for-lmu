import { TelemetryDatabase } from "./db.js?v=20260403b";
import {
  buildChartModel,
  buildLapContext,
  buildLapSummaries,
  formatCursorDistance,
} from "./normalize.js?v=20260403b";
import { TelemetryChartCard } from "./charts.js?v=20260403b";

const SAMPLE_URL = "./data/Paul%20Ricard%20Circuit_P_2026-04-02T19_40_19Z.duckdb";
const DEFAULT_CHANNELS = ["Ground Speed", "Throttle Pos", "Brake Pos", "Steering Pos", "Gear"];
const STORAGE_KEYS = {
  selectedChannels: "lmu.telemetry.selectedChannels",
  sidebarCollapsed: "lmu.telemetry.sidebarCollapsed",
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
  channelSearch: document.querySelector("#channel-search"),
  channelResults: document.querySelector("#channel-results"),
  chartStack: document.querySelector("#chart-stack"),
  workspaceTitle: document.querySelector("#workspace-title"),
  cursorReadout: document.querySelector("#cursor-readout"),
  resetDefaultsButton: document.querySelector("#reset-defaults-button"),
  sidebarToggleButton: document.querySelector("#sidebar-toggle-button"),
  sidebarToggleIcon: document.querySelector("#sidebar-toggle-icon"),
};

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

function setCursorReadout() {
  els.cursorReadout.textContent = `Cursor: ${formatCursorDistance(state.cursorX)}`;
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

  if (!state.lapOptions.length) {
    els.lapSelect.disabled = true;
    els.lapSummary.textContent = "No laps available.";
    return;
  }

  els.lapSelect.disabled = false;
  for (const lap of state.lapOptions) {
    const option = document.createElement("option");
    option.value = String(lap.lapNumber);
    option.textContent = `${lap.label} • ${lap.description}`;
    if (state.selectedLap?.lapNumber === lap.lapNumber) {
      option.selected = true;
    }
    els.lapSelect.append(option);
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
}

function ensureChartHost() {
  if (!state.chartCards.size) {
    els.chartStack.classList.remove("empty-state");
    els.chartStack.innerHTML = "";
  }
}

function resizeCharts() {
  for (const card of state.chartCards.values()) {
    card.resize();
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
      onCursorChange: handleCursorChange,
    });
    state.chartCards.set(channelName, card);
  }

  card.resize();
  card.render(model, state.lapContext);
  card.updateValuePanel(state.cursorX);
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
  updateAllValuePanels();
}

function updateAllValuePanels() {
  for (const card of state.chartCards.values()) {
    card.updateValuePanel(state.cursorX);
  }
  setCursorReadout();
}

function handleCursorChange(xValue) {
  state.cursorX = Math.max(0, Math.min(xValue, state.lapContext?.lapDistance.length ?? xValue));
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

  renderChannelMenu();
}

async function addChart(channelName) {
  if (state.selectedChannels.includes(channelName)) {
    return;
  }

  state.selectedChannels.push(channelName);
  persistSelectedChannels();
  await refreshChart(channelName);
  renderChannelMenu();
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
  const lapDistRows = await state.db.getTableRows("Lap Dist");
  state.lapContext = buildLapContext(state.overview, lap, lapDistRows);
  state.cursorX = 0;

  renderLapOptions();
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

els.channelSearch.addEventListener("input", renderChannelMenu);
els.resetDefaultsButton.addEventListener("click", async () => {
  if (!state.overview) {
    return;
  }
  await resetDefaultCharts();
  renderChannelMenu();
});
els.sidebarToggleButton.addEventListener("click", () => {
  setSidebarCollapsed(!state.sidebarCollapsed);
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
applySidebarState();
renderMetadata();
renderChannelMenu();
setCursorReadout();
setWorkspaceTitle("No telemetry loaded");
