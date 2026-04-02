# LMU Telemetry Visualizer

Static browser app for exploring a Le Mans Ultimate telemetry DuckDB export one lap at a time.

## What it does

- loads a local `.duckdb` file directly in the browser with DuckDB-Wasm
- lets you select one lap at a time
- stacks one chart per selected channel
- keeps all charts horizontally aligned
- synchronizes the vertical cursor across charts
- shows the current value for each chart at the selected position

## Run locally

Because this app uses WebAssembly modules and web workers, serve it over HTTP instead of opening `index.html` via `file://`.

```bash
cd /Users/lamerman/work/lemansultimate
python3 -m http.server 8000
```

Then open:

```text
http://localhost:8000
```

## Notes

- This app has no backend.
- DuckDB files stay in the browser; they are not uploaded anywhere.
- The UI uses CDN-hosted browser modules for `@duckdb/duckdb-wasm` and `uPlot`, so internet access is currently required when loading the page.
- A bundled sample file can be loaded from `./data/Paul Ricard Circuit_P_2026-04-02T19_40_19Z.duckdb`.

## End-to-end smoke test

Playwright is installed into the local virtualenv in this workspace. The smoke test starts a temporary static server, opens Chromium headlessly, loads the bundled sample file, and checks that the default charts render.

```bash
cd /Users/lamerman/work/lemansultimate
.venv/bin/python /Users/lamerman/work/lemansultimate/tests/e2e_smoke.py
```

The script saves a screenshot to:

```text
/Users/lamerman/work/lemansultimate/tmp-e2e-smoke.png
```
