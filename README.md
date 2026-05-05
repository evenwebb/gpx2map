<div align="center">

# GPX Travel Map

**Local-first static web app — load GPX files, draw tracks & waypoints on a map, optional heatmap.**

[![Node](https://img.shields.io/badge/node-%3E%3D18-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Pages](https://img.shields.io/badge/deploy-GitHub%20Pages-222?logo=github)](https://pages.github.com/)
[![Leaflet](https://img.shields.io/badge/maps-Leaflet-199900?logo=leaflet&logoColor=white)](https://leafletjs.com/)

[Quick start](#quick-start) · [Features](#features) · [GitHub Pages](#github-pages) · [GPX support](#gpx-support) · [Troubleshooting](#troubleshooting)

</div>

---

## Overview

GPX Travel Map runs entirely in the browser: your tracks stay on your machine (or your static host). Drop GPX files in `gpx/`, list them in `manifest.json`, serve the folder over HTTP, and open the app. No build step is required to use it; Node is optional for `npm start` and tests.

| | |
| --- | --- |
| **Type** | Static web app (HTML / CSS / JavaScript) |
| **Stack** | Leaflet 1.9, Leaflet.heat, OpenStreetMap & optional tile layers |
| **Privacy** | GPX data is fetched from your server or localhost, not uploaded to a backend |
| **Repo** | [github.com/steven/gpx2map](https://github.com/steven/gpx2map) *(update if your fork lives elsewhere)* |

> **Note:** Opening `index.html` via `file://` will not load GPX files — browsers block those requests. Use a local server or GitHub Pages (see below).

---

## Features

| Feature | Description |
| --- | --- |
| Paths & heatmap | Toggle polylines vs density heatmap; filters apply to both |
| Waypoints | `<wpt>` markers with name and elevation when present |
| Track sidebar | Per-file visibility, color, approximate length, time span |
| Year filter | Built from GPX `<time>` on points (when available) |
| Summary stats | Total distance and overall time span across loaded tracks |
| Large tracks | Warning over ~50k points; geometry decimated for smoother rendering |
| Resilient loads | HTTP errors, invalid XML, and bad manifest entries surface in the UI |
| Quick zoom | Presets: world, Europe, UK, England, Scotland, Wales, Cornwall |
| Map styles | OSM standard, CARTO light, Esri satellite *(network required)* |
| CDN hardening | Subresource Integrity on Leaflet and Leaflet.heat |
| GitHub Pages | Works on project URLs (`/repo/`) with or without a trailing slash |

---

## Prerequisites

- **Browser:** Any modern evergreen browser
- **Serving:** Any static HTTP server (or GitHub Pages)
- **Optional:** **Node 18+** for `npm start` and `npm test`

---

## Quick start

1. Clone the repository.
2. Add `.gpx` files under `gpx/` and reference them in `gpx/manifest.json`.
3. Serve the **project root** and open the site.

**Example `gpx/manifest.json`:**

```json
{
  "files": [
    "example-track-1.gpx",
    "example-track-2.gpx"
  ]
}
```

### npm (recommended)

```bash
npm install
npm start
```

Open [http://localhost:8000](http://localhost:8000).

### Python

```bash
python3 -m http.server 8000
```

Then open `http://localhost:8000`.

### Tests

```bash
npm test
```

Runs Node’s test runner on `js/gpx.js` (parsing, distance, simplification) with `jsdom` providing `DOMParser`.

---

## Using the app

- **Options** — Toggle the control strip (collapsed by default on small screens, open on wider viewports).
- **Filter by year** — Limits which tracks contribute to the map when timestamps exist.
- **Tracks list** — Per-file checkboxes; **Show all tracks** is the master switch.
- **Persistence** — View mode, map style, year, and visibility are saved in `localStorage`.

---

## GitHub Pages

A workflow lives at `.github/workflows/pages.yml` and publishes the repository root.

1. **Settings → Pages → Source:** choose **GitHub Actions**.
2. Push to `main` or `master`.

**Project sites** (`https://user.github.io/repo-name/`): a dynamic `<base href>` and GPX URLs resolved via `import.meta.url` keep CSS, scripts, and GPX loading correct even if visitors omit the trailing slash. A `.nojekyll` file avoids Jekyll processing if you later use branch-based publishing.

Replace the sample GPX files with your own and update `manifest.json`.

---

## Project layout

```
├── index.html
├── css/style.css
├── js/
│   ├── app.js          # UI, map, loading
│   └── gpx.js          # GPX parsing & geometry helpers
├── gpx/
│   ├── manifest.json
│   └── *.gpx
├── test/
│   └── parse-gpx.test.mjs
├── package.json
├── .github/workflows/pages.yml
├── .nojekyll
└── README.md
```

---

## GPX support

| Kind | Support |
| --- | --- |
| Tracks | `<trkseg>` / `<trkpt>`, or `<trkpt>` directly under `<trk>` |
| Routes | `<rtept>` when no track segments are present |
| Waypoints | `<wpt>` with optional `<name>` and `<ele>` |
| Namespaces | Elements matched by **local name** (GPX 1.1 with xmlns) |

Leaflet.heat does not publish a separate CSS bundle on npm; only the script is included.

---

## Exporting GPX (e.g. Google Location History)

1. Use [Google Takeout](https://takeout.google.com/) and export **Location History** (often JSON).
2. Convert to GPX with a trusted tool ([locationhistoryformat.com](https://locationhistoryformat.com/), `gpsbabel`, etc.).

---

## Customization

- **Presets & colors:** Edit the `locations` object in `js/app.js` and add matching `data-location` buttons in `index.html`; adjust `this.colors` for track colors.
- **Heatmap:** Tweak `L.heatLayer(...)` options in `createHeatmapLayer()` inside `js/app.js`.

---

## Dependencies

| Package | Role |
| --- | --- |
| [Leaflet](https://leafletjs.com/) | Map |
| [Leaflet.heat](https://github.com/Leaflet/Leaflet.heat) | Heatmap layer |
| [jsdom](https://github.com/jsdom/jsdom) | Dev-only, for tests |

Runtime map tiles come from third-party tile servers configured in `js/app.js` (network required).

---

## Security & privacy

- No API keys are required for the default setup.
- Subresource Integrity is set on CDN scripts and Leaflet CSS to reduce supply-chain risk.
- Data stays client-side; you control where the static files and GPX are hosted.

---

## Troubleshooting

<details>
<summary><strong>No GPX files loaded</strong></summary>

- Serve over `http://localhost/...` or HTTPS, not `file://`.
- Confirm `gpx/manifest.json` exists and lists filenames that are present in `gpx/`.

</details>

<details>
<summary><strong>“Failed (N):” in the header</strong></summary>

- One or more manifest entries returned HTTP errors or invalid GPX. Check the browser **Network** tab and console.

</details>

<details>
<summary><strong>Blank map or missing tiles</strong></summary>

- Ensure the device has internet access (raster tiles load from OSM / CARTO / Esri).

</details>

<details>
<summary><strong>Tests fail to run</strong></summary>

- Use Node 18+. Run `npm install` so `jsdom` is present.

</details>

---

## Contributing

Issues and PRs are welcome. Keep changes focused; match existing style in `js/` and avoid drive-by refactors.

---

## License

Free to use and modify for **personal use**.

---

## Credits

Built for tracking travels across Cornwall and beyond.

