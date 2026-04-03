# Telemetry Visualizer for LMU

Unofficial community project. Not affiliated with or endorsed by the game developers.

Static browser app for exploring an LMU telemetry DuckDB export one lap at a time.

## What it does

- loads a local `.duckdb` file directly in the browser with DuckDB-Wasm
- lets you select one lap at a time
- stacks one chart per selected channel
- keeps all charts horizontally aligned
- synchronizes the vertical cursor across charts
- shows the current value for each chart at the selected position
- lets you open your own local telemetry `.duckdb` file

## Hosted version
[https://lamerman.github.io/telemetry-visualizer-for-lmu/](https://lamerman.github.io/telemetry-visualizer-for-lmu/)

## Run locally

Because this app uses WebAssembly modules and web workers, serve it over HTTP instead of opening `index.html` via `file://`.

```bash
cd /Users/user/work/lemansultimate
python3 -m http.server 8000
```

Then open:

```text
http://localhost:8000
```

## Notes

- This app has no backend.
- DuckDB files stay in the browser; they are not uploaded anywhere.
- The UI uses CDN-hosted browser modules for stable `@duckdb/duckdb-wasm` and `uPlot`, so internet access is currently required when loading the page.
- Licensing details are listed in [`LICENSE`](./LICENSE) and [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md).
