/**
 * GPX parsing and geometry helpers (shared by app and tests).
 */

export const PERF_POINT_WARN = 50_000;
export const PERF_POINT_SIMPLIFY_TARGET = 25_000;

/** @param {Element} node @param {string} localName @param {Element[]} [out] */
export function collectByLocalName(node, localName, out = []) {
    if (node.nodeType === 1) {
        if (node.localName === localName) out.push(node);
        for (const child of node.children) {
            collectByLocalName(child, localName, out);
        }
    }
    return out;
}

/** @param {Element} el */
function childTextLocal(el, localName) {
    for (const child of el.children) {
        if (child.localName === localName) return child.textContent?.trim() ?? '';
    }
    return '';
}

/** @param {Element} pt */
export function parseTrkptLike(pt) {
    const lat = parseFloat(pt.getAttribute('lat'));
    const lon = parseFloat(pt.getAttribute('lon'));
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    const timeEl = collectByLocalName(pt, 'time')[0];
    const raw = timeEl?.textContent?.trim();
    const t = raw ? Date.parse(raw) : NaN;
    const time = Number.isFinite(t) ? t : null;
    return { lat, lng: lon, time };
}

/**
 * @param {string} gpxText
 * @returns {{ error: string | null, segments: Array<Array<{ lat: number, lng: number, time: number | null }>>, waypoints: Array<{ lat: number, lng: number, name: string, ele: string }> }}
 */
export function parseGPX(gpxText) {
    const parser = new DOMParser();
    const xmlDoc = parser.parseFromString(gpxText, 'text/xml');
    if (xmlDoc.getElementsByTagName('parsererror').length > 0) {
        return { error: 'Invalid GPX (XML parse error)', segments: [], waypoints: [] };
    }

    /** @type {Array<Array<{ lat: number, lng: number, time: number | null }>>} */
    const segments = [];

    const trksegs = collectByLocalName(xmlDoc.documentElement, 'trkseg');
    for (const seg of trksegs) {
        const pts = collectByLocalName(seg, 'trkpt')
            .map(parseTrkptLike)
            .filter(Boolean);
        if (pts.length > 0) segments.push(pts);
    }

    const trks = collectByLocalName(xmlDoc.documentElement, 'trk');
    for (const trk of trks) {
        const hasSeg = collectByLocalName(trk, 'trkseg').length > 0;
        if (hasSeg) continue;
        const pts = collectByLocalName(trk, 'trkpt')
            .map(parseTrkptLike)
            .filter(Boolean);
        if (pts.length > 0) segments.push(pts);
    }

    if (segments.length === 0) {
        const rtepts = collectByLocalName(xmlDoc.documentElement, 'rtept')
            .map(parseTrkptLike)
            .filter(Boolean);
        if (rtepts.length > 0) segments.push(rtepts);
    }

    /** @type {Array<{ lat: number, lng: number, name: string, ele: string }>} */
    const waypoints = [];
    for (const w of collectByLocalName(xmlDoc.documentElement, 'wpt')) {
        const lat = parseFloat(w.getAttribute('lat'));
        const lon = parseFloat(w.getAttribute('lon'));
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
        const name = childTextLocal(w, 'name');
        const ele = childTextLocal(w, 'ele');
        waypoints.push({ lat, lng: lon, name, ele });
    }

    return { error: null, segments, waypoints };
}

/** @param {[number, number]} a @param {[number, number]} b */
export function haversineMeters(a, b) {
    const R = 6371000;
    const [lat1, lon1] = a;
    const [lat2, lon2] = b;
    const p1 = (lat1 * Math.PI) / 180;
    const p2 = (lat2 * Math.PI) / 180;
    const dp = ((lat2 - lat1) * Math.PI) / 180;
    const dl = ((lon2 - lon1) * Math.PI) / 180;
    const x =
        Math.sin(dp / 2) * Math.sin(dp / 2) +
        Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) * Math.sin(dl / 2);
    return 2 * R * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x));
}

/**
 * @param {Array<Array<{ lat: number, lng: number, time: number | null }>>} segments
 * @returns {{ meters: number, timeStart: number | null, timeEnd: number | null }}
 */
export function segmentStats(segments) {
    let meters = 0;
    /** @type {number[]} */
    const times = [];
    for (const seg of segments) {
        for (let i = 0; i < seg.length; i++) {
            if (seg[i].time != null) times.push(seg[i].time);
            if (i > 0) {
                meters += haversineMeters(
                    [seg[i - 1].lat, seg[i - 1].lng],
                    [seg[i].lat, seg[i].lng]
                );
            }
        }
    }
    times.sort((a, b) => a - b);
    const timeStart = times.length ? times[0] : null;
    const timeEnd = times.length ? times[times.length - 1] : null;
    return { meters, timeStart, timeEnd };
}

/** @param {number} m */
export function formatDistance(m) {
    if (m >= 1000) return `${(m / 1000).toFixed(1)} km`;
    return `${Math.round(m)} m`;
}

/** @param {number | null} ms */
export function formatDuration(ms) {
    if (ms == null || !Number.isFinite(ms)) return '—';
    const s = Math.max(0, Math.round(ms / 1000));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    if (h > 0) return `${h}h ${m}m`;
    if (m > 0) return `${m}m`;
    return `${s}s`;
}

/**
 * Uniform stride decimation (display-only).
 * @param {Array<{ lat: number, lng: number, time: number | null }>} pts
 * @param {number} maxPoints
 */
export function simplifyRing(pts, maxPoints) {
    if (pts.length <= maxPoints) return pts;
    const stride = Math.ceil(pts.length / maxPoints);
    const out = [];
    for (let i = 0; i < pts.length; i += stride) out.push(pts[i]);
    const last = pts[pts.length - 1];
    if (out[out.length - 1] !== last) out.push(last);
    return out;
}

/**
 * @param {Array<Array<{ lat: number, lng: number, time: number | null }>>} segments
 * @param {number} maxTotalPoints
 */
export function simplifySegments(segments, maxTotalPoints) {
    let total = 0;
    for (const s of segments) total += s.length;
    if (total <= maxTotalPoints) return segments;
    const budget = Math.max(2, Math.floor(maxTotalPoints / Math.max(1, segments.length)));
    return segments.map(s => simplifyRing(s, budget));
}
