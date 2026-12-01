/**
 * Frame pacing for the views that animate on their own: the 3D sky over the map, the tower cranes,
 * and the 3D scenes that redraw while something moves in them.
 *
 * A browser runs requestAnimationFrame at the screen's refresh rate (60, 120, 144 Hz...). None of
 * these need that: the clouds drift a few centimetres a frame, a crane slews a fraction of a degree,
 * and a static map spends the whole budget compositing a full-screen WebGL canvas for a picture that
 * barely changed. Drawing them at FRAME_MS instead is the single biggest saving on a weak phone or a
 * laptop on battery: half the frames, the same look.
 *
 * Ask with `isDue(now, last)`, keep the returned `last` and pass it back next time. A loop that skips
 * a frame must not advance its own `last`: the skipped time then lands in the next frame's dt, so the
 * animation keeps its real speed instead of running at half speed.
 */

/** Frames per second the self-animating views aim for. */
export const TARGET_FPS = 30;

/** The same as a frame interval in milliseconds. */
export const FRAME_MS = 1000 / TARGET_FPS;

/**
 * Whether a frame is due at `now`, given the `now` of the frame that last drew something.
 * The half-millisecond tolerance absorbs rAF timestamps that land just under the interval
 * (a 60 Hz screen reports 16.67 ms, so 33.33 would never quite be reached on the second tick).
 */
export function isDue(now, last, intervalMs = FRAME_MS) {
    return now - last >= intervalMs - 0.5;
}

/**
 * The device pixel ratio to render a canvas at, capped.
 *
 * A full-screen 3D layer at a 2x ratio draws four times the pixels of 1x for a difference nobody
 * can see through a soft, semi-transparent cloud; 1.5 keeps it crisp and cuts the fill by ~44%.
 */
export function renderPixelRatio(cap = 1.5) {
    const dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
    return Math.min(dpr, cap);
}
