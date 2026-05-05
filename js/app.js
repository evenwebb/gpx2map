// GPX Travel Map Application

import {
    parseGPX,
    segmentStats,
    formatDistance,
    formatDuration,
    simplifySegments,
    PERF_POINT_WARN,
    PERF_POINT_SIMPLIFY_TARGET,
} from './gpx.js';

/** Resolve GPX assets relative to this module so project Pages subpaths (/repo/) work even without a trailing slash on the page URL. */
const MANIFEST_URL = new URL('../gpx/manifest.json', import.meta.url);

function gpxFileUrl(filename) {
    const seg = String(filename).replace(/\\/g, '/').split('/').pop() || '';
    if (!seg || seg === '.' || seg === '..') {
        throw new Error('Invalid GPX filename in manifest');
    }
    return new URL(`../gpx/${encodeURIComponent(seg)}`, import.meta.url);
}

class GPXTravelMap {
    constructor() {
        this.map = null;
        this.tracks = [];
        this.heatmapLayer = null;
        this.allCoordinates = [];
        this.currentView = 'path';
        this.currentMapStyle = 'standard';
        this.gpxFiles = [];
        this.colors = ['#e74c3c', '#3498db', '#2ecc71', '#f39c12', '#9b59b6', '#1abc9c', '#e67e22'];
        this.tileLayers = {};
        this.showPerfWarning = false;
        this.loadErrors = [];
        this.selectedYear = 'all';

        this.init();
    }

    locations = {
        world: [20, 0, 2],
        europe: [50, 10, 4],
        uk: [54.5, -3, 6],
        england: [52.5, -1.5, 7],
        scotland: [56.5, -4, 7],
        wales: [52.3, -3.7, 8],
        cornwall: [50.4, -4.9, 9],
    };

    async init() {
        this.initFileProtocolBanner();
        this.initLayoutDefaults();
        this.loadSettings();
        this.initMap();
        this.setupEventListeners();
        await this.loadGPXFiles();
    }

    initFileProtocolBanner() {
        const banner = document.getElementById('fileProtocolBanner');
        if (!banner) return;
        if (window.location.protocol === 'file:') {
            banner.hidden = false;
        }
    }

    initLayoutDefaults() {
        const controls = document.getElementById('controls');
        if (!controls) return;
        const narrow = window.matchMedia('(max-width: 768px)').matches;
        if (narrow) {
            controls.classList.add('collapsed');
            this.setMenuExpanded(false);
        } else {
            controls.classList.remove('collapsed');
            this.setMenuExpanded(true);
        }
    }

