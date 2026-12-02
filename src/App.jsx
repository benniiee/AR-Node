import React, { useState, useEffect, useRef } from 'react';
import { api, setToken, getToken } from './api';
import LoginForm from './components/LoginForm';
import BrandLogo from './components/BrandLogo';
import { useScreenTransition } from './components/ScreenTransition';
import AdminMap from './components/AdminMap';
import { ConfirmHost } from './components/ConfirmDialog';
import TooltipLayer from './components/TooltipLayer';
import { LIST_CSS } from './components/ScrollWindow';
import { C, TYPE, FONT_STACK, TAP, ADMIN_CSS, INTERACTION_CSS } from './uiTokens';

/**
 * One 20x20 line icon per admin section, drawn in `currentColor` so it takes the row's colour.
 * The label stays: the icon is a second cue for scanning, never a replacement for the word.
 */
const NAV_ICONS = {
    weather: 'M6.4 14.2a3 3 0 0 1 .5-6 4.1 4.1 0 0 1 7.8 1.2 2.7 2.7 0 0 1-.6 5.1M7 17h6',
    map: 'M3 5.6 7.5 4l5 1.6L17 4v10.4L12.5 16l-5-1.6L3 16zM7.5 4v10.4M12.5 5.6V16',
    departments: 'M4 16.6V6.6l6-2 6 2v10M3.4 16.6h13.2M8 8.6h1.2M10.8 8.6H12M8 11.6h1.2M10.8 11.6H12',
    students: 'M10 9.4a2.6 2.6 0 1 0 0-5.2 2.6 2.6 0 0 0 0 5.2ZM4.6 16.6a5.4 5.4 0 0 1 10.8 0',
    courses: 'M3.6 5.4h4.6a1.8 1.8 0 0 1 1.8 1.8v8a1.8 1.8 0 0 0-1.8-1.8H3.6zM16.4 5.4h-4.6a1.8 1.8 0 0 0-1.8 1.8v8a1.8 1.8 0 0 1 1.8-1.8h4.6z',
    announcements: 'M10 3.8a3.7 3.7 0 0 1 3.7 3.7c0 3 1.1 4.3 1.5 4.7H4.8c.4-.4 1.5-1.7 1.5-4.7A3.7 3.7 0 0 1 10 3.8ZM8.3 15a1.8 1.8 0 0 0 3.4 0',
    activity: 'M3 10.6h3.2l2-4.8 3 8.4 1.9-3.6H17',
};

