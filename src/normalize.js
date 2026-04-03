const DEFAULT_COLORS = ["#90c74a", "#35b8c8", "#d9a441", "#f26b2d"];

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function nearestIndex(values, target) {
  let lo = 0;
  let hi = values.length - 1;

  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (values[mid] < target) {
      lo = mid + 1;
    } else if (values[mid] > target) {
      hi = mid - 1;
    } else {
      return mid;
    }
  }

  if (lo <= 0) {
    return 0;
  }

  if (lo >= values.length) {
    return values.length - 1;
  }

  return Math.abs(values[lo] - target) < Math.abs(values[lo - 1] - target) ? lo : lo - 1;
}

function formatDuration(seconds) {
  const totalMs = Math.round(seconds * 1000);
  const minutes = Math.floor(totalMs / 60000);
  const remainingSeconds = ((totalMs % 60000) / 1000).toFixed(3).padStart(6, "0");
  return `${minutes}:${remainingSeconds}`;
}

export function buildLapSummaries(lapRows, recording) {
  const laps = [];
  if (!lapRows.length) {
    return laps;
  }

  for (let index = 0; index < lapRows.length; index += 1) {
    const row = lapRows[index];
    const next = lapRows[index + 1];
    const endTs = next ? next.ts : recording.end_ts;
    laps.push({
      lapNumber: row.value,
      startTs: row.ts,
      endTs,
      duration: endTs - row.ts,
      label: `Lap ${row.value}`,
      description: `${formatDuration(endTs - row.ts)} (${(endTs - row.ts).toFixed(2)} s)`,
    });
  }

  return laps;
}

export function buildLapContext(overview, selectedLap, lapDistRows) {
  const lapDistanceFrequency =
    overview.channelDefs.find((channel) => channel.name === "Lap Dist")?.frequency ?? 10;
  const recordingStart = overview.recording.start_ts;

  const lapDistanceTimes = [];
  const lapDistanceValues = [];
  for (let index = 0; index < lapDistRows.length; index += 1) {
    const time = recordingStart + index / lapDistanceFrequency;
    if (time < selectedLap.startTs || time >= selectedLap.endTs) {
      continue;
    }

    lapDistanceTimes.push(time);
    lapDistanceValues.push(lapDistRows[index].value);
  }

  if (!lapDistanceTimes.length) {
    lapDistanceTimes.push(selectedLap.startTs, selectedLap.endTs);
    lapDistanceValues.push(0, selectedLap.duration);
  } else if (lapDistanceTimes[0] > selectedLap.startTs) {
    lapDistanceTimes.unshift(selectedLap.startTs);
    lapDistanceValues.unshift(lapDistanceValues[0]);
  }

  const lapLength = Math.max(...lapDistanceValues, 1);

  const distanceAtTime = (time) => {
    if (time <= lapDistanceTimes[0]) {
      return lapDistanceValues[0];
    }
    if (time >= lapDistanceTimes[lapDistanceTimes.length - 1]) {
      return lapDistanceValues[lapDistanceValues.length - 1];
    }

    let lo = 0;
    let hi = lapDistanceTimes.length - 1;
    while (lo <= hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (lapDistanceTimes[mid] < time) {
        lo = mid + 1;
      } else if (lapDistanceTimes[mid] > time) {
        hi = mid - 1;
      } else {
        return lapDistanceValues[mid];
      }
    }

    const right = lo;
    const left = Math.max(0, right - 1);
    const timeLeft = lapDistanceTimes[left];
    const timeRight = lapDistanceTimes[right];
    const valueLeft = lapDistanceValues[left];
    const valueRight = lapDistanceValues[right];
    const ratio = (time - timeLeft) / (timeRight - timeLeft);
    return valueLeft + (valueRight - valueLeft) * ratio;
  };

  return {
    ...selectedLap,
    recordingStart,
    lapDistance: {
      times: lapDistanceTimes,
      values: lapDistanceValues,
      length: lapLength,
    },
    distanceAtTime,
  };
}

