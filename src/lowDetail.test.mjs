import test from 'node:test';
import assert from 'node:assert/strict';
import { isSlowDevice, SLOW_DRAW_MS, MIN_FPS, lowDetail } from './lowDetail.js';

test('a device is slow when the full map draws slowly or the frames drop after it', () => {
    assert.equal(isSlowDevice({ drawMs: 120, fps: 60 }), false);
    assert.equal(isSlowDevice({ drawMs: SLOW_DRAW_MS + 1, fps: 60 }), true);
    assert.equal(isSlowDevice({ drawMs: 120, fps: MIN_FPS - 1 }), true);
});

test('without storage (tests, private mode) low detail starts off', () => {
    assert.equal(lowDetail(), false);
});
