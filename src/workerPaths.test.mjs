import test from 'node:test';
import assert from 'node:assert/strict';
import { insideRing, freeStretch } from './workerPaths.js';

/** A square footprint from x0..x1, z0..z1. */
const square = (x0, z0, x1, z1) => [
    { x: x0, z: z0 }, { x: x1, z: z0 }, { x: x1, z: z1 }, { x: x0, z: z1 },
];

test('a point inside and outside a square footprint', () => {
    const ring = square(-5, -5, 5, 5);
    assert.equal(insideRing(0, 0, ring), true);
    assert.equal(insideRing(4.9, -4.9, ring), true);
    assert.equal(insideRing(6, 0, ring), false);
    assert.equal(insideRing(0, -8, ring), false);
});

test('nothing in the way: the walk is left exactly as it was', () => {
    const a = { x: 0, z: 0 };
    const b = { x: 10, z: 0 };
    assert.deepEqual(freeStretch(a, b, []), { a, b });
    assert.deepEqual(freeStretch(a, b, [square(-5, 5, 5, 6)]), { a, b });
});

test('a building across the middle: the walk stops at its wall', () => {
    const out = freeStretch({ x: -10, z: 0 }, { x: 10, z: 0 }, [square(-2, -6, 2, 6)]);
    assert.ok(out, 'a clear stretch is left');
    // Both ends of the result must be outside the footprint (with the shoulder margin).
    assert.equal(insideRing(out.a.x, out.a.z, square(-2, -6, 2, 6)), false);
    assert.equal(insideRing(out.b.x, out.b.z, square(-2, -6, 2, 6)), false);
    // The longer side is the one kept: roughly the whole -10..-2 run.
    assert.ok(out.a.x < -4 && out.b.x <= -2, `kept ${out.a.x}..${out.b.x}`);
});

test('the shoulder keeps a walk off a wall it runs alongside', () => {
    const wall = square(-1, -20, 1, 20);
    // A line 0.1 m from the wall: inside the shoulder, so it must be moved out or dropped.
    const out = freeStretch({ x: 0.6, z: -6 }, { x: 0.6, z: 6 }, [wall], { margin: 0.45 });
    assert.equal(out, null, 'too close to the wall to walk along');
    const clear = freeStretch({ x: 3, z: -6 }, { x: 3, z: 6 }, [wall], { margin: 0.45 });
    assert.ok(clear, 'far enough away to keep walking');
});

test('a walk entirely inside a building is dropped', () => {
    assert.equal(freeStretch({ x: -1, z: 0 }, { x: 1, z: 0 }, [square(-6, -6, 6, 6)]), null);
});

test('a stretch too short to read is dropped', () => {
    // Only ~1 m of clear line before the wall.
    assert.equal(freeStretch({ x: -1.2, z: 0 }, { x: 10, z: 0 }, [square(0, -6, 8, 6)]), null);
});

test('two buildings: the gap between them is what gets walked', () => {
    const out = freeStretch(
        { x: -10, z: 0 },
        { x: 10, z: 0 },
        [square(-8, -4, -3, 4), square(3, -4, 8, 4)],
    );
    assert.ok(out);
    assert.ok(out.a.x > -3 && out.b.x < 3, `kept ${out.a.x}..${out.b.x}`);
});
