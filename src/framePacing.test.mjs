import test from 'node:test';
import assert from 'node:assert/strict';
import { FRAME_MS, TARGET_FPS, isDue, renderPixelRatio } from './framePacing.js';

test('aims for 30 frames a second', () => {
    assert.equal(TARGET_FPS, 30);
    assert.equal(Math.round(FRAME_MS * 100) / 100, 33.33);
});

test('a 60 Hz screen draws every other frame', () => {
    // rAF timestamps on a 60 Hz display: 16.67 ms apart.
    const ticks = [0, 16.666, 33.333, 50, 66.666, 83.333, 100];
    const drawn = [];
    let last = -Infinity;
    for (const now of ticks) {
        if (isDue(now, last)) {
            drawn.push(now);
            last = now;
        }
    }
    assert.deepEqual(drawn.map((t) => Math.round(t)), [0, 33, 67, 100]);
});

test('a 144 Hz screen draws about 29 frames a second', () => {
    const ticks = Array.from({ length: 145 }, (_, i) => (i * 1000) / 144);
    let last = -Infinity;
    let count = 0;
    for (const now of ticks) {
        if (isDue(now, last)) {
            count += 1;
            last = now;
        }
    }
    assert.ok(count >= 28 && count <= 30, `drew ${count} frames in a second`);
});

test('a slow 20 fps screen is never made slower', () => {
    let last = -Infinity;
    let count = 0;
    for (let i = 0; i < 20; i += 1) {
        const now = i * 50;
        if (isDue(now, last)) {
            count += 1;
            last = now;
        }
    }
    assert.equal(count, 20);
});

test('skipped time lands in the next frame, so motion keeps its real speed', () => {
    let last = -Infinity;
    let dt = 0;
    const ticks = [0, 16.666, 33.333, 50, 66.666];
    for (const now of ticks) {
        if (!isDue(now, last)) continue;
        dt = last === -Infinity ? 0 : (now - last) / 1000;
        last = now;
    }
    // The last drawn frame is at 66.666 having skipped 50: two ticks of time, not one.
    assert.ok(Math.abs(dt - 0.0333) < 0.002, `dt was ${dt}`);
});

test('the render pixel ratio is capped, never raised', () => {
    const original = globalThis.window;
    globalThis.window = { devicePixelRatio: 2 };
    assert.equal(renderPixelRatio(), 1.5);
    globalThis.window = { devicePixelRatio: 1.25 };
    assert.equal(renderPixelRatio(), 1.25);
    globalThis.window = undefined;
    assert.equal(renderPixelRatio(), 1);
    globalThis.window = original;
});