    initMap() {
        this.map = L.map('map').setView([54.5, -3], 6);

        this.tileLayers.standard = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
            attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
            maxZoom: 19,
        });

        this.tileLayers.bw = L.tileLayer('https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png', {
            attribution:
                '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>',
            maxZoom: 20,
            subdomains: 'abcd',
        });

        this.tileLayers.satellite = L.tileLayer(
            'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
            {
                attribution: '&copy; <a href="https://www.esri.com/">Esri</a>, Maxar, Earthstar Geographics, and the GIS User Community',
                maxZoom: 19,
            }
        );

        this.tileLayers.standard.addTo(this.map);
        L.control.scale().addTo(this.map);
    }

    setupEventListeners() {
        const menuToggle = document.getElementById('menuToggle');
        menuToggle.addEventListener('click', () => {
            this.toggleMenu();
        });

        document.getElementById('pathView').addEventListener('click', () => {
            this.switchView('path');
        });

        document.getElementById('heatmapView').addEventListener('click', () => {
            this.switchView('heatmap');
        });

        document.querySelectorAll('.map-style-btn').forEach(btn => {
            btn.addEventListener('click', e => {
                const style = e.currentTarget.dataset.style;
                this.switchMapStyle(style);
            });
        });

        document.querySelectorAll('.location-btn').forEach(btn => {
            btn.addEventListener('click', e => {
                const location = e.currentTarget.dataset.location;
                this.zoomToLocation(location);
            });
        });

        document.getElementById('toggleTracks').addEventListener('change', e => {
            this.toggleAllTracks(e.target.checked);
        });

        const yearFilter = document.getElementById('yearFilter');
        if (yearFilter) {
            yearFilter.addEventListener('change', () => {
                this.selectedYear = yearFilter.value;
                this.applyVisibility();
                this.saveSettings();
            });
        }
    }

    setMenuExpanded(expanded) {
        const menuToggle = document.getElementById('menuToggle');
        if (menuToggle) {
            menuToggle.setAttribute('aria-expanded', expanded ? 'true' : 'false');
        }
    }

    toggleMenu() {
        const controls = document.getElementById('controls');
        const collapsed = controls.classList.toggle('collapsed');
        this.setMenuExpanded(!collapsed);
    }

    async loadGPXFiles() {
        this.loadErrors = [];
        this.tracks = [];
        this.allCoordinates = [];
        this.showPerfWarning = false;

        try {
            const response = await fetch(MANIFEST_URL).catch(() => null);

            if (!response || !response.ok) {
                this.updateStats('No GPX files loaded. See README for setup instructions.');
                this.renderTrackList();
                this.updateYearFilter([]);
                return;
            }

            const manifest = await response.json();
            this.gpxFiles = manifest.files;

            for (const filename of this.gpxFiles) {
                let result;
                try {
                    result = await this.loadGPXFile(gpxFileUrl(filename), filename);
                } catch (e) {
                    result = {
                        ok: false,
                        name: String(filename),
                        message: e instanceof Error ? e.message : 'Invalid file entry',
                    };
                }
                if (!result.ok) {
                    this.loadErrors.push(`${result.name}: ${result.message}`);
                }
            }

            const trackWord = this.tracks.length === 1 ? 'track' : 'tracks';
            const pointWord = this.allCoordinates.length === 1 ? 'point' : 'points';
            let statsLine = `Loaded ${this.tracks.length} ${trackWord} with ${this.allCoordinates.length.toLocaleString()} ${pointWord}`;
            if (this.loadErrors.length > 0) {
                statsLine += `. Failed (${this.loadErrors.length}): ${this.loadErrors.join('; ')}`;
            }
            this.updateStats(statsLine);

            this.updateExtraStats();
            this.updateYearFilter(this.collectYears());
            this.renderTrackList();
            this.applySettings();
            this.applyVisibility();
            this.fitAllTracks();
            this.setPerfBanner();
        } catch (error) {
            console.error('Error loading GPX files:', error);
            this.updateStats('Error loading GPX files. Check console for details.');
        }
    }

    /**
     * @param {URL|string} url
     * @param {string} [label] manifest filename for display and errors
     * @returns {Promise<{ ok: boolean, name: string, message?: string }>}
     */
    async loadGPXFile(url, label) {
        const href = typeof url === 'string' ? url : url.href;
        const name =
            label ||
            decodeURIComponent(new URL(href).pathname.split('/').filter(Boolean).pop() || '') ||
            'track';
        try {
            const response = await fetch(href);
            if (!response.ok) {
                return { ok: false, name, message: `HTTP ${response.status}` };
            }
            const gpxText = await response.text();
            const parsed = parseGPX(gpxText);
            if (parsed.error) {
                return { ok: false, name, message: parsed.error };
            }

            let segments = parsed.segments;
            const pointCount = segments.reduce((n, s) => n + s.length, 0);
            if (pointCount > PERF_POINT_WARN) {
                this.showPerfWarning = true;
            }
            if (pointCount > PERF_POINT_SIMPLIFY_TARGET) {
                segments = simplifySegments(segments, PERF_POINT_SIMPLIFY_TARGET);
            }

            if (segments.length === 0 && parsed.waypoints.length === 0) {
                return { ok: false, name, message: 'No track, route, or waypoint data' };
            }

            const color = this.colors[this.tracks.length % this.colors.length];
            const stats = segmentStats(segments);
            const years = new Set();
            if (stats.timeStart != null) {
                years.add(new Date(stats.timeStart).getFullYear());
            }
            if (stats.timeEnd != null) {
                years.add(new Date(stats.timeEnd).getFullYear());
            }
            for (const seg of segments) {
                for (const p of seg) {
                    if (p.time != null) years.add(new Date(p.time).getFullYear());
                }
            }

            const trackLayer = this.createTrackLayer(segments, color, name, stats);
            const waypointLayer = this.createWaypointLayer(parsed.waypoints, color, name);

            const flat = [];
            for (const seg of segments) {
                for (const p of seg) {
                    flat.push([p.lat, p.lng]);
                }
            }
            this.allCoordinates.push(...flat);
            const waypointCoords = parsed.waypoints.map(w => [w.lat, w.lng]);
            this.allCoordinates.push(...waypointCoords);

            const entry = {
                id: `t-${this.tracks.length}`,
                label: name,
                sourcePath: href,
                color,
                trackLayer,
                waypointLayer,
                segments,
                waypointCoords,
                stats,
                years,
                userVisible: true,
            };
            this.tracks.push(entry);

            return { ok: true, name };
        } catch (error) {
            console.error(`Error loading ${filepath}:`, error);
            return { ok: false, name, message: error instanceof Error ? error.message : 'Unknown error' };
        }
    }

    /**
     * @param {Array<Array<{ lat: number, lng: number, time: number | null }>>} segments
     * @param {string} color
     * @param {string} filepath
     * @param {{ meters: number, timeStart: number | null, timeEnd: number | null }} stats
     */
    createTrackLayer(segments, color, trackName, stats) {
        const layerGroup = L.layerGroup();

        segments.forEach((segmentCoords, index) => {
            if (segmentCoords.length === 0) return;
            const latlngs = segmentCoords.map(p => [p.lat, p.lng]);
            const polyline = L.polyline(latlngs, {
                color,
                weight: 3,
                opacity: 0.8,
                smoothFactor: 1,
            });

            const timeHint =
                stats.timeStart != null && stats.timeEnd != null
                    ? `<br><strong>Time span:</strong> ${new Date(stats.timeStart).toLocaleString()} → ${new Date(
                          stats.timeEnd
                      ).toLocaleString()}`
                    : '';

            polyline.bindPopup(`
                    <strong>Track:</strong> ${trackName}<br>
                    <strong>Segment:</strong> ${index + 1} of ${segments.length}<br>
                    <strong>Points:</strong> ${segmentCoords.length}<br>
                    <strong>Length (approx):</strong> ${formatDistance(stats.meters)}${timeHint}
                `);

            layerGroup.addLayer(polyline);
        });

        layerGroup.addTo(this.map);
        return layerGroup;
    }

    /**
     * @param {Array<{ lat: number, lng: number, name: string, ele: string }>} waypoints
     * @param {string} color
     * @param {string} shortName
     */
    createWaypointLayer(waypoints, color, shortName) {
        const g = L.layerGroup();
        if (!waypoints.length) return g;

        waypoints.forEach(w => {
            const title = w.name || 'Waypoint';
            const ele = w.ele ? `<br><strong>Ele:</strong> ${w.ele}` : '';
            const m = L.circleMarker([w.lat, w.lng], {
                radius: 6,
                color,
                weight: 2,
                fillColor: '#fff',
                fillOpacity: 0.9,
            });
            m.bindPopup(`<strong>${title}</strong><br><small>${shortName}</small>${ele}`);
            g.addLayer(m);
        });
        g.addTo(this.map);
        return g;
    }

    collectYears() {
        const ys = new Set();
        for (const t of this.tracks) {
            t.years.forEach(y => ys.add(y));
        }
        return Array.from(ys).sort((a, b) => b - a);
    }

    updateYearFilter(years) {
        const sel = document.getElementById('yearFilter');
        if (!sel) return;
        const keep = this.selectedYear;
        sel.innerHTML = '';
        const all = document.createElement('option');
        all.value = 'all';
        all.textContent = 'All years';
        sel.appendChild(all);
        for (const y of years) {
            const o = document.createElement('option');
            o.value = String(y);
            o.textContent = String(y);
            sel.appendChild(o);
        }
        sel.disabled = years.length === 0;
        sel.value = [...sel.options].some(o => o.value === keep) ? keep : 'all';
        this.selectedYear = sel.value;
    }

    renderTrackList() {
        const list = document.getElementById('trackList');
        if (!list) return;
        list.innerHTML = '';
        this.tracks.forEach((t, i) => {
            const li = document.createElement('li');
            li.className = 'track-list-item';
            const cb = document.createElement('input');
            cb.type = 'checkbox';
            cb.checked = t.userVisible;
            cb.id = t.id;
            cb.addEventListener('change', () => {
                t.userVisible = cb.checked;
                this.applyVisibility();
                this.saveSettings();
            });
            const label = document.createElement('label');
            label.htmlFor = t.id;
            const swatch = document.createElement('span');
            swatch.className = 'track-swatch';
            swatch.style.background = t.color;
            label.appendChild(swatch);
            label.appendChild(document.createTextNode(` ${t.label}`));
            li.appendChild(cb);
            li.appendChild(label);
            const meta = document.createElement('div');
            meta.className = 'track-meta';
            meta.textContent = `${formatDistance(t.stats.meters)} · ${formatDuration(
                t.stats.timeStart != null && t.stats.timeEnd != null ? t.stats.timeEnd - t.stats.timeStart : null
            )}`;
            li.appendChild(meta);
            list.appendChild(li);
        });
    }

    updateExtraStats() {
        const el = document.getElementById('extraStats');
        if (!el) return;
        let m = 0;
        let tMin = null;
        let tMax = null;
        for (const t of this.tracks) {
            m += t.stats.meters;
            if (t.stats.timeStart != null) {
                tMin = tMin == null ? t.stats.timeStart : Math.min(tMin, t.stats.timeStart);
            }
            if (t.stats.timeEnd != null) {
                tMax = tMax == null ? t.stats.timeEnd : Math.max(tMax, t.stats.timeEnd);
            }
        }
        if (this.tracks.length === 0) {
            el.textContent = '';
            return;
        }
        const span =
            tMin != null && tMax != null
                ? `${formatDistance(m)} total · span ${formatDuration(tMax - tMin)}`
                : `${formatDistance(m)} total`;
        el.textContent = span;
    }

    yearMatchesTrack(track) {
        if (this.selectedYear === 'all') return true;
        const y = Number(this.selectedYear);
        return track.years.has(y);
    }

    applyVisibility() {
        const masterOn = document.getElementById('toggleTracks').checked;

        this.tracks.forEach(t => {
            const show = masterOn && t.userVisible && this.yearMatchesTrack(t);
            if (this.currentView === 'path') {
                if (show) {
                    if (!this.map.hasLayer(t.trackLayer)) this.map.addLayer(t.trackLayer);
                    if (t.waypointCoords.length > 0 && !this.map.hasLayer(t.waypointLayer)) {
                        this.map.addLayer(t.waypointLayer);
                    }
                } else {
                    if (this.map.hasLayer(t.trackLayer)) this.map.removeLayer(t.trackLayer);
                    if (this.map.hasLayer(t.waypointLayer)) this.map.removeLayer(t.waypointLayer);
                }
            } else {
                if (this.map.hasLayer(t.trackLayer)) this.map.removeLayer(t.trackLayer);
                if (this.map.hasLayer(t.waypointLayer)) this.map.removeLayer(t.waypointLayer);
            }
        });

        this.rebuildHeatmap();
    }

    rebuildHeatmap() {
        if (this.heatmapLayer && this.map.hasLayer(this.heatmapLayer)) {
            this.map.removeLayer(this.heatmapLayer);
        }
        this.heatmapLayer = null;
        this.createHeatmapLayer();
        if (this.currentView === 'heatmap' && this.heatmapLayer) {
            this.map.addLayer(this.heatmapLayer);
        }
    }

    collectHeatCoordinates() {
        const masterOn = document.getElementById('toggleTracks').checked;
        const coords = [];
        for (const t of this.tracks) {
            const show = masterOn && t.userVisible && this.yearMatchesTrack(t);
            if (!show) continue;
            for (const seg of t.segments) {
                for (const p of seg) {
                    coords.push([p.lat, p.lng]);
                }
            }
            for (const c of t.waypointCoords) {
                coords.push(c);
            }
        }
        return coords;
    }

    createHeatmapLayer() {
        const coords = this.collectHeatCoordinates();
        if (coords.length === 0) return;

        const heatData = coords.map(c => [...c, 0.5]);
        this.heatmapLayer = L.heatLayer(heatData, {
            radius: 15,
            blur: 20,
            maxZoom: 13,
            max: 1.0,
            gradient: {
                0.0: 'blue',
                0.5: 'lime',
                0.7: 'yellow',
                1.0: 'red',
            },
        });
    }

    fitAllTracks() {
        if (!this.map || this.allCoordinates.length === 0) return;
        const b = L.latLngBounds(this.allCoordinates);
        if (b.isValid()) {
            this.map.fitBounds(b, { padding: [40, 40], maxZoom: 14 });
        }
    }

    setPerfBanner() {
        const el = document.getElementById('perfWarningBanner');
        if (!el) return;
        el.hidden = !this.showPerfWarning;
    }

    switchView(viewType, save = true) {
        this.currentView = viewType;

        const pathBtn = document.getElementById('pathView');
        const heatBtn = document.getElementById('heatmapView');
        pathBtn.classList.toggle('active', viewType === 'path');
        heatBtn.classList.toggle('active', viewType === 'heatmap');
        pathBtn.setAttribute('aria-pressed', viewType === 'path' ? 'true' : 'false');
        heatBtn.setAttribute('aria-pressed', viewType === 'heatmap' ? 'true' : 'false');

        this.applyVisibility();
        if (save) this.saveSettings();
    }

    switchMapStyle(style, save = true) {
        const current = this.tileLayers[this.currentMapStyle];
        if (current && this.map.hasLayer(current)) {
            this.map.removeLayer(current);
        }

        if (this.tileLayers[style]) {
            this.tileLayers[style].addTo(this.map);
            this.currentMapStyle = style;

            document.querySelectorAll('.map-style-btn').forEach(btn => {
                const on = btn.dataset.style === style;
                btn.classList.toggle('active', on);
                btn.setAttribute('aria-pressed', on ? 'true' : 'false');
            });

            if (save) this.saveSettings();
        }
    }

    zoomToLocation(locationKey) {
        const location = this.locations[locationKey];
        if (location) {
            this.map.setView([location[0], location[1]], location[2], {
                animate: true,
                duration: 1,
            });
        }
    }

    toggleAllTracks(show) {
        this.tracks.forEach(t => {
            t.userVisible = show;
            const cb = document.getElementById(t.id);
            if (cb) cb.checked = show;
        });
        this.applyVisibility();
        this.saveSettings();
    }

    updateStats(text) {
        document.getElementById('trackCount').textContent = text;
    }

    saveSettings() {
        const perTrack = {};
        this.tracks.forEach(t => {
            perTrack[t.label] = t.userVisible;
        });
        const settings = {
            viewMode: this.currentView,
            mapStyle: this.currentMapStyle,
            tracksVisible: document.getElementById('toggleTracks').checked,
            year: this.selectedYear,
            perTrack,
        };
        localStorage.setItem('gpxMapSettings', JSON.stringify(settings));
    }

    loadSettings() {
        const saved = localStorage.getItem('gpxMapSettings');
        if (saved) {
            try {
                this.savedSettings = JSON.parse(saved);
            } catch (error) {
                console.error('Error loading saved settings:', error);
            }
        }
    }

    applySettings() {
        if (!this.savedSettings) return;

        if (this.savedSettings.viewMode) {
            this.switchView(this.savedSettings.viewMode, false);
        }

        if (this.savedSettings.mapStyle) {
            this.switchMapStyle(this.savedSettings.mapStyle, false);
        }

        if (typeof this.savedSettings.tracksVisible !== 'undefined') {
            document.getElementById('toggleTracks').checked = this.savedSettings.tracksVisible;
        }

        if (this.savedSettings.year && document.getElementById('yearFilter')) {
            const sel = document.getElementById('yearFilter');
            const y = this.savedSettings.year;
            if ([...sel.options].some(o => o.value === y)) {
                sel.value = y;
                this.selectedYear = y;
            }
        }

        if (this.savedSettings.perTrack) {
            this.tracks.forEach(t => {
                if (Object.prototype.hasOwnProperty.call(this.savedSettings.perTrack, t.label)) {
                    t.userVisible = this.savedSettings.perTrack[t.label];
                }
            });
            this.tracks.forEach(t => {
                const cb = document.getElementById(t.id);
                if (cb) cb.checked = t.userVisible;
            });
        }

        this.applyVisibility();
    }
}

document.addEventListener('DOMContentLoaded', () => {
    new GPXTravelMap();
});
