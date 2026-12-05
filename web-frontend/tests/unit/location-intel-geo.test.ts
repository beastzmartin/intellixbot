import { describe, it } from 'node:test';
import assert from 'node:assert';
import { chooseRenderer, clusterPoints, ESTIMATED_ROUTE_LABEL, fitView, formatDistance, formatDuration, positionAt, project, unproject, visibleTiles } from '../../src/lib/location-intel/geo-math.ts';

describe('location intelligence map maths', () => {
  it('projects and unprojects Web Mercator coordinates', () => {
    const p = project(25.2048, 55.2708, 12);
    const back = unproject(p.x, p.y, 12);
    assert.ok(Math.abs(back.latitude - 25.2048) < 1e-9);
    assert.ok(Math.abs(back.longitude - 55.2708) < 1e-9);
    assert.deepStrictEqual(project(0, -180, 0), { x: 0, y: 128 });
  });

  it('clusters nearby markers and keeps far ones apart', () => {
    const items = [
      { id: 'a', latitude: 25.2, longitude: 55.27 },
      { id: 'b', latitude: 25.2001, longitude: 55.2701 },
      { id: 'c', latitude: 24.4, longitude: 54.4 },
    ];
    const low = clusterPoints(items, 8);
    assert.strictEqual(low.length, 2);
    const high = clusterPoints(items, 19);
    assert.strictEqual(high.length, 3);
  });

  it('fits a view around points', () => {
    const v = fitView([{ latitude: 25.2, longitude: 55.27 }, { latitude: 25.3, longitude: 55.4 }], 800, 600);
    assert.ok(v.zoom >= 10 && v.zoom <= 13, `zoom ${v.zoom}`);
    assert.ok(Math.abs(v.center.latitude - 25.25) < 1e-9);
  });

  it('builds tile URLs only from {z}/{x}/{y}/{s}', () => {
    const tiles = visibleTiles('https://t.example/{s}/{z}/{x}/{y}.png', { latitude: 0, longitude: 0 }, 2, 512, 512);
    assert.ok(tiles.length >= 4);
    assert.ok(tiles.every((t) => /^https:\/\/t\.example\/[abc]\/2\/\d\/\d\.png$/.test(t.url)));
  });

  it('never interpolates playback between readings', () => {
    const pts = [{ t: '2026-12-01T08:00:00Z' }, { t: '2026-12-01T08:10:00Z' }, { t: '2026-12-01T09:00:00Z' }];
    assert.strictEqual(positionAt(pts, Date.parse('2026-12-01T07:59:00Z')).point, null);
    assert.strictEqual(positionAt(pts, Date.parse('2026-12-01T08:35:00Z')).index, 1);
    assert.strictEqual(positionAt(pts, Date.parse('2026-12-01T09:00:00Z')).index, 2);
  });

  it('formats distances and durations', () => {
    assert.strictEqual(formatDistance(850), '850 m');
    assert.strictEqual(formatDistance(12_400), '12 km');
    assert.strictEqual(formatDuration(3_900), '1 h 5 min');
  });

  it('uses Google only with a browser key and until it fails', () => {
    assert.strictEqual(chooseRenderer({ provider: 'GOOGLE_MAPS', browserApiKey: 'k' }, false), 'GOOGLE');
    assert.strictEqual(chooseRenderer({ provider: 'GOOGLE_MAPS', browserApiKey: 'k' }, true), 'SVG');
    assert.strictEqual(chooseRenderer({ provider: 'GOOGLE_MAPS', browserApiKey: null }, false), 'SVG');
    assert.strictEqual(chooseRenderer({ provider: 'XYZ' }, false), 'SVG');
    assert.strictEqual(chooseRenderer(null, false), 'SVG');
  });

  it('labels estimated routes as not recorded', () => {
    assert.match(ESTIMATED_ROUTE_LABEL, /not recorded/);
  });
});