export function buildTrackMapModel(overview, latitudeRows, longitudeRows, lapContext) {
  const latFrequency =
    overview.channelDefs.find((channel) => channel.name === "GPS Latitude")?.frequency ?? 10;
  const lonFrequency =
    overview.channelDefs.find((channel) => channel.name === "GPS Longitude")?.frequency ?? 10;
  const frequency = Math.min(latFrequency, lonFrequency) || latFrequency || lonFrequency || 10;
  const count = Math.min(latitudeRows.length, longitudeRows.length);
  const rawPoints = [];

  for (let index = 0; index < count; index += 1) {
    const time = lapContext.recordingStart + index / frequency;
    if (time < lapContext.startTs || time >= lapContext.endTs) {
      continue;
    }

    const latitude = latitudeRows[index]?.value;
    const longitude = longitudeRows[index]?.value;
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
      continue;
    }

    const distance = clamp(lapContext.distanceAtTime(time), 0, lapContext.lapDistance.length);
    rawPoints.push({ distance, latitude, longitude });
  }

  if (rawPoints.length < 2) {
    return null;
  }

  const points = rawPoints.filter((point, index) => {
    if (index === 0) {
      return true;
    }
    const previous = rawPoints[index - 1];
    return point.latitude !== previous.latitude || point.longitude !== previous.longitude;
  });

  const latitudes = points.map((point) => point.latitude);
  const longitudes = points.map((point) => point.longitude);
  const minLatitude = Math.min(...latitudes);
  const maxLatitude = Math.max(...latitudes);
  const minLongitude = Math.min(...longitudes);
  const maxLongitude = Math.max(...longitudes);

  const viewSize = 220;
  const padding = 18;
  const lonSpan = Math.max(maxLongitude - minLongitude, 1e-9);
  const latSpan = Math.max(maxLatitude - minLatitude, 1e-9);
  const scale = (viewSize - padding * 2) / Math.max(lonSpan, latSpan);
  const offsetX = (viewSize - lonSpan * scale) / 2;
  const offsetY = (viewSize - latSpan * scale) / 2;

  const projected = points.map((point) => ({
    distance: point.distance,
    x: offsetX + (point.longitude - minLongitude) * scale,
    y: offsetY + (maxLatitude - point.latitude) * scale,
  }));

  const pathData = projected
    .map((point, index) => `${index === 0 ? "M" : "L"}${point.x.toFixed(2)} ${point.y.toFixed(2)}`)
    .join(" ");
  const distances = projected.map((point) => point.distance);

  return {
    viewBox: `0 0 ${viewSize} ${viewSize}`,
    pathData,
    startPoint: projected[0],
    markerAtDistance(targetDistance) {
      return projected[nearestIndex(distances, targetDistance)];
    },
  };
}

function buildValueFormatter(unit) {
  return (value) => {
    if (value == null || Number.isNaN(value)) {
      return "n/a";
    }

    if (typeof value === "boolean") {
      return value ? "On" : "Off";
    }

    const rounded =
      Math.abs(value) >= 100 ? value.toFixed(1) : Math.abs(value) >= 10 ? value.toFixed(2) : value.toFixed(3);
    return unit ? `${rounded} ${unit}` : rounded;
  };
}

function interpolateLineValue(points, targetX) {
  if (!points.length) {
    return null;
  }

  if (targetX <= points[0].x) {
    return points[0].y;
  }

  if (targetX >= points[points.length - 1].x) {
    return points[points.length - 1].y;
  }

  let lo = 0;
  let hi = points.length - 1;
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (points[mid].x < targetX) {
      lo = mid + 1;
    } else if (points[mid].x > targetX) {
      hi = mid - 1;
    } else {
      return points[mid].y;
    }
  }

  const right = lo;
  const left = Math.max(0, right - 1);
  const leftPoint = points[left];
  const rightPoint = points[right];
  if (rightPoint.x === leftPoint.x) {
    return rightPoint.y;
  }

  const ratio = (targetX - leftPoint.x) / (rightPoint.x - leftPoint.x);
  return leftPoint.y + (rightPoint.y - leftPoint.y) * ratio;
}

function interpolateStepValue(changes, targetX) {
  if (!changes.length) {
    return null;
  }

  if (targetX <= changes[0].x) {
    return changes[0].y;
  }

  let current = changes[0].y;
  for (const point of changes) {
    if (point.x > targetX) {
      break;
    }
    current = point.y;
  }
  return current;
}

function buildStepRenderSeries(changes, lapLength) {
  if (!changes.length) {
    return { x: [0, lapLength], y: [null, null] };
  }

  const xValues = [0];
  const yValues = [changes[0].y];
  let currentValue = changes[0].y;

  for (const change of changes) {
    if (change.x > xValues[xValues.length - 1]) {
      xValues.push(change.x);
      yValues.push(currentValue);
    }
    xValues.push(change.x);
    yValues.push(change.y);
    currentValue = change.y;
  }

  if (xValues[xValues.length - 1] < lapLength) {
    xValues.push(lapLength);
    yValues.push(currentValue);
  }

  return { x: xValues, y: yValues };
}

