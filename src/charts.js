import uPlot from "https://cdn.jsdelivr.net/npm/uplot@1.6.32/dist/uPlot.esm.js";

const SYNC_KEY = "lmu-telemetry-sync";
const PLOT_HEIGHT = 280;
const AXIS_COLOR = "#d6cec2";
const GRID_COLOR = "rgba(255, 245, 230, 0.08)";

function createSeriesOptions(model) {
  return [
    {
      label: "distance",
    },
    ...model.series.map((seriesItem) => ({
      label: seriesItem.label,
      stroke: seriesItem.color,
      width: 2,
      points: { show: false },
    })),
  ];
}

export class TelemetryChartCard {
  constructor({
    definition,
    container,
    onRemove,
    onMoveUp,
    onMoveDown,
    onCursorChange,
    onZoomRangeChange,
    onResetZoom,
    onPinnedChange,
  }) {
    this.definition = definition;
    this.container = container;
    this.onRemove = onRemove;
    this.onMoveUp = onMoveUp;
    this.onMoveDown = onMoveDown;
    this.onCursorChange = onCursorChange;
    this.onZoomRangeChange = onZoomRangeChange;
    this.onResetZoom = onResetZoom;
    this.onPinnedChange = onPinnedChange;
    this.plot = null;
    this.model = null;
    this.width = 0;
    this.pinnedX = null;
    this.hiddenSeriesKeys = new Set();
    this.isClearingSelection = false;
    this.handleDoubleClick = (event) => {
      event.preventDefault();
      event.stopPropagation();
      this.onResetZoom();
    };
    this.handleClick = (event) => {
      if (!this.plot || event.detail !== 1) {
        return;
      }

      const plotLeft = event.offsetX;
      if (plotLeft < 0 || plotLeft > this.plot.over.clientWidth) {
        return;
      }

      const xValue = this.plot.posToVal(plotLeft, "x");
      this.onPinnedChange(xValue);
    };

    this.buildDom();
  }

  buildDom() {
    this.root = document.createElement("article");
    this.root.className = `chart-card ${this.definition.isMultiValue ? "multi-value" : "single-value"}`;

    const header = document.createElement("header");
    header.className = "chart-card-header";

    const titleBlock = document.createElement("div");
    titleBlock.className = "chart-title-block";
    const title = document.createElement("h3");
    title.textContent = this.definition.name;
    const meta = document.createElement("div");
    meta.className = "chart-title-meta";
    const unit = document.createElement("span");
    unit.className = "chart-unit";
    unit.textContent = this.definition.unit || "no unit";
    meta.append(unit);
    if (this.definition.isMultiValue) {
      const detail = document.createElement("span");
      detail.className = "chart-meta-detail";
      detail.textContent = "four corners";
      meta.append(detail);
    }
    titleBlock.append(title, meta);

    const controls = document.createElement("div");
    controls.className = "chart-card-controls";

    this.moveUpButton = document.createElement("button");
    this.moveUpButton.className = "chart-order-button";
    this.moveUpButton.type = "button";
    this.moveUpButton.textContent = "↑";
    this.moveUpButton.setAttribute("aria-label", `Move ${this.definition.name} up`);
    this.moveUpButton.setAttribute("title", "Move up");
    this.moveUpButton.addEventListener("click", () => this.onMoveUp(this.definition.name));

    this.moveDownButton = document.createElement("button");
    this.moveDownButton.className = "chart-order-button";
    this.moveDownButton.type = "button";
    this.moveDownButton.textContent = "↓";
    this.moveDownButton.setAttribute("aria-label", `Move ${this.definition.name} down`);
    this.moveDownButton.setAttribute("title", "Move down");
    this.moveDownButton.addEventListener("click", () => this.onMoveDown(this.definition.name));

    const removeButton = document.createElement("button");
    removeButton.className = "remove-button";
    removeButton.type = "button";
    removeButton.textContent = "×";
    removeButton.addEventListener("click", () => this.onRemove(this.definition.name));

    controls.append(this.moveUpButton, this.moveDownButton, removeButton);
    header.append(titleBlock, controls);

    const body = document.createElement("div");
    body.className = "chart-card-body";

    this.plotHost = document.createElement("div");
    this.plotHost.className = "chart-frame";
    this.pinnedLine = document.createElement("div");
    this.pinnedLine.className = "pinned-marker";
    this.plotHost.append(this.pinnedLine);

    this.valuePanel = document.createElement("div");
    this.valuePanel.className = "chart-values";

    body.append(this.plotHost, this.valuePanel);
    this.root.append(header, body);
    this.container.append(this.root);
  }

