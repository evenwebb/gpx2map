// GPX Travel Map Application

class GPXTravelMap {
    constructor() {
        this.map = null;
        this.gpxLayers = [];
        this.heatmapLayer = null;
        this.allCoordinates = [];
        this.currentView = 'path'; // 'path' or 'heatmap'
        this.currentMapStyle = 'standard'; // 'standard', 'bw', or 'satellite'
        this.gpxFiles = []; // Will be populated with GPX filenames
        this.colors = ['#e74c3c', '#3498db', '#2ecc71', '#f39c12', '#9b59b6', '#1abc9c', '#e67e22'];
        this.tileLayers = {}; // Store different map tile layers

        this.init();
    }

    // Location presets with coordinates [lat, lng, zoom]
    locations = {
        world: [20, 0, 2],
        europe: [50, 10, 4],
        uk: [54.5, -3, 6],
        england: [52.5, -1.5, 7],
        scotland: [56.5, -4, 7],
        wales: [52.3, -3.7, 8],
        cornwall: [50.4, -4.9, 9]
    };

    async init() {
        this.loadSettings();
        this.initMap();
        this.setupEventListeners();
        await this.loadGPXFiles();
    }

    initMap() {
        // Initialize map centered on UK
        this.map = L.map('map').setView([54.5, -3], 6);

        // Define different tile layers
        this.tileLayers.standard = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
            attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
            maxZoom: 19
        });

        this.tileLayers.bw = L.tileLayer('https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png', {
            attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>',
            maxZoom: 20,
            subdomains: 'abcd'
        });

        this.tileLayers.satellite = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
            attribution: '&copy; <a href="https://www.esri.com/">Esri</a>, Maxar, Earthstar Geographics, and the GIS User Community',
            maxZoom: 19
        });

        // Add default layer (standard)
        this.tileLayers.standard.addTo(this.map);

        // Add scale control
        L.control.scale().addTo(this.map);
    }

    setupEventListeners() {
        // Menu toggle button
        document.getElementById('menuToggle').addEventListener('click', () => {
            this.toggleMenu();
        });

        // View toggle buttons
        document.getElementById('pathView').addEventListener('click', () => {
            this.switchView('path');
        });

        document.getElementById('heatmapView').addEventListener('click', () => {
            this.switchView('heatmap');
        });

        // Map style toggle buttons
        document.querySelectorAll('.map-style-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                const style = e.target.dataset.style;
                this.switchMapStyle(style);
            });
        });

        // Location preset buttons
        document.querySelectorAll('.location-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                const location = e.target.dataset.location;
                this.zoomToLocation(location);
            });
        });

        // Track visibility toggle
        document.getElementById('toggleTracks').addEventListener('change', (e) => {
            this.toggleAllTracks(e.target.checked);
        });
    }

    async loadGPXFiles() {
        try {
            // In a real scenario, you'd need to list the GPX files
            // For now, we'll try to load files based on a manifest or dynamically

            // Try to load a manifest file if it exists
            const response = await fetch('gpx/manifest.json').catch(() => null);

            if (response && response.ok) {
                const manifest = await response.json();
                this.gpxFiles = manifest.files;
            } else {
                // If no manifest, show instructions
                console.log('No manifest.json found. Add your GPX files to the gpx/ folder and create a manifest.');
                this.updateStats('No GPX files loaded. See README for setup instructions.');
                return;
            }

            // Load each GPX file
            for (const filename of this.gpxFiles) {
                await this.loadGPXFile(`gpx/${filename}`);
            }

            const trackWord = this.gpxLayers.length === 1 ? 'track' : 'tracks';
            const pointWord = this.allCoordinates.length === 1 ? 'point' : 'points';
            this.updateStats(`Loaded ${this.gpxLayers.length} ${trackWord} with ${this.allCoordinates.length.toLocaleString()} ${pointWord}`);

            // Create heatmap layer (hidden by default)
            this.createHeatmapLayer();

            // Apply saved settings after everything is loaded
            this.applySettings();

        } catch (error) {
            console.error('Error loading GPX files:', error);
            this.updateStats('Error loading GPX files. Check console for details.');
        }
    }

    async loadGPXFile(filepath) {
        try {
            const response = await fetch(filepath);
            const gpxText = await response.text();
            const segments = this.parseGPX(gpxText);

            if (segments && segments.length > 0) {
                const color = this.colors[this.gpxLayers.length % this.colors.length];
                const layer = this.createTrackLayer(segments, color, filepath);
                this.gpxLayers.push(layer);

                // Flatten all segments into allCoordinates for heatmap
                segments.forEach(segment => {
                    this.allCoordinates.push(...segment);
                });
            }
        } catch (error) {
            console.error(`Error loading ${filepath}:`, error);
        }
    }

    parseGPX(gpxText) {
        const parser = new DOMParser();
        const xmlDoc = parser.parseFromString(gpxText, 'text/xml');
        const segments = [];

        // Parse track segments (trkseg) - each segment is a separate array
        const trackSegments = xmlDoc.getElementsByTagName('trkseg');
        for (let seg of trackSegments) {
            const segmentCoords = [];
            const trackPoints = seg.getElementsByTagName('trkpt');

            for (let pt of trackPoints) {
                const lat = parseFloat(pt.getAttribute('lat'));
                const lon = parseFloat(pt.getAttribute('lon'));
                if (lat && lon) {
                    segmentCoords.push([lat, lon]);
                }
            }

            // Only add segments that have points
            if (segmentCoords.length > 0) {
                segments.push(segmentCoords);
            }
        }

        // If no track segments found, try parsing route points (rtept)
        if (segments.length === 0) {
            const routePoints = xmlDoc.getElementsByTagName('rtept');
            if (routePoints.length > 0) {
                const routeCoords = [];
                for (let pt of routePoints) {
                    const lat = parseFloat(pt.getAttribute('lat'));
                    const lon = parseFloat(pt.getAttribute('lon'));
                    if (lat && lon) {
                        routeCoords.push([lat, lon]);
                    }
                }
                if (routeCoords.length > 0) {
                    segments.push(routeCoords);
                }
            }
        }

        return segments;
    }

    createTrackLayer(segments, color, filename) {
        // Create a layer group to hold all segments
        const layerGroup = L.layerGroup();
        const trackName = filename.split('/').pop();
        let totalPoints = 0;

        // Create a polyline for each segment
        segments.forEach((segmentCoords, index) => {
            if (segmentCoords.length > 0) {
                const polyline = L.polyline(segmentCoords, {
                    color: color,
                    weight: 3,
                    opacity: 0.8,
                    smoothFactor: 1
                });

                // Add popup with file info
                polyline.bindPopup(`
                    <strong>Track:</strong> ${trackName}<br>
                    <strong>Segment:</strong> ${index + 1} of ${segments.length}<br>
                    <strong>Points:</strong> ${segmentCoords.length}
                `);

                layerGroup.addLayer(polyline);
                totalPoints += segmentCoords.length;
            }
        });

        layerGroup.addTo(this.map);
        return layerGroup;
    }

    createHeatmapLayer() {
        if (this.allCoordinates.length === 0) return;

        // Leaflet.heat expects [lat, lng, intensity]
        const heatData = this.allCoordinates.map(coord => [...coord, 0.5]);

        this.heatmapLayer = L.heatLayer(heatData, {
            radius: 15,
            blur: 20,
            maxZoom: 13,
            max: 1.0,
            gradient: {
                0.0: 'blue',
                0.5: 'lime',
                0.7: 'yellow',
                1.0: 'red'
            }
        });
    }

    switchView(viewType, save = true) {
        this.currentView = viewType;

        // Update button states
        document.getElementById('pathView').classList.toggle('active', viewType === 'path');
        document.getElementById('heatmapView').classList.toggle('active', viewType === 'heatmap');

        if (viewType === 'path') {
            // Show path layers, hide heatmap
            this.gpxLayers.forEach(layer => {
                if (!this.map.hasLayer(layer)) {
                    this.map.addLayer(layer);
                }
            });
            if (this.heatmapLayer && this.map.hasLayer(this.heatmapLayer)) {
                this.map.removeLayer(this.heatmapLayer);
            }
        } else {
            // Show heatmap, hide paths
            this.gpxLayers.forEach(layer => {
                if (this.map.hasLayer(layer)) {
                    this.map.removeLayer(layer);
                }
            });
            if (this.heatmapLayer && !this.map.hasLayer(this.heatmapLayer)) {
                this.map.addLayer(this.heatmapLayer);
            }
        }

        if (save) this.saveSettings();
    }

    switchMapStyle(style, save = true) {
        // Remove current tile layer
        if (this.tileLayers[this.currentMapStyle]) {
            this.map.removeLayer(this.tileLayers[this.currentMapStyle]);
        }

        // Add new tile layer
        if (this.tileLayers[style]) {
            this.tileLayers[style].addTo(this.map);
            this.currentMapStyle = style;

            // Update button states
            document.querySelectorAll('.map-style-btn').forEach(btn => {
                btn.classList.toggle('active', btn.dataset.style === style);
            });

            if (save) this.saveSettings();
        }
    }

    zoomToLocation(locationKey) {
        const location = this.locations[locationKey];
        if (location) {
            this.map.setView([location[0], location[1]], location[2], {
                animate: true,
                duration: 1
            });
        }
    }

    toggleAllTracks(show) {
        if (this.currentView === 'path') {
            this.gpxLayers.forEach(layer => {
                if (show && !this.map.hasLayer(layer)) {
                    this.map.addLayer(layer);
                } else if (!show && this.map.hasLayer(layer)) {
                    this.map.removeLayer(layer);
                }
            });
        }
        this.saveSettings();
    }

    updateStats(text) {
        document.getElementById('trackCount').textContent = text;
    }

    toggleMenu() {
        const controls = document.getElementById('controls');
        controls.classList.toggle('collapsed');
    }

    saveSettings() {
        const settings = {
            viewMode: this.currentView,
            mapStyle: this.currentMapStyle,
            tracksVisible: document.getElementById('toggleTracks').checked
        };
        localStorage.setItem('gpxMapSettings', JSON.stringify(settings));
    }

    loadSettings() {
        const saved = localStorage.getItem('gpxMapSettings');
        if (saved) {
            try {
                const settings = JSON.parse(saved);

                // Store settings to apply after map initializes
                this.savedSettings = settings;
            } catch (error) {
                console.error('Error loading saved settings:', error);
            }
        }
    }

    applySettings() {
        if (!this.savedSettings) return;

        // Apply view mode
        if (this.savedSettings.viewMode) {
            this.switchView(this.savedSettings.viewMode, false);
        }

        // Apply map style
        if (this.savedSettings.mapStyle) {
            this.switchMapStyle(this.savedSettings.mapStyle, false);
        }

        // Apply tracks visibility
        if (typeof this.savedSettings.tracksVisible !== 'undefined') {
            const checkbox = document.getElementById('toggleTracks');
            checkbox.checked = this.savedSettings.tracksVisible;
            this.toggleAllTracks(this.savedSettings.tracksVisible);
        }
    }
}

// Initialize the app when DOM is ready
document.addEventListener('DOMContentLoaded', () => {
    new GPXTravelMap();
});