const SHELL_CSS = `
    .shell { display: flex; height: 100vh; height: 100dvh; background: ${C.page}; }

    /* Left rail on desktop; on phones the same rail is a slide-in drawer (below). */
    .rail {
        width: 248px; flex: none; display: flex; flex-direction: column; gap: 4px;
        padding: 20px 12px 12px; background: ${C.page};
        border-right: 1px solid ${C.hairline}; z-index: 1200;
    }
    .brand { padding: 0 10px 18px; font-size: ${TYPE.title}; font-weight: 800; letter-spacing: -0.02em; color: ${C.white}; }
    .brand b { color: ${C.brandAccent}; font-weight: 800; }

    /* A nav row: an icon tile beside the label, so the eye finds a section by shape before it reads
       the word. The row is a liquid surface with the hard offset; the current one sits proud of the
       rail with the brand red behind its icon. */
    .nav-link {
        position: relative; display: flex; align-items: center; gap: 11px; width: 100%;
        min-height: 42px; padding: 0 12px; border-radius: 12px;
        border: 1px solid transparent; background-color: transparent;
        color: ${C.muted};
        font: inherit; font-size: ${TYPE.sub}; font-weight: 600; text-align: left; cursor: pointer;
        transition: background-color 0.25s var(--ease-out), color 0.25s var(--ease-out),
            box-shadow 0.25s var(--ease-out), transform 0.18s var(--ease-out), border-color 0.25s var(--ease-out);
        -webkit-tap-highlight-color: transparent;
    }
    .nav-ico {
        flex: none; display: grid; place-items: center; width: 28px; height: 28px; border-radius: 9px;
        border: 1px solid rgba(255, 255, 255, 0.09);
        background-color: rgba(255, 255, 255, 0.04); background-image: var(--liquid-fill-quiet);
        box-shadow: var(--liquid-edge-quiet);
        transition: border-color 0.25s var(--ease-out), box-shadow 0.25s var(--ease-out), background-color 0.25s var(--ease-out);
    }
    /* Wraps rather than cutting a section's name short ("Departments & acco..."). */
    .nav-label { min-width: 0; line-height: 1.25; overflow-wrap: anywhere; transition: transform 0.35s var(--ease-out); }
    .nav-link:hover .nav-label { transform: translateX(3px); }
    /* The rail is the surface; its rows are flush inside it (no lift per row - twelve lifted rows read
       as gravel). They answer with a liquid face and a lit edge instead. */
    .nav-link:hover {
        background-color: rgba(255, 255, 255, 0.055); background-image: var(--liquid-fill-quiet);
        color: ${C.white}; border-color: rgba(255, 255, 255, 0.10); box-shadow: var(--liquid-edge-quiet);
    }
    .nav-link:hover .nav-ico { border-color: rgba(255, 255, 255, 0.18); }
    .nav-link:active { transform: translateY(1px); }
    .nav-link:focus-visible { outline: ${TAP.focusOutline}; outline-offset: 2px; }
    /* Current page: a filled row, a red icon tile and a bolder label, so it never depends on colour alone. */
    .nav-link[aria-current="page"] {
        background-color: rgba(229, 24, 43, 0.16); background-image: var(--liquid-fill);
        color: ${C.white}; font-weight: 700; border-color: rgba(255, 85, 102, 0.32);
        box-shadow: var(--liquid-edge);
    }
    .nav-link[aria-current="page"] .nav-ico {
        background-color: ${C.brand}; background-image: var(--liquid-fill);
        border-color: rgba(255, 255, 255, 0.22); color: ${C.white};
        box-shadow: var(--liquid-edge), 0 1px 0 rgba(0, 0, 0, 0.5);
    }
    .brand { animation: rise 0.8s var(--ease-out) both; }
    .brand b { display: inline-block; transition: transform 0.5s var(--ease-spring); }
    .brand:hover b { transform: translateY(-2px) rotate(-4deg); }

    .rail-spacer { flex: 1; }
    .who { display: flex; flex-direction: column; gap: 10px; padding: 14px 4px 0; border-top: 1px solid ${C.hairline}; }
    .who-name { font-size: ${TYPE.sub}; font-weight: 600; color: ${C.white}; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .who-meta { font-size: ${TYPE.desc}; color: ${C.muted}; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; margin-top: 2px; }

    .main { flex: 1; min-width: 0; min-height: 0; position: relative; display: flex; flex-direction: column; }

    .splash { display: flex; flex-direction: column; gap: 14px; align-items: center; justify-content: center; height: 100vh; height: 100dvh; background: ${C.page}; }
    .splash-mark { font-size: ${TYPE.title}; font-weight: 800; letter-spacing: -0.02em; color: ${C.white}; animation: fadeIn 0.6s var(--ease-out) both; }
    .splash-mark b { color: ${C.brandAccent}; }
    .splash-logo { animation: fadeIn 0.6s var(--ease-out) both; }
    .splash-bar { width: 120px; height: 3px; }
    .splash-text { font-size: ${TYPE.sub}; color: ${C.muted}; animation: fadeIn 0.6s var(--ease-out) 0.2s both; }
    .main-enter { animation: fadeIn 0.5s var(--ease-out) both; }

    /* Phones and narrow windows: a slim top bar with a menu button; the rail becomes a
       drawer that slides in from the left. */
    .menu-btn, .menu-close {
        flex: none; display: grid; place-items: center; width: ${TAP.minHeight}; height: ${TAP.minHeight};
        border: 1px solid ${C.hairline}; border-radius: 10px; background: rgba(255, 255, 255, 0.04); color: ${C.white};
        cursor: pointer; -webkit-tap-highlight-color: transparent; transition: background-color var(--dur-fast) var(--ease-out);
    }
    .menu-btn:hover, .menu-close:hover { background: rgba(255, 255, 255, 0.09); }
    .menu-btn:focus-visible, .menu-close:focus-visible { outline: ${TAP.focusOutline}; outline-offset: 2px; }
    .rail-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .topbar, .drawer-backdrop, .menu-close { display: none; }

    @media (max-width: 760px) {
        .shell { flex-direction: column; min-height: 100dvh; overflow: hidden; }
        .topbar {
            display: flex; align-items: center; gap: 10px; flex: none; z-index: 1200;
            min-height: calc(56px + env(safe-area-inset-top));
            padding: env(safe-area-inset-top) max(10px, env(safe-area-inset-right)) 0 max(10px, env(safe-area-inset-left));
            background: ${C.page}; border-bottom: 1px solid ${C.hairline};
        }
        .topbar .brand { padding: 0; font-size: 18px; animation: none; flex: none; white-space: nowrap; }
        .topbar-page { margin-left: auto; min-width: 0; font-size: ${TYPE.sub}; font-weight: 600; color: ${C.muted}; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .rail {
            position: fixed; top: 0; bottom: 0; left: 0; z-index: 1400; width: min(300px, 86vw);
            padding: max(12px, env(safe-area-inset-top)) 12px max(12px, env(safe-area-inset-bottom)) max(12px, env(safe-area-inset-left));
            box-shadow: 16px 0 40px rgba(0, 0, 0, 0.5); overflow-y: auto;
            transform: translateX(-104%); visibility: hidden;
            transition: transform var(--dur-slow) var(--ease-out), visibility 0s linear var(--dur-slow);
        }
        .rail.is-open { transform: none; visibility: visible; transition: transform var(--dur-slow) var(--ease-out), visibility 0s; }
        .rail .brand { padding: 0 6px; font-size: 18px; animation: none; }
        .rail-head { padding-bottom: 14px; }
        .menu-close { display: grid; }
        .drawer-backdrop { display: block; position: fixed; inset: 0; z-index: 1300; background: rgba(0, 0, 0, 0.55); animation: fadeIn var(--dur-base) var(--ease-out) both; }
        .nav-link { min-height: ${TAP.minHeight}; }
        .who .ui-btn { min-height: ${TAP.minHeight}; }
        .main { min-height: 0; overflow: hidden; }
        .ui-root .ui-btn, .ui-root .nav-link, .ui-root .login-toggle { min-height: ${TAP.minHeight}; }
        .ui-root .ui-input, .ui-root .ui-select, .ui-root textarea { min-height: ${TAP.minHeight}; font-size: 16px; }
        .ui-root button, .ui-root [role="button"] { -webkit-tap-highlight-color: transparent; touch-action: manipulation; }
    }
    @media (pointer: coarse) {
        .ui-root .ui-btn, .ui-root .nav-link, .ui-root .login-toggle { min-height: ${TAP.minHeight}; }
        .ui-root .ui-input, .ui-root .ui-select, .ui-root textarea { min-height: ${TAP.minHeight}; font-size: 16px; }
    }
    @media (max-height: 540px) and (max-width: 760px) {
        .login { min-height: 100dvh; }
        .login-pane { align-items: flex-start; overflow-y: auto; -webkit-overflow-scrolling: touch; padding: 18px 16px max(20px, env(safe-area-inset-bottom)); }
        .login-box { margin: auto 0; }
    }
`;

