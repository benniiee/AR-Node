import test from 'node:test';
import assert from 'node:assert/strict';
import { walkAlong, WALK_STEP_M, CARRY_STEP_M } from './workerGait.js';

const near = (a, b, eps = 1e-6) => Math.abs(a - b) < eps;

test('a worker covers his line at his own walking pace', () => {
    // 8 m at 1 m/s: at the far end after 8 s, back home after 16 s, at the far end again at 24 s.
    assert.ok(near(walkAlong(4, 1, 8).along, 0.5));
    assert.ok(near(walkAlong(8, 1, 8).along, 1));
    assert.ok(near(walkAlong(12, 1, 8).along, 0.5));
    assert.ok(near(walkAlong(16, 1, 8).along, 0));
    assert.ok(near(walkAlong(24, 1, 8).along, 1));
});

test('he turns round at the ends instead of teleporting', () => {
    assert.equal(walkAlong(7.9, 1, 8).dir, 1);
    assert.equal(walkAlong(8.1, 1, 8).dir, -1);
    assert.equal(walkAlong(15.9, 1, 8).dir, -1);
    assert.equal(walkAlong(16.1, 1, 8).dir, 1);
});

test('legs take one step per stride of ground walked, so the feet do not skate', () => {
    // Half a gait cycle is one step; it must equal one stride length of ground.
    const speed = 0.9;
    const length = 12;
    const t = 5;
    const cycle = walkAlong(t, speed, length).cycle;
    const stepsTaken = cycle / Math.PI;
    assert.ok(near(stepsTaken * WALK_STEP_M, t * speed, 1e-6));

    // A carrier's shorter stride covers the same ground with more, quicker steps.
    const carrying = walkAlong(t, speed, length, CARRY_STEP_M).cycle;
    assert.ok(carrying > cycle);
});

test('a pace multiplier changes the walk without breaking the step-to-ground match', () => {
    const slow = walkAlong(6, 1, 10);
    const brisk = walkAlong(6, 1.2, 10);
    assert.ok(brisk.along > slow.along);
    assert.ok(near((brisk.cycle / Math.PI) * WALK_STEP_M, 6 * 1.2, 1e-6));
});

test('with a dwell he stops at each end, legs still, before turning back', () => {
    // 8 m at 1 m/s with 2 s at each end: out 0-8, stop 8-10, back 10-18, stop 18-20.
    const stopped = walkAlong(9, 1, 8, WALK_STEP_M, 2);
    assert.ok(near(stopped.along, 1) && near(stopped.pause, 0.5) && stopped.dir === 1);
    assert.equal(walkAlong(8.5, 1, 8, WALK_STEP_M, 2).cycle, walkAlong(9.5, 1, 8, WALK_STEP_M, 2).cycle);
    const back = walkAlong(14, 1, 8, WALK_STEP_M, 2);
    assert.ok(near(back.along, 0.5) && back.dir === -1 && back.pause === -1);
    assert.ok(near(walkAlong(19, 1, 8, WALK_STEP_M, 2).pause, 0.5));
    assert.ok(near(walkAlong(24, 1, 8, WALK_STEP_M, 2).along, 0.5));
});

test('a zero-length or zero-speed line never divides by zero', () => {
    for (const [len, speed] of [[0, 1], [5, 0], [NaN, NaN], [undefined, undefined]]) {
        const g = walkAlong(3, speed, len);
        assert.ok(Number.isFinite(g.along) && Number.isFinite(g.dir) && Number.isFinite(g.cycle));
        assert.ok(g.along >= 0 && g.along <= 1);
    }
});
