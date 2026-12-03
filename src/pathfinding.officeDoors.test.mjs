import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeRoute } from './pathfinding.js';
import { buildingTargets } from './buildingDestinations.js';

// A covered court 30 x 20 m: its main entrance on the west wall, and offices along the south wall that
// open straight onto the walkway outside (the Scholarship Office), not into the court.
const LAT = 6.913;
const LNG = 122.061;
const dLat = (m) => m / 111320;
const dLng = (m) => m / (111320 * Math.cos((LAT * Math.PI) / 180));
const at = (e, n) => ({ latitude: LAT + dLat(n), longitude: LNG + dLng(e) });
const ll = (e, n) => ({ lat: LAT + dLat(n), lng: LNG + dLng(e) });
const node = (id, e, n, extra = {}) => ({ id, type: 'route', floor_level: 0, elevation: 0, path_type: 'outside', ...at(e, n), ...extra });
const room = (id, e, n, name) => node(id, e, n, { type: 'location', name, building_id: 1, path_type: 'inside' });

const court = {
    id: 1, name: 'Pickleball Court', status: 'existing',
    polygon: [ll(0, 0), ll(30, 0), ll(30, 20), ll(0, 20)],
    doors: [
        { ...ll(0, 10), width_m: 3 },
        { ...ll(20, 0), width_m: 1, node_id: 20 },
    ],
};
const nodes = [
    node(1, -5, 10), node(2, -5, -4), node(3, 20, -4), node(4, 35, -4),
    node(10, 5, 10, { building_id: 1, path_type: 'inside' }), node(11, 15, 6, { building_id: 1, path_type: 'inside' }),
    room(20, 20, 2, 'Scholarship Office'),
    room(21, 15, 15, 'Court storage'),
];
const ids = (r) => r.path.map((p) => p.id).filter((x) => x != null && x !== '__user__');
const from = at(35, -6);

test('an office with its own outside door is reached through that door, not across the court', () => {
    const r = computeRoute(nodes, 20, from.latitude, from.longitude, 0, [], { buildings: [court] });
    assert.equal(r.success, true);
    assert.ok(!ids(r).includes(10) && !ids(r).includes(11), `walked through the court: ${ids(r)}`);
    assert.ok(r.path.some((p) => p.name === 'Scholarship Office door'), 'goes in by the office door');
});

test("the office's door is no way into the court", () => {
    const r = computeRoute(nodes, 21, from.latitude, from.longitude, 0, [], { buildings: [court] });
    assert.equal(r.success, true);
    assert.ok(!ids(r).includes(20), `cut through the office: ${ids(r)}`);
    assert.ok(ids(r).includes(-101), `expected the main entrance on the west, got ${ids(r)}`);
});

test('a route to the building ends at its entrance, not at an office door', () => {
    assert.deepEqual(buildingTargets(court, nodes), [-101]);
});