  destroy() {
    this.plotHost.querySelector(".u-over")?.removeEventListener("dblclick", this.handleDoubleClick);
    this.plotHost.querySelector(".u-over")?.removeEventListener("click", this.handleClick);
    this.plot?.destroy();
    this.root.__plot = null;
    this.root.remove();
  }

  resize(width) {
    this.width = width ?? this.measurePlotWidth();
    if (this.plot) {
      this.plot.setSize({ width: this.width, height: PLOT_HEIGHT });
      this.updatePinnedMarker();
    }
  }

  setZoomRange(range) {
    if (!this.plot || !range) {
      return;
    }
    this.plot.setScale("x", range);
    this.updatePinnedMarker();
  }

  setPinnedX(pinnedX) {
    this.pinnedX = Number.isFinite(pinnedX) ? pinnedX : null;
    this.updatePinnedMarker();
  }

  setMoveState({ canMoveUp, canMoveDown }) {
    this.moveUpButton.disabled = !canMoveUp;
    this.moveDownButton.disabled = !canMoveDown;
  }

  measurePlotWidth() {
    const hostWidth = Math.floor(this.plotHost.getBoundingClientRect().width);
    return Math.max(320, hostWidth - 2);
  }

  isSeriesVisible(seriesKey) {
    return !this.hiddenSeriesKeys.has(seriesKey);
  }

  toggleSeriesVisibility(seriesKey) {
    if (!this.plot || this.model.series.length <= 1) {
      return;
    }

    const seriesIndex = this.model.series.findIndex((seriesItem) => seriesItem.key === seriesKey);
    if (seriesIndex < 0) {
      return;
    }

    const nextVisible = !this.isSeriesVisible(seriesKey);
    if (nextVisible) {
      this.hiddenSeriesKeys.delete(seriesKey);
    } else {
      this.hiddenSeriesKeys.add(seriesKey);
    }

    this.plot.setSeries(seriesIndex + 1, { show: nextVisible });
    this.updateValuePanel(this.plot.posToVal(this.plot.cursor.left ?? 0, "x"));
  }

  applySeriesVisibility() {
    if (!this.plot) {
      return;
    }

    for (const [index, seriesItem] of this.model.series.entries()) {
      this.plot.setSeries(index + 1, { show: this.isSeriesVisible(seriesItem.key) }, false);
    }
  }

