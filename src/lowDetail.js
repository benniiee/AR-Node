// Low detail, for slower phones (the /map menu): the 2D map and the 3D views leave out what costs the most
// to draw and animate (construction workers, cranes and scaffolding, tree crowns built from many puffs, pond
// fish, soft shadows, the cloud layer) and draw the 3D views at standard resolution. Kept on the phone.
// Chosen in the menu, or, until someone does, by timing the first map draw on this device (judgeDevice).
const KEY = 'arnode.lowDetail';
const AUTO_KEY = 'arnode.lowDetailAuto';

/** Slower than this to draw the full map once, or smoother than MIN_FPS after it, and the device is slow. */
export const SLOW_DRAW_MS = 400;
export const MIN_FPS = 30;

const read = (key) => {
    try {
        return localStorage.getItem(key);
    } catch {
        return null; // No storage (private mode, tests): full detail.
    }
};
const write = (key, value) => {
    try {
        localStorage.setItem(key, value);
    } catch {
        // For this visit only.
    }
};

let chosen = read(KEY);
let on = chosen !== null ? chosen === '1' : read(AUTO_KEY) === '1';

/** Is low detail on? Read when drawing, so a redraw after setLowDetail() follows it. */
export const lowDetail = () => on;

/** Was it set by hand in the menu (not by the automatic check)? */
export const lowDetailChosen = () => chosen !== null;

export function setLowDetail(value) {
    on = Boolean(value);
    chosen = on ? '1' : '0';
    write(KEY, chosen);
}

/** The verdict from one timing: the full map's draw time and the frame rate just after it. */
export const isSlowDevice = ({ drawMs, fps }) => drawMs > SLOW_DRAW_MS || fps < MIN_FPS;

/**
 * Once per device, while nobody has chosen in the menu: given how long the full-detail map took to draw,
 * count frames for 2 s (the crews and cranes moving) and keep the verdict. Resolves true when it turned
 * low detail on (the caller reloads, since the map's renderer is picked when it is made).
 */
export function judgeDevice(drawMs) {
    if (chosen !== null || read(AUTO_KEY) !== null || on || typeof requestAnimationFrame !== 'function') return Promise.resolve(false);
    return new Promise((done) => {
        const start = performance.now();
        let frames = 0;
        const tick = (now) => {
            if (document.hidden) { done(false); return; } // No frames in the background: try next visit.
            frames += 1;
            if (now - start < 2000) { requestAnimationFrame(tick); return; }
            const slow = isSlowDevice({ drawMs, fps: (frames * 1000) / (now - start) });
            write(AUTO_KEY, slow ? '1' : '0');
            if (slow) on = true;
            done(slow);
        };
        requestAnimationFrame(tick);
    });
}
