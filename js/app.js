// GPX Travel Map Application

import {
    parseGPX,
    segmentStats,
    formatDistanceWithUnit,
    formatSpeedWithUnit,
    formatElevationWithUnit,
    formatDuration,
    simplifySegments,
    parseElevationToMeters,
    PERF_POINT_WARN,
    PERF_POINT_SIMPLIFY_TARGET,
} from './gpx.js';

/** Resolve GPX assets relative to this module so project Pages subpaths (/repo/) work even without a trailing slash on the page URL. */
const MANIFEST_URL = new URL('../gpx/manifest.json', import.meta.url);
const LOCAL_UPLOAD_DB = 'gpx-travel-map';
const LOCAL_UPLOAD_STORE = 'uploadedTracks';
const LOCAL_UPLOAD_VERSION = 1;

function gpxFileUrl(filename) {
    const seg = String(filename).replace(/\\/g, '/').split('/').pop() || '';
    if (!seg || seg === '.' || seg === '..') {
        throw new Error('Invalid GPX filename in manifest');
    }
    return new URL(`../gpx/${encodeURIComponent(seg)}`, import.meta.url);
}

function storageKeyFromName(name) {
    return `upload:${String(name).trim().toLowerCase()}`;
}

function openUploadDb() {
    return new Promise((resolve, reject) => {
        const req = indexedDB.open(LOCAL_UPLOAD_DB, LOCAL_UPLOAD_VERSION);
        req.onerror = () => reject(req.error);
        req.onupgradeneeded = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains(LOCAL_UPLOAD_STORE)) {
                db.createObjectStore(LOCAL_UPLOAD_STORE, { keyPath: 'id' });
            }
        };
        req.onsuccess = () => resolve(req.result);
    });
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
        this.trackSearchQuery = '';
        this.activeDrawerTab = 'controls';
        this.focusedTrackId = null;
        this.dragCounter = 0;
        this.db = null;
        this.trackStyle = {
            lineWidth: 3,
            lineOpacity: 0.8,
            dashedRoutes: false,
            showWaypoints: true,
        };
        this.mapStyleLabels = {
            standard: 'Standard',
            bw: 'Monochrome',
            satellite: 'Satellite',
        };

        this.defaultPrefs = {
            speedUnit: 'kmh',
            distanceUnit: 'metric',
            elevationUnit: 'm',
            dateFormat: 'locale',
            reducedMotion: false,
            heatmapRadius: 15,
            heatmapBlur: 20,
            heatmapMaxZoom: 13,
            showScaleBar: true,
        };
        this.prefs = { ...this.defaultPrefs };
        this.scaleControl = null;
        this._scaleOnMap = false;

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
        await this.initPersistence();
        this.initMap();
        this.setupEventListeners();
        await this.loadGPXFiles();
        await this.restoreUploadedTracks();
    }

    initFileProtocolBanner() {
        const banner = document.getElementById('fileProtocolBanner');
        if (!banner) return;
        if (window.location.protocol === 'file:') {
            banner.hidden = false;
        }
    }

    initLayoutDefaults() {
        const drawer = document.getElementById('controlDrawer');
        if (!drawer) return;
        drawer.classList.add('collapsed');
        this.setMenuExpanded(false);
        this.syncDrawerTabHighlight();
    }

    async initPersistence() {
        if (!('indexedDB' in window)) return;
        try {
            this.db = await openUploadDb();
        } catch (error) {
            console.warn('IndexedDB unavailable for uploaded track persistence:', error);
        }
    }

    initMap() {
        this.map = L.map('map', {
            zoomControl: false,
        }).setView([54.5, -3], 6);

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
        L.control.zoom({ position: 'topright' }).addTo(this.map);
        this.scaleControl = L.control.scale({ position: 'bottomright' });
        if (this.prefs.showScaleBar) {
            this.scaleControl.addTo(this.map);
            this._scaleOnMap = true;
        } else {
            this._scaleOnMap = false;
        }
        window.setTimeout(() => this.map?.invalidateSize(), 0);
    }

    setupEventListeners() {
        const menuToggle = document.getElementById('menuToggle');
        if (menuToggle) {
            menuToggle.addEventListener('click', () => {
                this.toggleMenu();
            });
        }

        document.querySelectorAll('.drawer-tab').forEach(tab => {
            tab.addEventListener('click', e => {
                const key = e.currentTarget.dataset.tab;
                this.switchDrawerTab(key);
            });
        });

        this.setupSettingsDialog();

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

        document.querySelectorAll('.autofit-btn').forEach(btn => {
            btn.addEventListener('click', e => {
                const mode = e.currentTarget.dataset.fit;
                if (mode === 'visible') this.fitVisibleTracks();
                if (mode === 'focused') this.fitFocusedTrack();
                if (mode === 'uploaded') this.fitUploadedTracks();
            });
        });

        document.getElementById('toggleTracks').addEventListener('change', e => {
            this.toggleAllTracks(e.target.checked);
        });

        const lineWidth = document.getElementById('lineWidth');
        if (lineWidth) {
            lineWidth.addEventListener('input', () => {
                this.trackStyle.lineWidth = Number(lineWidth.value);
                this.updateStyleControlLabels();
                this.applyTrackStyles();
                this.saveSettings();
            });
        }

        const lineOpacity = document.getElementById('lineOpacity');
        if (lineOpacity) {
            lineOpacity.addEventListener('input', () => {
                this.trackStyle.lineOpacity = Number(lineOpacity.value);
                this.updateStyleControlLabels();
                this.applyTrackStyles();
                this.saveSettings();
            });
        }

        const dashedRoutes = document.getElementById('dashedRoutes');
        if (dashedRoutes) {
            dashedRoutes.addEventListener('change', () => {
                this.trackStyle.dashedRoutes = dashedRoutes.checked;
                this.applyTrackStyles();
                this.saveSettings();
            });
        }

        const showWaypoints = document.getElementById('showWaypoints');
        if (showWaypoints) {
            showWaypoints.addEventListener('change', () => {
                this.trackStyle.showWaypoints = showWaypoints.checked;
                this.applyVisibility();
                this.saveSettings();
            });
        }

        const yearFilter = document.getElementById('yearFilter');
        if (yearFilter) {
            yearFilter.addEventListener('change', () => {
                this.selectedYear = yearFilter.value;
                this.applyVisibility();
                this.saveSettings();
            });
        }

        const trackSearch = document.getElementById('trackSearch');
        if (trackSearch) {
            trackSearch.addEventListener('input', () => {
                this.trackSearchQuery = trackSearch.value.trim().toLowerCase();
                this.renderTrackList();
            });
        }

        const trackUpload = document.getElementById('trackUpload');
        if (trackUpload) {
            trackUpload.addEventListener('change', async () => {
                const files = Array.from(trackUpload.files || []);
                if (files.length === 0) return;
                await this.handleTrackUploads(files);
                trackUpload.value = '';
            });
        }

        const clearFocus = document.getElementById('clearFocus');
        if (clearFocus) {
            clearFocus.addEventListener('click', () => this.clearFocusedTrack());
        }
        const fitFocused = document.getElementById('fitFocusedTrack');
        if (fitFocused) {
            fitFocused.addEventListener('click', () => this.fitFocusedTrack());
        }

        const workspace = document.querySelector('.workspace-shell');
        if (workspace) {
            ['dragenter', 'dragover'].forEach(type => {
                workspace.addEventListener(type, event => this.handleDragEvent(event));
            });
            ['dragleave', 'drop'].forEach(type => {
                workspace.addEventListener(type, event => this.handleDragEvent(event));
            });
        }
    }

    setMenuExpanded(expanded) {
        document.querySelectorAll('.drawer-tab').forEach(tab => {
            tab.setAttribute('aria-expanded', expanded ? 'true' : 'false');
        });
    }

    handleDragEvent(event) {
        event.preventDefault();
        const dt = event.dataTransfer;
        if (dt) dt.dropEffect = 'copy';
        if (event.type === 'dragenter') {
            this.dragCounter += 1;
            this.setDropZoneVisible(true);
            return;
        }
        if (event.type === 'dragover') {
            this.setDropZoneVisible(true);
            return;
        }
        if (event.type === 'dragleave') {
            this.dragCounter = Math.max(0, this.dragCounter - 1);
            if (this.dragCounter === 0) this.setDropZoneVisible(false);
            return;
        }
        if (event.type === 'drop') {
            this.dragCounter = 0;
            this.setDropZoneVisible(false);
            const files = Array.from(event.dataTransfer?.files || []).filter(file => /\.gpx$/i.test(file.name));
            if (files.length > 0) {
                void this.handleTrackUploads(files);
                this.switchDrawerTab('tracks');
            } else {
                this.updateUploadStatus([], [{ name: 'Drop', message: 'Only .gpx files are supported' }]);
            }
        }
    }

    setDropZoneVisible(visible) {
        const el = document.getElementById('dropZone');
        if (!el) return;
        el.hidden = !visible;
        el.classList.toggle('active', visible);
    }

    toggleMenu() {
        const drawer = document.getElementById('controlDrawer');
        if (!drawer) return;
        const collapsed = drawer.classList.toggle('collapsed');
        this.setMenuExpanded(!collapsed);
        this.syncDrawerTabHighlight();
        if (!collapsed && this.map) {
            window.setTimeout(() => this.map.invalidateSize(), 240);
        }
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
            this.updateOverviewCards();
            this.updateJourneyStats();
            this.updateYearFilter(this.collectYears());
            this.renderTrackList();
            this.applySettings();
            this.applyVisibility();
            this.applyTrackStyles();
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
            return this.addTrackFromText(gpxText, name, href);
        } catch (error) {
            console.error(`Error loading ${name}:`, error);
            return { ok: false, name, message: error instanceof Error ? error.message : 'Unknown error' };
        }
    }

    async restoreUploadedTracks() {
        if (!this.db) return;
        const records = await this.getPersistedUploads();
        if (records.length === 0) return;

        const loaded = [];
        const failed = [];
        for (const record of records) {
            const result = this.addTrackFromText(record.text, record.name, `local:${record.name}`, {
                sourceType: 'upload',
                persisted: true,
                storageId: record.id,
            });
            if (result.ok) loaded.push(result);
            else failed.push(result);
        }

        if (loaded.length > 0) {
            this.refreshDerivedState({ fitMode: 'visible' });
            this.updateUploadStatus(loaded, failed, true);
        }
    }

    getPersistedUploads() {
        if (!this.db) return Promise.resolve([]);
        return new Promise((resolve, reject) => {
            const tx = this.db.transaction(LOCAL_UPLOAD_STORE, 'readonly');
            const req = tx.objectStore(LOCAL_UPLOAD_STORE).getAll();
            req.onerror = () => reject(req.error);
            req.onsuccess = () => resolve(req.result || []);
        });
    }

    savePersistedUpload(record) {
        if (!this.db) return Promise.resolve();
        return new Promise((resolve, reject) => {
            const tx = this.db.transaction(LOCAL_UPLOAD_STORE, 'readwrite');
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
            tx.objectStore(LOCAL_UPLOAD_STORE).put(record);
        });
    }

    addTrackFromText(gpxText, name, sourcePath, options = {}) {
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
        const trackId = `t-${this.tracks.length}`;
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

        const trackLayer = this.createTrackLayer(trackId, segments, color, name, stats);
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
            id: trackId,
            label: name,
            sourcePath,
            color,
            trackLayer,
            waypointLayer,
            segments,
            waypointCoords,
            stats,
            years,
            userVisible: true,
            pointCount,
            sourceType: options.sourceType || 'manifest',
            persisted: options.persisted || false,
            storageId: options.storageId || null,
        };
        this.tracks.push(entry);
        this.applyTrackStylesForTrack(entry);

        return { ok: true, name };
    }

    async handleTrackUploads(files) {
        this.dragCounter = 0;
        this.setDropZoneVisible(false);
        const results = [];
        for (const file of files) {
            try {
                const text = await file.text();
                const storageId = storageKeyFromName(file.name);
                const result = this.addTrackFromText(text, file.name, `local:${file.name}`, {
                    sourceType: 'upload',
                    persisted: true,
                    storageId,
                });
                results.push(result);
                if (result.ok) {
                    await this.savePersistedUpload({
                        id: storageId,
                        name: file.name,
                        text,
                        updatedAt: Date.now(),
                    });
                }
            } catch (error) {
                results.push({
                    ok: false,
                    name: file.name,
                    message: error instanceof Error ? error.message : 'Upload failed',
                });
            }
        }

        const loaded = results.filter(result => result.ok);
        const failed = results.filter(result => !result.ok);
        if (loaded.length > 0) {
            this.refreshDerivedState({ fitMode: 'uploaded' });
            this.saveSettings();
        }
        this.updateUploadStatus(loaded, failed);
    }

    refreshDerivedState({ fitMode = 'all' } = {}) {
        this.updateYearFilter(this.collectYears());
        this.updateExtraStats();
        this.updateOverviewCards();
        this.updateJourneyStats();
        this.renderTrackList();
        this.applyVisibility();
        if (fitMode === 'visible') this.fitVisibleTracks();
        else if (fitMode === 'uploaded') this.fitUploadedTracks();
        else if (fitMode === 'all') this.fitAllTracks();
        this.setPerfBanner();
    }

    /**
     * @param {string} trackId
     * @param {Array<Array<{ lat: number, lng: number, time: number | null, ele: number | null }>>} segments
     * @param {string} color
     * @param {string} filepath
     * @param {{ meters: number, timeStart: number | null, timeEnd: number | null, ascent: number, descent: number, eleMax: number | null }} stats
     */
    createTrackLayer(trackId, segments, color, trackName, stats) {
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

            polyline.bindPopup(() => {
                const timeHint =
                    stats.timeStart != null && stats.timeEnd != null
                        ? `<br><strong>Time span:</strong> ${new Date(stats.timeStart).toLocaleString()} → ${new Date(
                              stats.timeEnd
                          ).toLocaleString()}`
                        : '';
                const elevationHint =
                    stats.eleMax != null
                        ? `<br><strong>Elevation:</strong> +${this.formatElev(stats.ascent)} / -${this.formatElev(stats.descent)} · max ${this.formatElev(
                              stats.eleMax
                          )}`
                        : '';
                return `
                    <strong>Track:</strong> ${trackName}<br>
                    <strong>Segment:</strong> ${index + 1} of ${segments.length}<br>
                    <strong>Points:</strong> ${segmentCoords.length}<br>
                    <strong>Length (approx):</strong> ${this.formatDist(stats.meters)}${timeHint}${elevationHint}
                `;
            });
            polyline.on('click', () => {
                this.focusTrack(trackId);
            });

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
            const eleRaw = w.ele != null ? String(w.ele).trim() : '';
            const eleMeters = parseElevationToMeters(w.ele);
            const m = L.circleMarker([w.lat, w.lng], {
                radius: 6,
                color,
                weight: 2,
                fillColor: '#fff',
                fillOpacity: 0.9,
            });
            m.bindPopup(() => {
                let eleLine = '';
                if (eleMeters != null) {
                    eleLine = `<br><strong>Ele:</strong> ${this.formatElev(eleMeters)}`;
                } else if (eleRaw) {
                    eleLine = `<br><strong>Ele:</strong> ${eleRaw}`;
                }
                return `<strong>${title}</strong><br><small>${shortName}</small>${eleLine}`;
            });
            g.addLayer(m);
        });
        g.addTo(this.map);
        return g;
    }

    applyTrackStyles() {
        this.tracks.forEach(track => this.applyTrackStylesForTrack(track));
    }

    applyTrackStylesForTrack(track) {
        const dashArray = this.trackStyle.dashedRoutes ? '10 8' : null;
        track.trackLayer.eachLayer(layer => {
            if (typeof layer.setStyle === 'function') {
                const isFocused = this.focusedTrackId === track.id;
                const faded = this.focusedTrackId != null && !isFocused;
                layer.setStyle({
                    color: track.color,
                    opacity: faded ? Math.min(0.22, this.trackStyle.lineOpacity) : this.trackStyle.lineOpacity,
                    weight: isFocused ? this.trackStyle.lineWidth + 2 : this.trackStyle.lineWidth,
                    dashArray,
                });
            }
        });
        track.waypointLayer.eachLayer?.(layer => {
            if (typeof layer.setStyle === 'function') {
                const isFocused = this.focusedTrackId === track.id;
                const faded = this.focusedTrackId != null && !isFocused;
                layer.setStyle({
                    color: track.color,
                    opacity: faded ? 0.25 : 1,
                    fillOpacity: faded ? 0.18 : 0.9,
                });
            }
        });
    }

    updateStyleControlLabels() {
        this.setText('lineWidthValue', `${this.trackStyle.lineWidth} px`);
        this.setText('lineOpacityValue', `${Math.round(this.trackStyle.lineOpacity * 100)}%`);
    }

    syncStyleControls() {
        const lineWidth = document.getElementById('lineWidth');
        const lineOpacity = document.getElementById('lineOpacity');
        const dashedRoutes = document.getElementById('dashedRoutes');
        const showWaypoints = document.getElementById('showWaypoints');
        if (lineWidth) lineWidth.value = String(this.trackStyle.lineWidth);
        if (lineOpacity) lineOpacity.value = String(this.trackStyle.lineOpacity);
        if (dashedRoutes) dashedRoutes.checked = this.trackStyle.dashedRoutes;
        if (showWaypoints) showWaypoints.checked = this.trackStyle.showWaypoints;
        this.updateStyleControlLabels();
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
        const visibleTracks = this.getDisplayedTracks();
        const summary = document.getElementById('trackListSummary');
        const count = document.getElementById('trackSummaryCount');
        if (summary) {
            const total = this.tracks.length;
            const shown = visibleTracks.length;
            const search = this.trackSearchQuery;
            summary.textContent = search
                ? `Showing ${shown} of ${total} tracks for "${search}".`
                : `${shown} of ${total} tracks ready to explore.`;
        }
        if (count) {
            count.textContent = `${visibleTracks.length} shown`;
        }
        if (visibleTracks.length === 0) {
            const empty = document.createElement('li');
            empty.className = 'track-empty';
            empty.textContent = this.trackSearchQuery
                ? 'No tracks match that search yet. Try a broader filename or clear the filter.'
                : 'No tracks loaded yet. Add GPX files to the manifest to populate your travel archive.';
            list.appendChild(empty);
            return;
        }

        visibleTracks.forEach(t => {
            const li = document.createElement('li');
            li.className = 'track-list-item';
            li.dataset.trackId = t.id;
            li.addEventListener('click', event => {
                if (event.target instanceof HTMLElement && event.target.closest('input')) return;
                this.focusTrack(t.id);
            });
            const cb = document.createElement('input');
            cb.type = 'checkbox';
            cb.checked = t.userVisible;
            cb.id = t.id;
            cb.className = 'track-checkbox';
            cb.addEventListener('change', () => {
                t.userVisible = cb.checked;
                this.applyVisibility();
                this.saveSettings();
            });
            const label = document.createElement('label');
            label.htmlFor = t.id;
            label.className = 'track-name';
            const swatch = document.createElement('span');
            swatch.className = 'track-swatch';
            swatch.style.background = t.color;
            label.appendChild(swatch);
            label.appendChild(document.createTextNode(t.label));
            li.appendChild(cb);
            const colorInput = document.createElement('input');
            colorInput.type = 'color';
            colorInput.className = 'track-color-input';
            colorInput.value = this.normalizeColorValue(t.color);
            colorInput.setAttribute('aria-label', `Choose color for ${t.label}`);
            colorInput.addEventListener('input', () => {
                t.color = colorInput.value;
                swatch.style.background = t.color;
                this.applyTrackStylesForTrack(t);
                this.updateFocusPanel();
                this.saveSettings();
            });
            const main = document.createElement('div');
            main.className = 'track-main';
            main.appendChild(label);
            const subtitle = document.createElement('div');
            subtitle.className = 'track-subtitle';
            subtitle.textContent = this.describeTrack(t);
            main.appendChild(subtitle);
            li.appendChild(main);
            const yearBadge = document.createElement('div');
            yearBadge.className = 'track-year';
            yearBadge.textContent = this.formatTrackYears(t);
            li.appendChild(yearBadge);
            li.appendChild(colorInput);
            const meta = document.createElement('div');
            meta.className = 'track-meta';
            meta.appendChild(this.makeChip(this.formatDist(t.stats.meters)));
            meta.appendChild(
                this.makeChip(
                    formatDuration(
                        t.stats.timeStart != null && t.stats.timeEnd != null ? t.stats.timeEnd - t.stats.timeStart : null
                    )
                )
            );
            if (t.stats.eleMax != null) {
                meta.appendChild(this.makeChip(`+${Math.round(t.stats.ascent)}m`));
            }
            if (t.stats.movingMs != null) {
                meta.appendChild(this.makeChip(this.formatSpeed(t.stats.meters, t.stats.movingMs)));
            }
            meta.appendChild(this.makeChip(`${t.segments.length} segment${t.segments.length === 1 ? '' : 's'}`));
            if (t.sourceType === 'upload') {
                meta.appendChild(this.makeChip('Uploaded'));
            }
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
                ? `${this.formatDist(m)} total · span ${formatDuration(tMax - tMin)}`
                : `${this.formatDist(m)} total`;
        el.textContent = span;
    }

    updateOverviewCards() {
        const countEl = document.getElementById('metricTrackCount');
        const distanceEl = document.getElementById('metricDistance');
        const timespanEl = document.getElementById('metricTimespan');
        if (!countEl || !distanceEl || !timespanEl) return;

        let totalMeters = 0;
        let tMin = null;
        let tMax = null;
        for (const t of this.tracks) {
            totalMeters += t.stats.meters;
            if (t.stats.timeStart != null) {
                tMin = tMin == null ? t.stats.timeStart : Math.min(tMin, t.stats.timeStart);
            }
            if (t.stats.timeEnd != null) {
                tMax = tMax == null ? t.stats.timeEnd : Math.max(tMax, t.stats.timeEnd);
            }
        }

        countEl.textContent = String(this.tracks.length);
        distanceEl.textContent = this.formatDist(totalMeters);
        timespanEl.textContent =
            tMin != null && tMax != null ? `${new Date(tMin).getFullYear()} to ${new Date(tMax).getFullYear()}` : 'No date data';
    }

    updateJourneyStats() {
        const summary = this.getJourneySummary();
        this.setText('statsTotalTracks', String(summary.totalTracks));
        this.setText('statsTotalDistance', this.formatDist(summary.totalMeters));
        this.setText('statsTimespan', summary.timespanLabel);
        this.setText('statsWaypointCount', summary.totalWaypoints.toLocaleString());
        this.setText('statsAscent', summary.ascentLabel);
        this.setText('statsHighestPoint', summary.highestPointLabel);
        this.setText('statsVisibleTracks', String(summary.visibleTracks));
        this.setText('statsUploadedTracks', String(summary.uploadedTracks));
        this.setText('statsSegmentCount', summary.totalSegments.toLocaleString());
        this.setText('statsPointCount', summary.totalPoints.toLocaleString());
        this.setText('statsMovingTime', summary.movingTimeLabel);
        this.setText('statsAverageSpeed', summary.averageSpeedLabel);
        this.setText('statsAverageDistance', summary.averageDistanceLabel);
        this.setText('statsLongestTrack', summary.longestTrackLabel);
        this.setText('statsBusiestYear', summary.busiestYearLabel);
        this.setText('statsDateRange', summary.dateRangeLabel);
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
                    if (this.trackStyle.showWaypoints && t.waypointCoords.length > 0 && !this.map.hasLayer(t.waypointLayer)) {
                        this.map.addLayer(t.waypointLayer);
                    } else if (!this.trackStyle.showWaypoints && this.map.hasLayer(t.waypointLayer)) {
                        this.map.removeLayer(t.waypointLayer);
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

        if (this.focusedTrackId && !this.getTrackById(this.focusedTrackId)) {
            this.focusedTrackId = null;
        }

        this.rebuildHeatmap();
        this.updateMapState();
        this.renderTrackList();
        this.applyFocusStyles();
        this.updateJourneyStats();
        this.updateFocusPanel();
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
            radius: this.prefs.heatmapRadius,
            blur: this.prefs.heatmapBlur,
            maxZoom: this.prefs.heatmapMaxZoom,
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

    getTrackById(trackId) {
        return this.tracks.find(track => track.id === trackId) || null;
    }

    getVisibleTracks() {
        const masterOn = document.getElementById('toggleTracks')?.checked ?? true;
        return this.tracks.filter(track => masterOn && track.userVisible && this.yearMatchesTrack(track));
    }

    fitTracks(tracks) {
        if (!this.map || tracks.length === 0) return;
        const coords = [];
        for (const track of tracks) {
            for (const seg of track.segments) {
                for (const point of seg) {
                    coords.push([point.lat, point.lng]);
                }
            }
            coords.push(...track.waypointCoords);
        }
        if (coords.length === 0) return;
        const bounds = L.latLngBounds(coords);
        if (bounds.isValid()) {
            this.map.fitBounds(bounds, { padding: [40, 40], maxZoom: 14 });
        }
    }

    fitVisibleTracks() {
        this.fitTracks(this.getVisibleTracks());
    }

    fitUploadedTracks() {
        this.fitTracks(this.tracks.filter(track => track.sourceType === 'upload'));
    }

    fitFocusedTrack() {
        if (!this.focusedTrackId) return;
        const track = this.getTrackById(this.focusedTrackId);
        if (track) this.fitTracks([track]);
    }

    focusTrack(trackId) {
        const track = this.getTrackById(trackId);
        if (!track) return;
        this.focusedTrackId = trackId;
        this.applyFocusStyles();
        this.updateFocusPanel();
    }

    clearFocusedTrack() {
        this.focusedTrackId = null;
        this.applyFocusStyles();
        this.updateFocusPanel();
    }

    applyFocusStyles() {
        for (const track of this.tracks) {
            this.applyTrackStylesForTrack(track);
        }
        const list = document.getElementById('trackList');
        if (list) {
            list.querySelectorAll('.track-list-item').forEach(item => {
                const focused = !this.focusedTrackId || item.dataset.trackId === this.focusedTrackId;
                item.classList.toggle('is-dimmed', !focused);
                item.classList.toggle('is-focused', item.dataset.trackId === this.focusedTrackId);
            });
        }
    }

    updateFocusPanel() {
        const panel = document.getElementById('focusPanel');
        if (!panel) return;
        const track = this.focusedTrackId ? this.getTrackById(this.focusedTrackId) : null;
        panel.hidden = !track;
        if (!track) return;
        this.setText('focusTitle', track.label);
        this.setText(
            'focusSummary',
            `${this.formatDist(track.stats.meters)} · ${track.pointCount.toLocaleString()} points · ${track.segments.length} segment${track.segments.length === 1 ? '' : 's'}`
        );
        this.setText('focusDistance', this.formatDist(track.stats.meters));
        this.setText(
            'focusElevation',
            track.stats.eleMax != null
                ? `+${Math.round(track.stats.ascent)}m / -${Math.round(track.stats.descent)}m`
                : 'No elevation'
        );
        this.setText(
            'focusSpeed',
            this.formatSpeed(
                track.stats.meters,
                track.stats.movingMs ?? (track.stats.timeEnd != null && track.stats.timeStart != null ? track.stats.timeEnd - track.stats.timeStart : null)
            )
        );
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
        this.updateMapState();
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

            this.updateMapState();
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

    updateMapState() {
        const mapStateBadge = document.getElementById('mapStateBadge');
        const yearStateBadge = document.getElementById('yearStateBadge');

        const viewText = this.currentView === 'heatmap' ? 'Heatmap' : 'Paths';
        if (mapStateBadge) mapStateBadge.textContent = `${viewText} mode`;
        if (yearStateBadge) {
            yearStateBadge.textContent = this.selectedYear === 'all' ? 'All years' : `Year ${this.selectedYear}`;
        }
    }

    syncDrawerTabHighlight() {
        const drawer = document.getElementById('controlDrawer');
        const collapsed = drawer?.classList.contains('collapsed') ?? true;
        document.querySelectorAll('.drawer-tab').forEach(tab => {
            const active = !collapsed && tab.dataset.tab === this.activeDrawerTab;
            tab.classList.toggle('active', active);
            tab.setAttribute('aria-selected', active ? 'true' : 'false');
        });
    }

    switchDrawerTab(key) {
        this.activeDrawerTab = key;
        const drawer = document.getElementById('controlDrawer');
        const isCollapsed = drawer ? drawer.classList.contains('collapsed') : true;
        const isSameTab = document.querySelector(`.drawer-tab[data-tab="${key}"]`)?.classList.contains('active');
        if (drawer && !isCollapsed && isSameTab) {
            drawer.classList.add('collapsed');
            this.setMenuExpanded(false);
            this.syncDrawerTabHighlight();
            return;
        }
        if (drawer && isCollapsed) {
            drawer.classList.remove('collapsed');
            this.setMenuExpanded(true);
            if (this.map) {
                window.setTimeout(() => this.map.invalidateSize(), 240);
            }
        }
        document.querySelectorAll('.drawer-panel').forEach(panel => {
            panel.classList.toggle('active', panel.dataset.panel === key);
        });
        this.syncDrawerTabHighlight();
    }

    getDisplayedTracks() {
        if (!this.trackSearchQuery) return this.tracks;
        return this.tracks.filter(track => {
            const yearText = Array.from(track.years).join(' ');
            return `${track.label} ${track.sourcePath} ${yearText}`.toLowerCase().includes(this.trackSearchQuery);
        });
    }

    formatTrackYears(track) {
        if (!track.years.size) return 'Undated';
        const years = Array.from(track.years).sort((a, b) => a - b);
        if (years.length === 1) return String(years[0]);
        return `${years[0]} to ${years[years.length - 1]}`;
    }

    describeTrack(track) {
        const bits = [];
        if (track.stats.timeStart != null) {
            bits.push(this.formatDateTs(track.stats.timeStart));
        }
        if (track.waypointCoords.length > 0) {
            bits.push(`${track.waypointCoords.length} waypoint${track.waypointCoords.length === 1 ? '' : 's'}`);
        }
        if (track.stats.eleMax != null) {
            bits.push(`max ${this.formatElev(track.stats.eleMax)}`);
        }
        return bits.length ? bits.join('  ·  ') : 'Track data ready to explore';
    }

    makeChip(text) {
        const chip = document.createElement('span');
        chip.className = 'track-chip';
        chip.textContent = text;
        return chip;
    }

    normalizeColorValue(color) {
        return /^#[0-9a-f]{6}$/i.test(color) ? color : '#4dd6c2';
    }

    getJourneySummary() {
        let totalMeters = 0;
        let totalSegments = 0;
        let totalPoints = 0;
        let totalWaypoints = 0;
        let totalAscent = 0;
        let highestPoint = null;
        let visibleTracks = 0;
        let uploadedTracks = 0;
        let longestTrack = null;
        let tMin = null;
        let tMax = null;
        let movingMs = 0;
        let hasMovingTime = false;
        const yearCounts = new Map();

        for (const track of this.tracks) {
            totalMeters += track.stats.meters;
            totalSegments += track.segments.length;
            totalWaypoints += track.waypointCoords.length;
            totalAscent += track.stats.ascent;
            if (track.stats.eleMax != null) {
                highestPoint = highestPoint == null ? track.stats.eleMax : Math.max(highestPoint, track.stats.eleMax);
            }
            const pointCount = track.segments.reduce((sum, seg) => sum + seg.length, 0);
            totalPoints += pointCount;
            if (track.sourceType === 'upload') uploadedTracks += 1;

            const visible = document.getElementById('toggleTracks')?.checked && track.userVisible && this.yearMatchesTrack(track);
            if (visible) visibleTracks += 1;

            if (!longestTrack || track.stats.meters > longestTrack.stats.meters) {
                longestTrack = track;
            }

            if (track.stats.movingMs != null) {
                movingMs += track.stats.movingMs;
                hasMovingTime = true;
            }

            if (track.stats.timeStart != null) {
                tMin = tMin == null ? track.stats.timeStart : Math.min(tMin, track.stats.timeStart);
            }
            if (track.stats.timeEnd != null) {
                tMax = tMax == null ? track.stats.timeEnd : Math.max(tMax, track.stats.timeEnd);
            }
            track.years.forEach(year => {
                yearCounts.set(year, (yearCounts.get(year) || 0) + 1);
            });
        }

        let busiestYear = null;
        let busiestYearCount = 0;
        for (const [year, count] of yearCounts.entries()) {
            if (count > busiestYearCount) {
                busiestYear = year;
                busiestYearCount = count;
            }
        }

        return {
            totalTracks: this.tracks.length,
            totalMeters,
            totalSegments,
            totalPoints,
            totalWaypoints,
            uploadedTracks,
            visibleTracks,
            ascentLabel: totalAscent > 0 ? this.formatElev(totalAscent) : '—',
            highestPointLabel: highestPoint != null ? this.formatElev(highestPoint) : '—',
            timespanLabel: tMin != null && tMax != null ? `${new Date(tMin).getFullYear()} to ${new Date(tMax).getFullYear()}` : 'No date data',
            movingTimeLabel: hasMovingTime ? formatDuration(movingMs) : '—',
            averageSpeedLabel: hasMovingTime ? this.formatSpeed(totalMeters, movingMs) : '—',
            averageDistanceLabel: this.tracks.length
                ? this.formatDist(totalMeters / this.tracks.length)
                : this.formatDist(0),
            longestTrackLabel: longestTrack ? `${longestTrack.label} · ${this.formatDist(longestTrack.stats.meters)}` : 'None yet',
            busiestYearLabel: busiestYear != null ? `${busiestYear} (${busiestYearCount})` : '—',
            dateRangeLabel:
                tMin != null && tMax != null ? `${this.formatDateTs(tMin)} to ${this.formatDateTs(tMax)}` : 'No date data',
        };
    }

    setText(id, text) {
        const el = document.getElementById(id);
        if (el) el.textContent = text;
    }

    formatDist(m) {
        return formatDistanceWithUnit(m, this.prefs.distanceUnit);
    }

    formatSpeed(meters, ms) {
        return formatSpeedWithUnit(meters, ms, this.prefs.speedUnit);
    }

    formatElev(m) {
        return formatElevationWithUnit(m, this.prefs.elevationUnit);
    }

    formatDateTs(ts) {
        if (ts == null || !Number.isFinite(ts)) return '';
        const d = new Date(ts);
        if (this.prefs.dateFormat === 'iso') return d.toISOString().slice(0, 10);
        return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
    }

    applyReducedMotion() {
        document.documentElement.classList.toggle('reduce-motion', !!this.prefs.reducedMotion);
    }

    syncScaleBar() {
        if (!this.map || !this.scaleControl) return;
        if (this.prefs.showScaleBar) {
            if (!this._scaleOnMap) {
                this.scaleControl.addTo(this.map);
                this._scaleOnMap = true;
            }
        } else if (this._scaleOnMap) {
            this.map.removeControl(this.scaleControl);
            this._scaleOnMap = false;
        }
    }

    refreshUnitDisplays() {
        this.updateExtraStats();
        this.updateOverviewCards();
        this.updateJourneyStats();
        this.updateFocusPanel();
        this.renderTrackList();
        if (this.map) this.rebuildHeatmap();
    }

    syncSettingsForm() {
        const speed = document.getElementById('prefSpeedUnit');
        if (speed) speed.value = this.prefs.speedUnit;
        const dist = document.getElementById('prefDistanceUnit');
        if (dist) dist.value = this.prefs.distanceUnit;
        const elev = document.getElementById('prefElevationUnit');
        if (elev) elev.value = this.prefs.elevationUnit;
        const dateFmt = document.getElementById('prefDateFormat');
        if (dateFmt) dateFmt.value = this.prefs.dateFormat;
        const motion = document.getElementById('prefReducedMotion');
        if (motion) motion.checked = !!this.prefs.reducedMotion;
        const scale = document.getElementById('prefShowScaleBar');
        if (scale) scale.checked = !!this.prefs.showScaleBar;
        const hr = document.getElementById('prefHeatmapRadius');
        if (hr) hr.value = String(this.prefs.heatmapRadius);
        const hb = document.getElementById('prefHeatmapBlur');
        if (hb) hb.value = String(this.prefs.heatmapBlur);
        const hmz = document.getElementById('prefHeatmapMaxZoom');
        if (hmz) hmz.value = String(this.prefs.heatmapMaxZoom);
        this.updateSettingsRangeLabels();
    }

    updateSettingsRangeLabels() {
        const r = document.getElementById('prefHeatmapRadiusVal');
        if (r) r.textContent = String(this.prefs.heatmapRadius);
        const b = document.getElementById('prefHeatmapBlurVal');
        if (b) b.textContent = String(this.prefs.heatmapBlur);
        const z = document.getElementById('prefHeatmapMaxZoomVal');
        if (z) z.textContent = String(this.prefs.heatmapMaxZoom);
    }

    openSettingsDialog() {
        const dlg = document.getElementById('settingsDialog');
        if (!dlg) return;
        this.syncSettingsForm();
        if (typeof dlg.showModal === 'function') {
            dlg.showModal();
        }
    }

    closeSettingsDialog() {
        const dlg = document.getElementById('settingsDialog');
        if (dlg && typeof dlg.close === 'function') dlg.close();
    }

    setupSettingsDialog() {
        const openBtn = document.getElementById('settingsOpenBtn');
        const dlg = document.getElementById('settingsDialog');
        const closeBtn = document.getElementById('settingsCloseBtn');
        const doneBtn = document.getElementById('settingsDoneBtn');
        const clearBtn = document.getElementById('clearUploadCacheBtn');

        const onPrefChange = () => {
            this.saveSettings();
            this.syncScaleBar();
            this.applyReducedMotion();
            this.refreshUnitDisplays();
        };

        openBtn?.addEventListener('click', () => this.openSettingsDialog());
        closeBtn?.addEventListener('click', () => this.closeSettingsDialog());
        doneBtn?.addEventListener('click', () => this.closeSettingsDialog());

        dlg?.addEventListener('click', e => {
            if (e.target === dlg) this.closeSettingsDialog();
        });

        document.getElementById('prefSpeedUnit')?.addEventListener('change', e => {
            this.prefs.speedUnit = e.target.value === 'mph' ? 'mph' : 'kmh';
            onPrefChange();
        });
        document.getElementById('prefDistanceUnit')?.addEventListener('change', e => {
            this.prefs.distanceUnit = e.target.value === 'imperial' ? 'imperial' : 'metric';
            onPrefChange();
        });
        document.getElementById('prefElevationUnit')?.addEventListener('change', e => {
            this.prefs.elevationUnit = e.target.value === 'ft' ? 'ft' : 'm';
            onPrefChange();
        });
        document.getElementById('prefDateFormat')?.addEventListener('change', e => {
            this.prefs.dateFormat = e.target.value === 'iso' ? 'iso' : 'locale';
            onPrefChange();
        });
        document.getElementById('prefReducedMotion')?.addEventListener('change', e => {
            this.prefs.reducedMotion = e.target.checked;
            onPrefChange();
        });
        document.getElementById('prefShowScaleBar')?.addEventListener('change', e => {
            this.prefs.showScaleBar = e.target.checked;
            onPrefChange();
        });

        const bindRange = (id, key, min, max) => {
            const el = document.getElementById(id);
            if (!el) return;
            el.addEventListener('input', () => {
                let v = Number(el.value);
                if (!Number.isFinite(v)) return;
                v = Math.round(Math.min(max, Math.max(min, v)));
                this.prefs[key] = v;
                this.updateSettingsRangeLabels();
                onPrefChange();
            });
        };
        bindRange('prefHeatmapRadius', 'heatmapRadius', 8, 32);
        bindRange('prefHeatmapBlur', 'heatmapBlur', 8, 36);
        bindRange('prefHeatmapMaxZoom', 'heatmapMaxZoom', 10, 18);

        clearBtn?.addEventListener('click', () => void this.clearUploadedTracksFromBrowser());
    }

    rebuildAllCoordinatesFromTracks() {
        this.allCoordinates = [];
        for (const t of this.tracks) {
            for (const seg of t.segments) {
                for (const p of seg) {
                    this.allCoordinates.push([p.lat, p.lng]);
                }
            }
            for (const c of t.waypointCoords) {
                this.allCoordinates.push(c);
            }
        }
    }

    /**
     * Renumber track ids to t-0..t-n-1 and rebind polyline click handlers so focus matches list checkboxes after removing tracks.
     */
    reindexTrackIds() {
        const idMap = new Map();
        this.tracks.forEach((track, i) => {
            idMap.set(track.id, `t-${i}`);
        });
        if (this.focusedTrackId != null) {
            this.focusedTrackId = idMap.get(this.focusedTrackId) ?? null;
        }
        this.tracks.forEach((track, i) => {
            track.id = `t-${i}`;
        });
        this.tracks.forEach(track => {
            track.trackLayer.eachLayer(layer => {
                if (!(layer instanceof L.Polyline)) return;
                layer.off('click');
                const tid = track.id;
                layer.on('click', () => this.focusTrack(tid));
            });
        });
    }

    clearPersistedUploadsDb() {
        if (!this.db) return Promise.resolve();
        return new Promise((resolve, reject) => {
            const tx = this.db.transaction(LOCAL_UPLOAD_STORE, 'readwrite');
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
            tx.objectStore(LOCAL_UPLOAD_STORE).clear();
        });
    }

    async clearUploadedTracksFromBrowser() {
        if (
            !confirm(
                'Remove all uploaded GPX tracks from this browser? Tracks loaded from the manifest are kept. This cannot be undone.'
            )
        ) {
            return;
        }
        for (const t of this.tracks) {
            if (t.sourceType !== 'upload') continue;
            if (this.map.hasLayer(t.trackLayer)) this.map.removeLayer(t.trackLayer);
            if (this.map.hasLayer(t.waypointLayer)) this.map.removeLayer(t.waypointLayer);
        }
        this.tracks = this.tracks.filter(track => track.sourceType !== 'upload');
        if (this.focusedTrackId && !this.getTrackById(this.focusedTrackId)) {
            this.focusedTrackId = null;
        }
        this.reindexTrackIds();
        this.rebuildAllCoordinatesFromTracks();
        try {
            await this.clearPersistedUploadsDb();
        } catch (e) {
            console.warn('Could not clear upload database:', e);
        }
        this.updateUploadStatus([], []);
        this.refreshDerivedState({ fitMode: 'all' });
        this.applyFocusStyles();
        this.updateFocusPanel();
        this.saveSettings();
        this.closeSettingsDialog();
    }

    updateUploadStatus(loaded, failed, restored = false) {
        const el = document.getElementById('uploadStatus');
        if (!el) return;
        if (loaded.length === 0 && failed.length === 0) {
            el.textContent = 'No local uploads yet.';
            return;
        }
        const parts = [];
        if (loaded.length > 0) {
            parts.push(`${restored ? 'Restored' : 'Added'} ${loaded.length} track${loaded.length === 1 ? '' : 's'}`);
        }
        if (failed.length > 0) {
            parts.push(
                `Failed ${failed.length}: ${failed
                    .map(item => `${item.name} (${item.message})`)
                    .join(', ')}`
            );
        }
        el.textContent = parts.join('. ');
    }

    getVisibleTrackCount() {
        const masterOn = document.getElementById('toggleTracks')?.checked ?? true;
        let count = 0;
        for (const track of this.tracks) {
            if (masterOn && track.userVisible && this.yearMatchesTrack(track)) {
                count += 1;
            }
        }
        return count;
    }

    saveSettings() {
        const perTrack = {};
        const perTrackColors = {};
        this.tracks.forEach(t => {
            perTrack[t.label] = t.userVisible;
            perTrackColors[t.label] = t.color;
        });
        const settings = {
            viewMode: this.currentView,
            mapStyle: this.currentMapStyle,
            tracksVisible: document.getElementById('toggleTracks').checked,
            year: this.selectedYear,
            trackStyle: this.trackStyle,
            perTrack,
            perTrackColors,
            prefs: { ...this.prefs },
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
        this.prefs = {
            ...this.defaultPrefs,
            ...(this.savedSettings && typeof this.savedSettings.prefs === 'object' ? this.savedSettings.prefs : {}),
        };
        this.applyReducedMotion();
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

        if (this.savedSettings.trackStyle) {
            this.trackStyle = {
                ...this.trackStyle,
                ...this.savedSettings.trackStyle,
            };
        }
        this.syncStyleControls();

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

        if (this.savedSettings.perTrackColors) {
            this.tracks.forEach(t => {
                if (Object.prototype.hasOwnProperty.call(this.savedSettings.perTrackColors, t.label)) {
                    t.color = this.savedSettings.perTrackColors[t.label];
                }
            });
        }

        if (this.tracks.length > 0 && this.getVisibleTrackCount() === 0) {
            document.getElementById('toggleTracks').checked = true;
            this.selectedYear = 'all';
            const sel = document.getElementById('yearFilter');
            if (sel) sel.value = 'all';
            this.tracks.forEach(t => {
                t.userVisible = true;
                const cb = document.getElementById(t.id);
                if (cb) cb.checked = true;
            });
            this.saveSettings();
        }

        this.applyVisibility();
        this.applyTrackStyles();
        this.updateMapState();

        if (this.savedSettings.prefs) {
            this.prefs = { ...this.defaultPrefs, ...this.savedSettings.prefs };
        }
        this.syncSettingsForm();
        this.syncScaleBar();
        this.applyReducedMotion();
        this.refreshUnitDisplays();
    }
}

document.addEventListener('DOMContentLoaded', () => {
    new GPXTravelMap();
});
