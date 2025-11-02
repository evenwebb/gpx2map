# GPX Travel Map

A beautiful, interactive web application to visualize your GPX location history on a map. Perfect for tracking your travels across Cornwall, the UK, Europe, and the world!

## Features

- **Dual Visualization Modes**
  - Path View: See individual tracks as colored lines
  - Heatmap View: See density of visited locations

- **Quick Zoom Presets**
  - World, Europe, UK, England, Scotland, Wales, Cornwall
  - Smooth animated transitions

- **Interactive Map**
  - Click on tracks to see details
  - Zoom and pan freely
  - Scale indicator

- **Automatic GPX Loading**
  - Place your GPX files in the `gpx/` folder
  - Files load automatically when you open the app

## Setup Instructions

### 1. Add Your GPX Files

1. Export your location history as GPX files (from Google Timeline, Strava, Garmin, etc.)
2. Place all your `.gpx` files in the `gpx/` folder
3. Update the `gpx/manifest.json` file with your filenames

Example `gpx/manifest.json`:
```json
{
  "files": [
    "2023-holiday-france.gpx",
    "2024-cornwall-walks.gpx",
    "london-trip.gpx"
  ]
}
```

### 2. Exporting GPX from Google Location History

If you have Google Location History:

1. Go to [Google Takeout](https://takeout.google.com/)
2. Deselect all, then select only "Location History"
3. Choose "JSON" format (you'll convert this to GPX)
4. Download your archive

To convert JSON to GPX:
- Use [Google Location History Converter](https://locationhistoryformat.com/)
- Or use command-line tools like `gpsbabel`

### 3. Running the Application

**Option A: Using a Local Server (Recommended)**

You need a local web server because browsers block file:// access to local files.

Using Python (if installed):
```bash
# Python 3
python -m http.server 8000

# Python 2
python -m SimpleHTTPServer 8000
```

Using Node.js (if installed):
```bash
npx http-server -p 8000
```

Using PHP (if installed):
```bash
php -S localhost:8000
```

Then open your browser to: `http://localhost:8000`

**Option B: Using Live Server (VS Code)**

1. Install the "Live Server" extension in VS Code
2. Right-click on `index.html`
3. Select "Open with Live Server"

### 4. Using the Application

- **View Mode Toggle**: Switch between paths and heatmap views
- **Quick Zoom Buttons**: Jump to preset locations
- **Show All Tracks**: Toggle track visibility
- **Map Controls**: Click and drag to pan, scroll to zoom

## File Structure

```
gpx-to-map/
├── index.html          # Main application page
├── css/
│   └── style.css      # Styling and layout
├── js/
│   └── app.js         # Application logic
├── gpx/
│   ├── manifest.json  # List of GPX files to load
│   ├── *.gpx          # Your GPX track files
└── README.md          # This file
```

## Customization

### Adding New Location Presets

Edit `js/app.js` and add to the `locations` object:

```javascript
locations = {
    world: [20, 0, 2],
    europe: [50, 10, 4],
    // Add your own:
    spain: [40.4, -3.7, 6],  // [latitude, longitude, zoom]
    tokyo: [35.6, 139.7, 10]
};
```

Then add a button in `index.html`:

```html
<button class="btn location-btn" data-location="spain">Spain</button>
```

### Changing Track Colors

Edit the `colors` array in `js/app.js`:

```javascript
this.colors = ['#e74c3c', '#3498db', '#2ecc71', ...];
```

### Adjusting Heatmap Settings

In `js/app.js`, modify the `createHeatmapLayer()` method:

```javascript
this.heatmapLayer = L.heatLayer(heatData, {
    radius: 15,      // Size of heat points
    blur: 20,        // Blur amount
    maxZoom: 13,     // Max zoom for heat effect
    gradient: {      // Color gradient
        0.0: 'blue',
        0.5: 'lime',
        1.0: 'red'
    }
});
```

## Tips for Best Results

1. **Large Files**: If you have years of location history, consider splitting into smaller files by year or region
2. **Performance**: The heatmap view performs better with many data points
3. **Privacy**: This app runs entirely in your browser - your location data never leaves your computer
4. **Backup**: Keep backups of your original GPX files

## Troubleshooting

**"No GPX files loaded" message:**
- Make sure you're running a local web server (not opening the file directly)
- Check that `gpx/manifest.json` exists and lists your files correctly
- Verify your GPX files are in the `gpx/` folder

**Tracks not appearing:**
- Open browser console (F12) to check for errors
- Verify your GPX files are valid XML
- Try with the example files first to confirm the app works

**Map not loading:**
- Check your internet connection (map tiles are loaded from OpenStreetMap)
- Clear browser cache and reload

## Technologies Used

- [Leaflet.js](https://leafletjs.com/) - Interactive mapping library
- [Leaflet.heat](https://github.com/Leaflet/Leaflet.heat) - Heatmap visualization
- [OpenStreetMap](https://www.openstreetmap.org/) - Map tiles and data

## License

Free to use and modify for personal use.

## Credits

Built for tracking travels across Cornwall and beyond!
