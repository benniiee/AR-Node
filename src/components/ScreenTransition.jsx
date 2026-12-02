import React, { useCallback, useEffect, useRef, useState } from 'react';
import BrandLogo from './BrandLogo';
import { C, TYPE, MOTION } from '../uiTokens';

/**
 * A short cover for swapping whole screens (sign in, sign out, visitor -> sign-in screen), so the
 * change reads as one deliberate step instead of the page snapping to a different app.
 *
 * `run(message, swap)`: the overlay fades in over the old screen (enter 200 ms, ease-out), `swap`
 * runs underneath it, the overlay holds just long enough not to flash, then fades out (140 ms,
 * ease-in: leaving is quicker than arriving). Reduced motion keeps the fade and drops the scale.
 * Pointer input is held only while the cover is up, so a second tap cannot start a second swap.
 */
const ENTER_MS = 200;
const EXIT_MS = 140;
const MIN_VISIBLE_MS = 420;

const sleep = (ms) => new Promise((resolve) => { window.setTimeout(resolve, ms); });

export function useScreenTransition() {
    const [cover, setCover] = useState(null); // { message, phase: 'in' | 'out' }
    const busy = useRef(false);
    const alive = useRef(true);
    useEffect(() => () => { alive.current = false; }, []);

    const run = useCallback(async (message, swap) => {
        if (busy.current) return;
        busy.current = true;
        const shownAt = performance.now();
        setCover({ message, phase: 'in' });
        try {
            await sleep(ENTER_MS);
            await swap();
            // Two frames: the new screen has mounted and painted before the cover lifts.
            await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            await sleep(Math.max(0, MIN_VISIBLE_MS - (performance.now() - shownAt)));
        } finally {
            if (alive.current) setCover((c) => (c ? { ...c, phase: 'out' } : c));
            await sleep(EXIT_MS);
            if (alive.current) setCover(null);
            busy.current = false;
        }
    }, []);

    const overlay = cover ? (
        <div className={`screen-cover is-${cover.phase}`} role="status" aria-live="polite">
            <style>{COVER_CSS}</style>
            <div className="screen-cover-card">
                <BrandLogo size={52} />
                <span className="screen-cover-text">{cover.message}</span>
                <span className="screen-cover-bar" aria-hidden="true" />
            </div>
        </div>
    ) : null;

    return { run, overlay, busy: Boolean(cover) };
}

const COVER_CSS = `
    .screen-cover {
        position: fixed; inset: 0; z-index: 100000; display: grid; place-items: center;
        background: ${C.page}; color: ${C.white};
        animation: screenCoverIn ${ENTER_MS}ms ${MOTION.out} both;
    }
    .screen-cover.is-out { animation: screenCoverOut ${EXIT_MS}ms ${MOTION.in} both; pointer-events: none; }
    .screen-cover-card {
        display: flex; flex-direction: column; align-items: center; gap: 14px;
        animation: screenCoverCard ${ENTER_MS}ms ${MOTION.out} both;
    }
    .screen-cover-text { font-size: ${TYPE.sub}; font-weight: 700; color: ${C.text}; }
    .screen-cover-bar {
        position: relative; width: 120px; height: 3px; overflow: hidden; border-radius: 3px;
        background: rgba(255, 255, 255, 0.10);
    }
    .screen-cover-bar::after {
        content: ''; position: absolute; inset: 0; width: 40%; border-radius: inherit; background: ${C.brandAccent};
        animation: screenCoverBar 900ms linear infinite;
    }
    @keyframes screenCoverIn { from { opacity: 0; } }
    @keyframes screenCoverOut { to { opacity: 0; } }
    @keyframes screenCoverCard { from { opacity: 0; transform: scale(0.96); } }
    @keyframes screenCoverBar { from { transform: translateX(-100%); } to { transform: translateX(250%); } }
    @media (prefers-reduced-motion: reduce) {
        .screen-cover-card { animation-name: screenCoverIn; }
        .screen-cover-bar::after { animation: none; width: 100%; opacity: 0.6; }
    }
`;
