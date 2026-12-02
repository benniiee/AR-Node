// Keeping construction-site workers out of buildings.
//
// A site worker walks a straight line between two points, back and forth, on a loop that runs every
// frame. Steering them around obstacles per frame would mean a collision test at 30-60 Hz for every
// worker — needless, because the geometry never moves. Instead the line is fitted once, when the scene
// is built: sample it, throw away the part that falls inside a building, and let the worker pace the
// longest clear stretch. The per-frame animation stays a plain lerp (animateCranes in RouteModel3D), so
// this costs nothing while the map is visible.
//
// Plain XZ maths on {x, z} points, no three.js, so node --test can cover it.

/**
 * Is (x, z) inside this footprint ring? Crossing-number test.
 * @param {number} x
 * @param {number} z
 * @param {{x:number,z:number}[]} ring building outline in scene coordinates
 * @returns {boolean}
 */
export function insideRing(x, z, ring) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
        const a = ring[i];
        const b = ring[j];
        if ((a.z > z) !== (b.z > z) && x < ((b.x - a.x) * (z - a.z)) / (b.z - a.z) + a.x) {
            inside = !inside;
        }
    }
    return inside;
}

/**
 * The longest stretch of `a → b` that keeps clear of every footprint.
 *
 * Sampled about once a metre, with a shoulder either side of the line, so a worker stops short of a
 * wall instead of standing in it. Returns the original ends when nothing is in the way, `null` when no
 * usable stretch is left (the caller then leaves that worker out rather than have him walk through a
 * building).
 *
 * @param {{x:number,z:number}} a
 * @param {{x:number,z:number}} b
 * @param {{x:number,z:number}[][]} blockers footprints to stay out of
 * @param {{margin?:number, minLength?:number, maxSteps?:number}} [options]
 *   margin: how far either side of the line must also be clear (metres);
 *   minLength: shortest stretch worth walking (metres);
 *   maxSteps: sampling cap, so a long line cannot cost more than a few dozen tests.
 * @returns {{a:{x:number,z:number}, b:{x:number,z:number}} | null}
 */
export function freeStretch(a, b, blockers, { margin = 0.45, minLength = 1.5, maxSteps = 40 } = {}) {
    if (!a || !b) return null;
    if (!blockers || blockers.length === 0) return { a, b };
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const length = Math.hypot(dx, dz);
    if (!(length > 0.05)) return { a, b };

    // A shoulder either side of the line and one along it, so a sample sitting exactly on a wall's
    // edge (which the crossing test reads as outside) still counts as blocked.
    const ux = dx / length;
    const uz = dz / length;
    const nx = -uz;
    const nz = ux;
    const clear = (x, z) => !blockers.some((ring) => (
        insideRing(x, z, ring)
        || insideRing(x + nx * margin, z + nz * margin, ring)
        || insideRing(x - nx * margin, z - nz * margin, ring)
        || insideRing(x + ux * margin, z + uz * margin, ring)
        || insideRing(x - ux * margin, z - uz * margin, ring)
    ));

    const steps = Math.max(2, Math.min(maxSteps, Math.round(length)));
    const at = (i) => {
        const t = i / steps;
        return { x: a.x + dx * t, z: a.z + dz * t };
    };

    // Longest run of consecutive clear samples.
    let bestFrom = -1;
    let bestTo = -1;
    let from = -1;
    for (let i = 0; i <= steps; i += 1) {
        const p = at(i);
        if (clear(p.x, p.z)) {
            if (from < 0) from = i;
            if (bestFrom < 0 || i - from > bestTo - bestFrom) {
                bestFrom = from;
                bestTo = i;
            }
        } else {
            from = -1;
        }
    }
    if (bestFrom < 0) return null;
    // A shoulder at each end as well: a sample sitting exactly on a wall's edge reads as clear in the
    // crossing test, and a worker must not stop inside the wall it is walking up to.
    const pad = margin / length;
    const t0 = bestFrom <= 0 ? 0 : bestFrom / steps + pad;
    const t1 = bestTo >= steps ? 1 : bestTo / steps - pad;
    if (t1 - t0 < minLength / length) return null;
    return {
        a: { x: a.x + dx * t0, z: a.z + dz * t0 },
        b: { x: a.x + dx * t1, z: a.z + dz * t1 },
    };
}
