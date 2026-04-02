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
  constructor({ definition, container, onRemove, onCursorChange }) {
    this.definition = definition;
    this.container = container;
    this.onRemove = onRemove;
    this.onCursorChange = onCursorChange;
    this.plot = null;
    this.model = null;
    this.width = 0;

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

    const removeButton = document.createElement("button");
    removeButton.className = "remove-button";
    removeButton.type = "button";
    removeButton.textContent = "×";
    removeButton.addEventListener("click", () => this.onRemove(this.definition.name));

    header.append(titleBlock, removeButton);

    const body = document.createElement("div");
    body.className = "chart-card-body";

    this.plotHost = document.createElement("div");
    this.plotHost.className = "chart-frame";

    this.valuePanel = document.createElement("div");
    this.valuePanel.className = "chart-values";

    body.append(this.plotHost, this.valuePanel);
    this.root.append(header, body);
    this.container.append(this.root);
  }

  destroy() {
    this.plot?.destroy();
    this.root.remove();
  }

  resize(width) {
    this.width = width ?? this.measurePlotWidth();
    if (this.plot) {
      this.plot.setSize({ width: this.width, height: PLOT_HEIGHT });
    }
  }

  measurePlotWidth() {
    const hostWidth = Math.floor(this.plotHost.getBoundingClientRect().width);
    return Math.max(320, hostWidth - 4);
  }

  render(model, lapContext) {
    this.model = model;

    if (this.plot) {
      this.plot.destroy();
    }

    this.plotHost.textContent = "";
    this.width = this.measurePlotWidth();
    const options = {
      width: this.width,
      height: PLOT_HEIGHT,
      padding: [4, 4, 2, 2],
      focus: { prox: 32 },
      select: { show: false },
      legend: { show: false },
      scales: {
        x: {
          time: false,
          range: [0, lapContext.lapDistance.length],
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
          size: 42,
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
          x: false,
          y: false,
          setScale: false,
        },
        points: {
          show: false,
        },
      },
      sync: {
        key: SYNC_KEY,
      },
      hooks: {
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
    this.updateValuePanel(0);
  }

  updateValuePanel(cursorX) {
    if (!this.model) {
      return;
    }

    const values = this.model.valuesAt(cursorX);
    this.valuePanel.textContent = "";

    for (const value of values) {
      const chip = document.createElement("div");
      chip.className = "value-chip";

      const label = document.createElement("span");
      label.className = "value-chip-label";
      label.textContent = this.model.series.length > 1 ? value.label : "Value";

      const number = document.createElement("span");
      number.className = "value-chip-number";
      number.style.color = value.color;
      number.textContent = value.formatted;

      chip.append(label, number);
      this.valuePanel.append(chip);
    }
  }
}
