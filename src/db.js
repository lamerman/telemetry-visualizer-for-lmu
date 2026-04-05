import * as duckdb from "../vendor/duckdb/duckdb-browser.mjs";

const DB_ALIAS = "telemetry";
const VIRTUAL_FILE_NAME = "telemetry.duckdb";
const LOCAL_BUNDLES = {
  mvp: {
    mainModule: new URL("../vendor/duckdb/duckdb-mvp.wasm", import.meta.url).toString(),
    mainWorker: new URL("../vendor/duckdb/duckdb-browser-mvp.worker.js", import.meta.url).toString(),
  },
  eh: {
    mainModule: new URL("../vendor/duckdb/duckdb-eh.wasm", import.meta.url).toString(),
    mainWorker: new URL("../vendor/duckdb/duckdb-browser-eh.worker.js", import.meta.url).toString(),
  },
};

function quoteIdent(value) {
  return `"${String(value).replaceAll('"', '""')}"`;
}

function coerceValue(value) {
  if (typeof value === "bigint") {
    return Number(value);
  }

  if (Array.isArray(value)) {
    return value.map(coerceValue);
  }

  if (value && typeof value === "object") {
    if (typeof value.toJSON === "function") {
      return coerceValue(value.toJSON());
    }

    const next = {};
    for (const [key, nested] of Object.entries(value)) {
      next[key] = coerceValue(nested);
    }
    return next;
  }

  return value;
}

function tableToObjects(table) {
  return table.toArray().map((row) => {
    const plain = typeof row.toJSON === "function" ? row.toJSON() : row;
    return coerceValue(plain);
  });
}

export class TelemetryDatabase {
  constructor() {
    this.db = null;
    this.connection = null;
    this.cache = new Map();
  }

  async init() {
    if (this.db) {
      return;
    }

    const bundle = await duckdb.selectBundle(LOCAL_BUNDLES);
    const worker = new Worker(bundle.mainWorker);
    const logger = new duckdb.VoidLogger();
    const db = new duckdb.AsyncDuckDB(logger, worker);
    await db.instantiate(bundle.mainModule, bundle.pthreadWorker);

    this.db = db;
    this.connection = await db.connect();
  }

  async resetAttachment() {
    this.cache.clear();

    if (!this.connection) {
      return;
    }

    try {
      await this.connection.query(`DETACH ${quoteIdent(DB_ALIAS)}`);
    } catch {
      // Ignore detach failures when nothing is attached yet.
    }
  }

  async attachFileHandle(file) {
    await this.init();
    await this.resetAttachment();
    const buffer = new Uint8Array(await file.arrayBuffer());
    await this.db.registerFileBuffer(VIRTUAL_FILE_NAME, buffer);
    await this.connection.query(
      `ATTACH '${VIRTUAL_FILE_NAME}' AS ${quoteIdent(DB_ALIAS)} (READ_ONLY)`,
    );
  }

  async attachUrl(url) {
    await this.init();
    await this.resetAttachment();

    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`Failed to fetch sample DuckDB file (${response.status})`);
    }

    const buffer = new Uint8Array(await response.arrayBuffer());
    await this.db.registerFileBuffer(VIRTUAL_FILE_NAME, buffer);
    await this.connection.query(
      `ATTACH '${VIRTUAL_FILE_NAME}' AS ${quoteIdent(DB_ALIAS)} (READ_ONLY)`,
    );
  }

  qualifiedTable(tableName) {
    return `${quoteIdent(DB_ALIAS)}.${quoteIdent("main")}.${quoteIdent(tableName)}`;
  }

  async queryRows(sql) {
    await this.init();
    const table = await this.connection.query(sql);
    return tableToObjects(table);
  }

  async getOverview() {
    const [tables, metadataRows, channelRows, eventRows, lapRows, gpsRows] = await Promise.all([
      this.queryRows("SHOW ALL TABLES"),
      this.queryRows(`SELECT key, value FROM ${this.qualifiedTable("metadata")} ORDER BY key`),
      this.queryRows(
        `SELECT channelName, frequency, unit FROM ${this.qualifiedTable(
          "channelsList",
        )} ORDER BY channelName`,
      ),
      this.queryRows(
        `SELECT eventName, unit FROM ${this.qualifiedTable("eventsList")} ORDER BY eventName`,
      ),
      this.queryRows(`SELECT ts, value FROM ${this.qualifiedTable("Lap")} ORDER BY ts`),
      this.queryRows(
        `SELECT MIN(value) AS start_ts, MAX(value) AS end_ts, COUNT(*) AS sample_count FROM ${this.qualifiedTable(
          "GPS Time",
        )}`,
      ),
    ]);

    const tableInfo = new Map();
    for (const table of tables) {
      if (table.database === DB_ALIAS && table.schema === "main") {
        tableInfo.set(table.name, {
          name: table.name,
          columnNames: table.column_names,
          columnTypes: table.column_types,
        });
      }
    }

    const metadata = Object.fromEntries(metadataRows.map((row) => [row.key, row.value]));
    const recording = gpsRows[0];
    const channelDefs = channelRows.map((row) =>
      this.buildDefinition(row.channelName, row.frequency, row.unit, tableInfo.get(row.channelName)),
    );
    const eventDefs = eventRows.map((row) =>
      this.buildDefinition(row.eventName, null, row.unit, tableInfo.get(row.eventName)),
    );

    return {
      metadata,
      channelDefs,
      eventDefs,
      tableInfo,
      lapRows,
      recording,
    };
  }

  buildDefinition(name, frequency, unit, tableInfo) {
    const columnNames = tableInfo?.columnNames ?? [];
    const columnTypes = tableInfo?.columnTypes ?? [];
    const hasTimestamp = columnNames.includes("ts");
    const valueColumns = columnNames.filter((column) => column !== "ts");
    const subchannels =
      valueColumns.length === 4
        ? [
            { key: valueColumns[0], label: "FL" },
            { key: valueColumns[1], label: "FR" },
            { key: valueColumns[2], label: "RL" },
            { key: valueColumns[3], label: "RR" },
          ]
        : valueColumns.map((column) => ({ key: column, label: "Value" }));

    return {
      name,
      frequency,
      unit: unit || "",
      hasTimestamp,
      valueColumns,
      columnNames,
      columnTypes,
      subchannels,
      isMultiValue: valueColumns.length > 1,
      chartMode: hasTimestamp ? "event" : "sampled",
      sourceKind: hasTimestamp ? "event" : "channel",
    };
  }

  async getTableRows(tableName) {
    if (this.cache.has(tableName)) {
      return this.cache.get(tableName);
    }

    const rows = await this.queryRows(`SELECT * FROM ${this.qualifiedTable(tableName)}`);
    this.cache.set(tableName, rows);
    return rows;
  }
}