export default function App() {
    const [user, setUser] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(null);
    const [tab, setTab] = useState('map');
    // Phone menu (drawer). Esc and the backdrop close it; focus goes in and comes back.
    const [menuOpen, setMenuOpen] = useState(false);
    const menuBtnRef = useRef(null);
    const drawerRef = useRef(null);
    const closeMenu = () => { setMenuOpen(false); menuBtnRef.current?.focus(); };
    useEffect(() => {
        if (!menuOpen) return undefined;
        const drawer = drawerRef.current;
        (drawer?.querySelector('.nav-link[aria-current="page"]') || drawer?.querySelector('.nav-link'))?.focus();
        const onKey = (e) => { if (e.key === 'Escape') closeMenu(); };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [menuOpen]);

    useEffect(() => {
        const token = getToken();
        if (token) {
            api.getUser()
                .then(u => { setUser(u); setLoading(false); })
                .catch(() => { setToken(null); setLoading(false); });
        } else {
            setLoading(false);
        }
    }, []);

    // Signing in and out swap the whole console: a short cover (ScreenTransition) instead of a snap.
    const screen = useScreenTransition();

    const handleLogin = async (email, password) => {
        setError(null);
        let data;
        try {
            data = await api.login(email, password);
        } catch (err) {
            setError(err.message);
            throw err;
        }
        const first = String(data.user?.name || '').split(' ')[0];
        await screen.run(first ? `Welcome, ${first}` : 'Opening your workspace', () => {
            setToken(data.token);
            setUser(data.user);
        });
    };

    const handleLogout = () => screen.run('Signing out', async () => {
        try {
            await api.logout();
        } catch (e) {
            // ignore
        }
        setToken(null);
        setUser(null);
        setError(null);
        setTab('map');
        setMenuOpen(false);
    });

    const frame = (children) => (
        <div className="ui-root" style={{ minHeight: '100vh', background: C.page, fontFamily: FONT_STACK }}>
            <style>{ADMIN_CSS + SHELL_CSS + LIST_CSS + INTERACTION_CSS}</style>
            {children}
            {screen.overlay}
            <ConfirmHost />
            <TooltipLayer />
        </div>
    );

    if (loading) return frame(<div className="splash" role="status" aria-label="Loading"><BrandLogo size={64} className="splash-logo" /><div className="splash-mark">AR<b>Node</b></div><div className="splash-bar skeleton" /><div className="splash-text">Loading your workspace</div></div>);

    if (!user) return frame(<LoginForm onLogin={handleLogin} error={error} />);

    const isAdmin = user?.role === 'admin';
    // Faculty never see the Departments tab - the backend would 403 them
    // anyway, so fall back to the map rather than showing a dead tab.
    const effectiveTab = (tab === 'departments' || tab === 'students' || tab === 'weather') && !isAdmin ? 'map' : tab;

    const PAGE_NAMES = { weather: 'Weather Dashboard', map: 'Map', departments: 'Departments & accounts', students: 'Students', courses: 'Courses', announcements: 'Announcements', activity: 'Activity log' };
    const navLink = (id, label) => (
        <button
            key={id}
            className="nav-link"
            aria-current={effectiveTab === id ? 'page' : undefined}
            onClick={() => { setTab(id); setMenuOpen(false); }}
        >
            <span className="nav-ico" aria-hidden="true">
                <svg width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                    <path d={NAV_ICONS[id]} />
                </svg>
            </span>
            <span className="nav-label">{label}</span>
        </button>
    );

    const roleLabel = user.role ? user.role.charAt(0).toUpperCase() + user.role.slice(1) : '';
    const meta = [roleLabel, user.department?.name].filter(Boolean).join(' · ');

    return frame(
        <div className="shell">
            {/* Phones: top bar with the menu button (the rail below is the drawer). */}
            <header className="topbar">
                <button
                    ref={menuBtnRef} type="button" className="menu-btn" onClick={() => setMenuOpen(true)}
                    aria-label="Open menu" aria-expanded={menuOpen} aria-controls="admin-nav"
                >
                    <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true"><path d="M3 5.5h14M3 10h14M3 14.5h14" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
                </button>
                <div className="brand brand-lockup"><BrandLogo /><span>AR<b>Node</b></span></div>
                {/* Pages with their own heading do not repeat it here; the map has none. */}
                {effectiveTab === 'map' && <span className="topbar-page">{PAGE_NAMES[effectiveTab]}</span>}
            </header>
            {menuOpen && <div className="drawer-backdrop" onClick={closeMenu} aria-hidden="true" />}
            <nav id="admin-nav" ref={drawerRef} className={`rail${menuOpen ? ' is-open' : ''}`} aria-label="Main">
                <div className="rail-head">
                    <div className="brand brand-lockup"><BrandLogo /><span>AR<b>Node</b></span></div>
                    <button type="button" className="menu-close" onClick={closeMenu} aria-label="Close menu">
                        <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path d="M4.5 4.5l9 9M13.5 4.5l-9 9" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
                    </button>
                </div>
                {isAdmin && navLink('weather', PAGE_NAMES.weather)}
                {navLink('map', PAGE_NAMES.map)}
                {isAdmin && navLink('departments', PAGE_NAMES.departments)}
                {isAdmin && navLink('students', PAGE_NAMES.students)}
                {/* Department staff manage their own department's courses; admins every course. */}
                {navLink('courses', PAGE_NAMES.courses)}
                {/* Closures and special openings: admins any scope, staff their own department. */}
                {navLink('announcements', PAGE_NAMES.announcements)}
                {/* Admins see everyone; department staff see their courses' students. */}
                {navLink('activity', PAGE_NAMES.activity)}
                <div className="rail-spacer" />
                <div className="who">
                    <div className="who-text" title={user.email}>
                        <div className="who-name">{user.name || user.email}</div>
                        {meta && <div className="who-meta">{meta}</div>}
                    </div>
                    <button className="ui-btn ui-btn-secondary" onClick={handleLogout}>Sign out</button>
                </div>
            </nav>
            <main className="main main-enter">
                {/* Errors from every tab show in the map's notification pill. */}
                <AdminMap currentUser={user} tab={effectiveTab} />
            </main>
        </div>
    );
}