function collapseTransientGearNeutral(changes) {
  if (changes.length < 3) {
    return changes;
  }

  const collapsed = [changes[0]];
  for (let index = 1; index < changes.length - 1; index += 1) {
    const previous = collapsed[collapsed.length - 1];
    const current = changes[index];
    const next = changes[index + 1];

    const isTransientNeutral =
      current.y === 0 &&
      previous.y > 0 &&
      next.y > 0 &&
      next.time - current.time <= 0.15;

    if (isTransientNeutral) {
      continue;
    }

    collapsed.push(current);
  }

  collapsed.push(changes[changes.length - 1]);
  return collapsed;
}

export function buildChartModel(definition, rows, lapContext) {
  const formatValue = buildValueFormatter(definition.unit);
  const series = definition.subchannels.map((subchannel, index) => ({
    key: subchannel.key,
    label: definition.isMultiValue ? subchannel.label : definition.name,
    color: DEFAULT_COLORS[index % DEFAULT_COLORS.length],
    rawPoints: [],
    renderX: [],
    renderY: [],
  }));

  if (definition.chartMode === "sampled") {
    const lapStart = lapContext.startTs;
    const lapEnd = lapContext.endTs;
    for (let index = 0; index < rows.length; index += 1) {
      const time = lapContext.recordingStart + index / definition.frequency;
      if (time < lapStart || time >= lapEnd) {
        continue;
      }

      const distance = clamp(lapContext.distanceAtTime(time), 0, lapContext.lapDistance.length);
      for (const seriesItem of series) {
        const value = rows[index][seriesItem.key];
        if (value == null) {
          continue;
        }
        seriesItem.rawPoints.push({ x: distance, y: value, time });
      }
    }

    for (const seriesItem of series) {
      seriesItem.renderX = seriesItem.rawPoints.map((point) => point.x);
      seriesItem.renderY = seriesItem.rawPoints.map((point) => point.y);
    }
  } else {
    const relevantRows = rows.filter((row) => row.ts < lapContext.endTs);
    for (const seriesItem of series) {
      const changes = [];
      let seed = null;
      for (const row of relevantRows) {
        if (row.ts < lapContext.startTs) {
          seed = row;
          continue;
        }
        const x = clamp(lapContext.distanceAtTime(row.ts), 0, lapContext.lapDistance.length);
        changes.push({ x, y: row[seriesItem.key], time: row.ts });
      }

      if (seed) {
        changes.unshift({ x: 0, y: seed[seriesItem.key], time: lapContext.startTs });
      } else if (changes.length) {
        changes.unshift({ x: 0, y: changes[0].y, time: lapContext.startTs });
      }

      const normalizedChanges =
        definition.name === "Gear" ? collapseTransientGearNeutral(changes) : changes;

      seriesItem.rawPoints = normalizedChanges;
      const render = buildStepRenderSeries(normalizedChanges, lapContext.lapDistance.length);
      seriesItem.renderX = render.x;
      seriesItem.renderY = render.y;
    }
  }

  let xData = [];
  if (definition.chartMode === "sampled") {
    xData = series[0]?.renderX ?? [];
  } else {
    xData = series[0]?.renderX ?? [0, lapContext.lapDistance.length];
  }

  const renderData = [xData, ...series.map((item) => item.renderY)];
  const valuesAt = (targetX) =>
    series.map((seriesItem) => ({
      label: seriesItem.label,
      color: seriesItem.color,
      value:
        definition.chartMode === "sampled"
          ? interpolateLineValue(seriesItem.rawPoints, targetX)
          : interpolateStepValue(seriesItem.rawPoints, targetX),
      formatted: formatValue(
        definition.chartMode === "sampled"
          ? interpolateLineValue(seriesItem.rawPoints, targetX)
          : interpolateStepValue(seriesItem.rawPoints, targetX),
      ),
    }));

  const yValues = series.flatMap((seriesItem) => seriesItem.rawPoints.map((point) => point.y));
  const minY = yValues.length ? Math.min(...yValues) : 0;
  const maxY = yValues.length ? Math.max(...yValues) : 1;
  const yPadding = minY === maxY ? Math.max(Math.abs(minY) * 0.2, 1) : (maxY - minY) * 0.08;

  return {
    definition,
    series,
    renderData,
    valuesAt,
    formatValue,
    unitLabel: definition.unit || "value",
    yRange: [minY - yPadding, maxY + yPadding],
  };
}

export function formatCursorDistance(value) {
  if (value == null || Number.isNaN(value)) {
    return "n/a";
  }
  return `${value.toFixed(1)} m`;
}

export function pickClosestLapDistance(lapContext, value) {
  const index = nearestIndex(lapContext.lapDistance.values, value);
  return lapContext.lapDistance.values[index];
}
