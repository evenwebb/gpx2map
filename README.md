# GPX Travel Map

A local-first web app to visualize GPX tracks, routes, and waypoints on an interactive map. Paths, optional heatmap, per-track toggles, and a year filter (when timestamps exist in the GPX) all run in your browser.

## Features

- **Paths and heatmap** — Switch between polylines and a density heatmap (heatmap respects the same visibility and year filters as paths).
- **Waypoints** — `<wpt>` entries appear as circle markers with name and elevation when present.
- **Track sidebar** — Per-file visibility, color swatch, approximate length, and time span (from GPX `<time>` when available).
- **Year filter** — Dropdown populated from timestamps on track points; use **All years** to clear the filter.
- **Summary line** — Total distance across loaded tracks and overall time span when times are present.
- **Large files** — Over 50,000 points triggers an on-screen notice; polylines are decimated for display while keeping endpoints.
- **Robust loading** — HTTP errors, invalid XML, and missing files are reported in the header stats line.
- **Quick zoom** — Presets for world, Europe, UK, nations, and Cornwall.
- **Map styles** — Standard OSM, CARTO light, and Esri satellite (network required for tiles).
- **CDN safety** — Leaflet and Leaflet.heat are loaded with Subresource Integrity (`integrity` + `crossorigin`).

## Requirements

- A **local HTTP server** (browsers block `fetch()` for `gpx/` from `file://`). The app shows a banner if opened as a file URL.
- **Node 18+** if you run tests (`npm test`).

## Quick start

1. Add `.gpx` files under `gpx/` and list them in `gpx/manifest.json`.
2. Serve the project root over HTTP, then open the site in a browser.

### npm (recommended)

```bash
npm install
npm start
```

Then open [http://localhost:8000](http://localhost:8000).

### Python

```bash
python3 -m http.server 8000
```

### Tests

```bash
npm test
```

Runs Node’s built-in test runner against `js/gpx.js` (parsing, distance, simplification helpers) using `jsdom` for `DOMParser`.

## GitHub Pages

A workflow is included at `.github/workflows/pages.yml` that publishes the repository root as a static site.

1. In the repo **Settings → Pages**, set **Source** to **GitHub Actions** (not “Deploy from a branch” for this workflow).
2. Push to `main` or `master`. The site will include the sample `gpx/` files from this repo; replace them with your own and update `manifest.json` for your data.

**Project URL (`https://user.github.io/repo-name/`):** `index.html` injects a `<base href>` so CSS, scripts, and the module loader resolve correctly even when the browser lands on `/repo-name` without a trailing slash. GPX paths are resolved from `import.meta.url` for the same reason.

**Note:** GitHub Pages is still a normal HTTPS origin; it does not change the need for a valid `gpx/manifest.json` and files committed (or otherwise present) beside `index.html`. A `.nojekyll` file is included so GitHub does not treat the site as a Jekyll project if you ever switch to branch-based publishing.

## Using the app

- **Options** (header): Show or hide the control strip; on small screens the strip starts collapsed; on wider screens it starts open.
- **Filter by year:** Restrict which tracks contribute to the map (tracks are included if any of their points fall in that year).
- **Tracks list:** Toggle individual files; **Show all tracks** is the master switch.
- **Saved settings:** View mode, map style, master visibility, year, and per-track checkboxes are stored in `localStorage`.

## File structure

```
├── index.html
├── css/style.css
├── js/
│   ├── app.js      # Map UI and loading
│   └── gpx.js      # GPX parsing and geometry helpers (used by tests too)
├── gpx/
│   ├── manifest.json
│   └── *.gpx
├── test/
│   └── parse-gpx.test.mjs
├── package.json
├── .github/workflows/pages.yml
└── README.md
```

## GPX support notes

- Tracks: `<trkseg>` / `<trkpt>`, or `<trkpt>` directly under `<trk>` when there is no segment.
- Routes: `<rtept>` when there are no track segments.
- Waypoints: `<wpt>` with optional `<name>` and `<ele>`.
- Namespaced GPX 1.1 documents are handled by matching element **local names** (e.g. `trkpt`).
- **Leaflet.heat** does not ship a separate CSS file on npm; only the script is included.

## Exporting GPX from Google Location History

1. Use [Google Takeout](https://takeout.google.com/) and export **Location History** (often JSON).
2. Convert to GPX with a tool you trust (e.g. [locationhistoryformat.com](https://locationhistoryformat.com/) or `gpsbabel`).

## Customization

### Location presets and colors

Edit `js/app.js`: extend the `locations` map and add matching `<button type="button" class="btn location-btn" data-location="...">` entries in `index.html`. Adjust `this.colors` for track colors.

### Heatmap appearance

In `js/app.js`, change options passed to `L.heatLayer(...)` inside `createHeatmapLayer()`.

## Troubleshooting

- **No GPX files loaded:** Use `http://localhost/...`, not `file://`. Confirm `gpx/manifest.json` lists existing filenames.
- **Failed (N):** in the stats line means some manifest entries returned HTTP errors or invalid GPX; check the browser **Network** tab.
- **Blank map / tiles:** Check network access; standard tiles use OpenStreetMap and CARTO; satellite uses Esri.
- **Console errors:** Invalid XML or unexpected GPX variants may require inspecting the file in a text editor.

## Technologies

- [Leaflet 1.9](https://leafletjs.com/)
- [Leaflet.heat](https://github.com/Leaflet/Leaflet.heat)
- [OpenStreetMap](https://www.openstreetmap.org/) and other tile providers configured in `js/app.js`

## License

Free to use and modify for personal use.

## Credits

Built for tracking travels across Cornwall and beyond.
