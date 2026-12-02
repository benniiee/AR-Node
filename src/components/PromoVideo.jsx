import React, { useEffect, useRef, useState } from 'react';
import BrandLogo from './BrandLogo';
import { C, TYPE, TAP } from '../uiTokens';

/**
 * The sign-in page's left panel: a short product film of ARNode (public/media/arnode-promo.mp4, 18 s,
 * looping): the app on a phone over real campus photos (search, 3D walk, AR camera), then the admin
 * console on a laptop. It is rendered from the app's own screenshots and real campus photos, not stock footage.
 *
 * - Wide screens only (900px and up). The video element is not even created on a phone, so a phone
 *   never downloads it.
 * - Reduced motion: the still poster, no playback.
 * - Motion over 5 s gets a pause control (docs/frontend/MOTION.md 6.3), which is remembered for the visit.
 */
// ?v= changes with every re-render, so a browser never keeps playing an old cut.
const VIDEO_SRC = '/media/arnode-promo.mp4?v=7';
const POSTER_SRC = '/media/arnode-promo-poster.jpg?v=7';
const WIDE = '(min-width: 900px)';

const useMedia = (query) => {
    const read = () => typeof window !== 'undefined' && Boolean(window.matchMedia?.(query).matches);
    const [matches, setMatches] = useState(read);
    useEffect(() => {
        const list = window.matchMedia?.(query);
        if (!list) return undefined;
        const onChange = () => setMatches(list.matches);
        list.addEventListener('change', onChange);
        return () => list.removeEventListener('change', onChange);
    }, [query]);
    return matches;
};

export default function PromoVideo() {
    const wide = useMedia(WIDE);
    const reduce = useMedia('(prefers-reduced-motion: reduce)');
    const videoRef = useRef(null);
    const [paused, setPaused] = useState(() => {
        try { return sessionStorage.getItem('promoPaused') === '1'; } catch { return false; }
    });

    // Muted is set on the element itself (React does not always write the attribute), so browsers
    // allow the autoplay; play() is retried here rather than trusting the autoplay attribute alone.
    useEffect(() => {
        const video = videoRef.current;
        if (!video) return;
        video.muted = true;
        if (paused || reduce) video.pause();
        else video.play().catch(() => setPaused(true));
    }, [paused, reduce, wide]);

    if (!wide) return null;

    const toggle = () => {
        setPaused((p) => {
            const next = !p;
            try { sessionStorage.setItem('promoPaused', next ? '1' : '0'); } catch { /* private mode */ }
            return next;
        });
    };

    return (
        <aside className="promo" aria-label="About ARNode">
            <style>{PROMO_CSS}</style>
            {reduce ? (
                <img className="promo-media" src={POSTER_SRC} alt="" />
            ) : (
                <video
                    ref={videoRef} className="promo-media" src={VIDEO_SRC} poster={POSTER_SRC}
                    muted loop playsInline autoPlay={!paused} preload="auto" aria-hidden="true" tabIndex={-1}
                />
            )}
            <div className="promo-copy">
                <BrandLogo size={44} />
                <div className="promo-mark">AR<b>Node</b></div>
            </div>
            {!reduce && (
                <button type="button" className="promo-toggle" onClick={toggle} aria-pressed={paused}
                    aria-label={paused ? 'Play the ARNode video' : 'Pause the ARNode video'}>
                    <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
                        {paused ? <path d="M5 3.2v9.6L12.8 8z" /> : <path d="M4.5 3h2.4v10H4.5zM9.1 3h2.4v10H9.1z" />}
                    </svg>
                </button>
            )}
        </aside>
    );
}

const PROMO_CSS = `
    .promo { position: relative; flex: 1.1; min-width: 0; overflow: hidden; background: ${C.page}; border-right: 1px solid ${C.hairline}; }
    .promo-media { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; object-position: 50% 50%;
        animation: promoIn var(--dur-slow, 320ms) var(--ease-out) both; }
    /* The film carries its own captions at the bottom; the name sits top-left over a soft shade. */
    .promo::before { content: ''; position: absolute; z-index: 1; inset: 0 0 auto; height: 160px; pointer-events: none;
        background: linear-gradient(180deg, rgba(10,10,12,0.78), rgba(10,10,12,0)); }
    .promo-copy { position: absolute; z-index: 2; top: 36px; left: 40px; max-width: 34ch; display: grid; grid-template-columns: auto 1fr; align-items: center; column-gap: 12px; }
    .promo-mark { font-size: ${TYPE.title}; font-weight: 800; letter-spacing: -0.02em; color: ${C.white}; }
    .promo-mark b { color: ${C.brandAccent}; font-weight: 800; }
    .promo-toggle {
        position: absolute; z-index: 2; right: 20px; bottom: 20px; width: ${TAP.minHeight}; height: ${TAP.minHeight};
        display: grid; place-items: center; border-radius: 50%; border: 1px solid rgba(255,255,255,0.16); color: #fff; cursor: pointer;
        background-color: rgba(20,20,26,0.7); background-image: var(--liquid-fill);
        box-shadow: var(--liquid-edge), var(--shadow-hard-sm);
        -webkit-backdrop-filter: blur(12px); backdrop-filter: blur(12px);
        transition: transform var(--dur-fast, 160ms) var(--ease-out), background-color var(--dur-fast, 160ms) ease;
    }
    .promo-toggle:hover { background-color: rgba(40,40,48,0.8); }
    .promo-toggle:active { transform: translateY(1px); }
    .promo-toggle:focus-visible { outline: ${TAP.focusOutline}; outline-offset: 2px; }
    @keyframes promoIn { from { opacity: 0; } }
    @media (prefers-reduced-motion: reduce) { .promo-media { animation: none; } }
`;
