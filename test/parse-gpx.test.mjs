import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const dom = new JSDOM('');
globalThis.DOMParser = dom.window.DOMParser;

const {
    parseGPX,
    segmentStats,
    haversineMeters,
    simplifyRing,
    formatDistance,
    parseElevationToMeters,
} = await import('../js/gpx.js');

test('parseGPX returns error for invalid XML', () => {
    const r = parseGPX('<nope');
    assert.ok(r.error);
    assert.equal(r.segments.length, 0);
});

test('parseGPX reads trkpt, time, and wpt', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1">
  <trk><name>T</name><trkseg>
    <trkpt lat="50.0" lon="-4.0"><ele>12</ele><time>2020-06-01T10:00:00Z</time></trkpt>
    <trkpt lat="50.001" lon="-4.0"><ele>20</ele><time>2020-06-01T11:00:00Z</time></trkpt>
  </trkseg></trk>
  <wpt lat="51" lon="-3"><name>Cafe</name><ele>12</ele></wpt>
</gpx>`;
    const r = parseGPX(xml);
    assert.equal(r.error, null);
    assert.equal(r.segments.length, 1);
    assert.equal(r.segments[0].length, 2);
    assert.equal(r.segments[0][0].time, Date.parse('2020-06-01T10:00:00Z'));
    assert.equal(r.segments[0][0].ele, 12);
    assert.equal(r.waypoints.length, 1);
    assert.equal(r.waypoints[0].name, 'Cafe');
});

test('parseGPX reads rtept when no track segments', () => {
    const xml = `<?xml version="1.0"?><gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1">
  <rte><rtept lat="10" lon="20"></rtept><rtept lat="10.1" lon="20"></rtept></rte>
</gpx>`;
    const r = parseGPX(xml);
    assert.equal(r.error, null);
    assert.equal(r.segments.length, 1);
    assert.equal(r.segments[0].length, 2);
});

test('parseGPX reads trkpt directly under trk when trkseg is absent', () => {
    const xml = `<?xml version="1.0"?><gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1">
  <trk><trkpt lat="1" lon="2"></trkpt><trkpt lat="1.1" lon="2.1"></trkpt></trk>
</gpx>`;
    const r = parseGPX(xml);
    assert.equal(r.error, null);
    assert.equal(r.segments.length, 1);
    assert.equal(r.segments[0].length, 2);
});

test('segmentStats aggregates distance and times', () => {
    const segments = [
        [
            { lat: 0, lng: 0, time: 1000, ele: 10 },
            { lat: 0, lng: 1, time: 2000, ele: 25 },
        ],
    ];
    const st = segmentStats(segments);
    assert.ok(st.meters > 0);
    assert.equal(st.timeStart, 1000);
    assert.equal(st.timeEnd, 2000);
    assert.equal(st.ascent, 15);
    assert.equal(st.descent, 0);
    assert.equal(st.eleMax, 25);
});

test('haversineMeters is zero for identical points', () => {
    assert.equal(haversineMeters([10, 20], [10, 20]), 0);
});

test('simplifyRing preserves endpoints when decimating', () => {
    const pts = Array.from({ length: 100 }, (_, i) => ({ lat: i, lng: 0, time: null }));
    const out = simplifyRing(pts, 10);
    assert.ok(out.length <= 12);
    assert.equal(out[0].lat, 0);
    assert.equal(out[out.length - 1].lat, 99);
});

test('formatDistance formats km and m', () => {
    assert.match(formatDistance(500), /m$/);
    assert.match(formatDistance(1500), /km/);
});

test('parseElevationToMeters parses numbers and ft suffix', () => {
    assert.equal(parseElevationToMeters('120'), 120);
    assert.equal(parseElevationToMeters(' 45.5 '), 45.5);
    assert.ok(Math.abs(parseElevationToMeters('1000 ft') - 304.8) < 0.01);
    assert.equal(parseElevationToMeters(''), null);
    assert.equal(parseElevationToMeters('nope'), null);
});