  render(model, lapContext, zoomRange) {
    this.model = model;

    if (this.plot) {
      this.plot.destroy();
    }

    this.plotHost.textContent = "";
    this.plotHost.append(this.pinnedLine);
    this.width = this.measurePlotWidth();
    const options = {
      width: this.width,
      height: PLOT_HEIGHT,
      padding: [4, 4, 2, 2],
      focus: { prox: 32 },
      legend: { show: false },
      scales: {
        x: {
          time: false,
        },
        y: {
          auto: false,
          range: model.yRange,
        },
      },
      axes: [
        {
          size: 24,
          stroke: AXIS_COLOR,
          values: (u, splits) => splits.map((value) => value.toFixed(0)),
          grid: { show: true, stroke: GRID_COLOR },
          ticks: { show: false, stroke: AXIS_COLOR },
        },
        {
          size: 34,
          stroke: AXIS_COLOR,
          values: (u, splits) =>
            splits.map((value) => {
              if (Math.abs(value) >= 100) {
                return value.toFixed(0);
              }
              if (Math.abs(value) >= 10) {
                return value.toFixed(1);
              }
              return value.toFixed(3).replace(/\.?0+$/, "");
            }),
          grid: { show: true, stroke: GRID_COLOR },
          ticks: { show: false, stroke: AXIS_COLOR },
        },
      ],
      series: createSeriesOptions(model),
      cursor: {
        y: false,
        x: true,
        drag: {
          x: true,
          y: false,
          setScale: false,
        },
        points: {
          show: false,
        },
      },
      select: {
        show: true,
        over: true,
      },
      sync: {
        key: SYNC_KEY,
      },
      hooks: {
        draw: [
          () => {
            this.updatePinnedMarker();
          },
        ],
        setSelect: [
          (u) => {
            if (this.isClearingSelection || u.select.width < 16) {
              return;
            }

            const min = u.posToVal(u.select.left, "x");
            const max = u.posToVal(u.select.left + u.select.width, "x");
            this.onZoomRangeChange({ min, max });
            this.clearSelection();
          },
        ],
        setCursor: [
          (u) => {
            if (u.cursor.left == null || u.cursor.left < 0) {
              return;
            }

            const xValue = u.posToVal(u.cursor.left, "x");
            this.onCursorChange(xValue);
          },
        ],
      },
    };

    this.plot = new uPlot(options, model.renderData, this.plotHost);
    this.root.__plot = this.plot;
    this.plotHost.querySelector(".u-over")?.addEventListener("dblclick", this.handleDoubleClick);
    this.plotHost.querySelector(".u-over")?.addEventListener("click", this.handleClick);
    this.applySeriesVisibility();
    this.setZoomRange(zoomRange);
    this.updatePinnedMarker();
    this.updateValuePanel(0);
  }

  clearSelection() {
    if (!this.plot) {
      return;
    }
    this.isClearingSelection = true;
    this.plot.setSelect({ left: 0, width: 0, top: 0, height: 0 }, false);
    queueMicrotask(() => {
      this.isClearingSelection = false;
    });
  }

  updatePinnedMarker() {
    if (!this.plot || this.pinnedX == null) {
      this.pinnedLine.classList.remove("visible");
      return;
    }

    const { min, max } = this.plot.scales.x;
    if (min == null || max == null || this.pinnedX < min || this.pinnedX > max) {
      this.pinnedLine.classList.remove("visible");
      return;
    }

    const plotOffsetLeft = this.plot.over.offsetLeft;
    const plotOffsetTop = this.plot.over.offsetTop;
    const plotHeight = this.plot.over.clientHeight;
    const relativeLeft = this.plot.valToPos(this.pinnedX, "x");

    this.pinnedLine.style.left = `${plotOffsetLeft + relativeLeft}px`;
    this.pinnedLine.style.top = `${plotOffsetTop}px`;
    this.pinnedLine.style.height = `${plotHeight}px`;
    this.pinnedLine.classList.add("visible");
  }

  updateValuePanel(cursorX) {
    if (!this.model) {
      return;
    }

    const values = this.model.valuesAt(cursorX);
    this.valuePanel.textContent = "";

    for (const value of values) {
      const chip = document.createElement(this.model.series.length > 1 ? "button" : "div");
      chip.className = "value-chip";
      if (this.model.series.length > 1) {
        chip.type = "button";
        chip.addEventListener("click", () => this.toggleSeriesVisibility(value.key));
      }

      const isVisible = this.isSeriesVisible(value.key);
      chip.classList.toggle("series-hidden", !isVisible);

      const label = document.createElement("span");
      label.className = "value-chip-label";
      label.textContent = this.model.series.length > 1 ? value.label : "Value";

      const number = document.createElement("span");
      number.className = "value-chip-number";
      number.style.color = isVisible ? value.color : "#7d7f83";
      number.textContent = value.formatted;

      chip.append(label, number);
      this.valuePanel.append(chip);
    }
  }
}
