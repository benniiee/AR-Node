// The pace of a construction-site worker, on the 2.5D map and in the 3D route model.
//
// A worker paces a straight line back and forth. The walk used to come from one number: position and
// legs were both driven by `t * 13 * speed`, which walked a ten-metre line in about a second — a
// sprint across the site. Here the two are separated the way a real walk separates them:
//
//   position  moves at `speed` metres a second and turns round at the ends of the line;
//   legs      take one step per `step` metres actually covered, so the feet never skate on the ground.
//
// Plain maths, no Leaflet and no three.js, so node --test covers it.

/** Metres a walking worker covers per step: an ordinary stride. */
export const WALK_STEP_M = 0.62;
/** A shorter stride under a load, so a carrier walks slower and steps quicker. */
export const CARRY_STEP_M = 0.5;

/**
 * Where a worker is on his line at `timeSec`, and how far his legs have got.
 *
 * `along` runs 0 (end a) → 1 (end b) → 0, `dir` is +1 on the way out and -1 on the way back, and
 * `cycle` is the gait in radians: `Math.sin(cycle)` is the stride, `Math.cos(cycle)` its speed, and
 * one full turn of the cycle is two steps — one per `step` metres walked.
 *
 * @param {number} timeSec seconds, with the worker's own phase already added
 * @param {number} speed metres a second along the line
 * @param {number} length metres between the two ends
 * @param {number} [step] metres per step
 * @param {number} [dwell] seconds he stands at each end (to pick up or set down a load) before
 *   turning back; `pause` is then 0 → 1 through that stop and -1 while walking. 0 = no stop.
 * @returns {{ along: number, dir: number, cycle: number, length: number, speed: number, pause: number }}
 */
export function walkAlong(timeSec, speed, length, step = WALK_STEP_M, dwell = 0) {
    const len = Math.max(0.2, Number(length) || 0.2);
    const v = Math.max(0.01, Number(speed) || 0.01);
    const stride = Math.max(0.15, Number(step) || WALK_STEP_M);
    const time = Number(timeSec) || 0;
    const stop = Math.max(0, Number(dwell) || 0);
    // One leg of the walk takes len / v seconds, then he stands `stop` seconds at its end.
    const legSec = len / v;
    const roundSec = 2 * (legSec + stop);
    const trips = Math.floor(time / roundSec);
    let rest = time - trips * roundSec;
    // Ground covered by the finished round trips; the current one adds below.
    let walked = trips * 2 * len;
    let along;
    let dir;
    let pause = -1;
    if (rest < legSec) {
        along = rest / legSec;
        dir = 1;
        walked += rest * v;
    } else if ((rest -= legSec) < stop) {
        along = 1;
        dir = 1;
        pause = rest / stop;
        walked += len;
    } else if ((rest -= stop) < legSec) {
        along = 1 - rest / legSec;
        dir = -1;
        walked += len + rest * v;
    } else {
        along = 0;
        dir = -1;
        pause = (rest - legSec) / stop;
        walked += 2 * len;
    }
    return {
        along,
        dir,
        // One step per stride of ground actually walked: standing still, the legs stand still.
        cycle: (walked / stride) * Math.PI,
        length: len,
        speed: v,
        pause,
    };
}
