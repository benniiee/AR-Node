// Leaflet drawing for labelled buildings and the road/walkway network, shared
// by the admin map and the student map so both read the same way.
//
// Two base-map palettes exist: the admin map uses the LIGHT protomaps flavor,
// the student map the DARK one (see createTileLayer calls). Every colour here
// therefore comes in a light/dark pair, picked with the `theme` option, so a
// shape never disappears into the map under it.
//
//   building   outline + soft fill in the department colour when it has one
//              (same rule as node markers), neutral otherwise;
//              under construction = warning amber, dashed; planned = dotted
//   label      one glass chip, same recipe as the HUD panels (uiTokens.js):
//              [dept dot] NAME | 3 floors
//   pathway    road = wide, walkway = thin, covered = sky blue (sheltered in
//              rain mode); under construction / planned = amber dashed
//
// Green stays reserved for the route/destination and red for problems (see
// uiTokens.js), so neither is used here.
import L from 'leaflet';
import { C, FONT_STACK, TYPE } from './uiTokens.js';
import { vehicleModel } from '../parkingVehicles.js';
import { polygonCentroid, floorCountLabel, statusLabel, interiorPoint, bridgeKindLabel, deckLevelLabel, pathwayWidthM, bridgeDeckHeightM, pointInPolygon } from './campusGeometry.js';
import { floorAria, floorOf } from './floors.js';
import { doorFrames, doorGapWalls, DOOR_HEIGHT_M } from './doors.js';
import { planFromLink, stairTreads, walkLine, footprint, stairWallSides } from './stairGeometry.js';
import { fromLocalMeters, toLocalMeters } from './geo.js';
import { convexHull, clipToConvex, cutStairwells } from './planarGeometry.js';
import {
    treeModel, treeVisualParts, trunkTopM, crownFootprint, shedRoof, objectRect, gateEnds, gateFromEnds, gateStyle, pondRing, pondFish, fishAt, pondSplash, objectShadowRings, seededRandom, parkingLayout, PARKING_CAR_TYPES,
    objectSize, RESIZE_HANDLES, fromObjectFrame, resizeFrom, rotateTo, rotateHandleAt,
    crownFromFrame, heightHandleAt, heightTo,
} from './campusObjects.js';
import { arrowsAlong, startBearing } from './routeArrows.js';
import { appearanceOf, roofLayers, roofColorOf, BAY_M } from './buildingAppearance.js';
import { isDue } from './framePacing.js';
import { lowDetail } from './lowDetail.js';
import { walkAlong, WALK_STEP_M, CARRY_STEP_M } from './workerGait.js';
import {
    sunPosition, shadowRings, buildingHeightM, shadowOpacity, penumbraLayers, shadowColor,
    roofLiftM, visibleWalls, wallLight, insetPolygon, parapetShadowQuads, edgesWithNormals, roofLight,
    PARAPET_W, STOREY_M, EXTRUDE_FACTOR, skyTint, wallBehindBuilding,
} from './sunShadow.js';

const STYLE_ID = 'campus-layer-styles';

/** Shared campus colours (legend rows and the editor draft use these too). */
export const CAMPUS_COLORS = {
    construction: C.warning,
    covered: { light: '#0284c7', dark: '#38bdf8' },
    road: { light: '#7c7c88', dark: '#9a9aa6' },
    walkway: { light: '#4b4b56', dark: '#ececf0' },
    // Neutral building edge when no department colour applies.
    building: { light: '#2a2a33', dark: '#ffffff' },
    // Bridges and other connectors: teal, apart from buildings (white / department) and covered walks (blue).
    bridge: { light: '#0f766e', dark: '#2dd4bf' },
    planned: { light: '#6b6b76', dark: '#c9c9d2' },
};

// Labels need room: below this zoom they would pile on top of each other.
export const LABEL_MIN_ZOOM = 18;

export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (ch) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]
));
const isHex = (v) => /^#[0-9a-fA-F]{6}$/.test(v || '');

function ensureStyles() {
    if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = `
        /* Leaflet gives a divIcon a 0x0 box; the chip is positioned from its
           anchor and sized to its own content (max-content), so it never
           shrinks around the first word. */
        .bldg-label {
            position: absolute; left: 0; top: 0; width: max-content; max-width: 220px;
            transform: translate(-50%, -50%);
            display: inline-flex; align-items: center; gap: 7px;
            padding: 5px 10px; border-radius: 6px;
            background: ${C.glass}; color: ${C.white};
            -webkit-backdrop-filter: blur(10px) saturate(140%); backdrop-filter: blur(10px) saturate(140%);
            border: 1px solid rgba(255,255,255,0.14);
            box-shadow: 0 4px 14px rgba(0,0,0,0.35);
            font-family: ${FONT_STACK}; font-size: ${TYPE.desc}; line-height: 1.2;
            white-space: nowrap; pointer-events: none;
            animation: bldgIn 0.35s cubic-bezier(0.22, 1, 0.36, 1) both;
        }
        .bldg-label .bl-name { font-weight: 700; letter-spacing: 0.01em; overflow: hidden; text-overflow: ellipsis; }
        .bldg-label .bl-meta {
            flex: none; padding-left: 7px; border-left: 1px solid rgba(255,255,255,0.18);
            color: ${C.muted}; font-weight: 600; font-variant-numeric: tabular-nums;
        }
        .bldg-label.is-construction { border-color: ${C.warning}; }
        .bldg-label.is-construction .bl-meta { color: ${C.warning}; }
        .bldg-label.is-planned { border-style: dashed; border-color: rgba(255,255,255,0.35); }
        /* Bridge chips: teal accent (the chips are dark glass on both base maps). */
        .bldg-label.is-bridge { border-color: ${CAMPUS_COLORS.bridge.dark}; }
        .bldg-label.is-bridge .bl-meta { color: ${CAMPUS_COLORS.bridge.dark}; }
        /* Gate chips: a stone-coloured edge; a closed gate says so in red. */
        .bldg-label.is-gate { border-color: rgba(236, 230, 216, 0.55); }
        .bldg-label.is-gate.is-closed { border-color: rgba(255, 85, 102, 0.6); }
        .bldg-label.is-gate.is-closed .bl-meta { color: #ff8a96; }
        /* An arch gate's signboard words, painted on the board. */
        .gate-sign {
            position: absolute; left: 0; top: 0; transform: translate(-50%, -50%) rotate(var(--sign-angle, 0deg)); width: max-content; max-width: 260px;
            color: #fde68a; font-family: ${FONT_STACK}; font-size: 9px; font-weight: 800; letter-spacing: 0.04em;
            text-transform: uppercase; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
            text-shadow: 0 1px 0 rgba(0, 0, 0, 0.6); pointer-events: none;
        }
        .campus-labels-off .gate-sign { display: none; }
        @keyframes bldgIn { from { opacity: 0; transform: translate(-50%, -40%); } }
        @media (prefers-reduced-motion: reduce) { .bldg-label { animation: none; } }

        .campus-labels-off .bldg-label { display: none; }
        /* declutterLabels(): a crowded chip first drops its "2 floors" part, then hides. */
        .bldg-label.is-compact .bl-meta { display: none; }
        .bldg-label.is-crowded, .leaflet-tooltip.campus-area-label.is-crowded { visibility: hidden; }
        /* The floor guide's tag always shows (it is the point of the guide). */
        .campus-labels-off .floor-guide-tag { display: inline-flex; }
        /* Manage nodes: no name or floor chips over the nodes being placed (AdminMap toggles the class). */
        .manage-nodes-open .bldg-label, .manage-nodes-open .floor-guide-tag { display: none !important; }
        .floor-guide-tag { border-color: #16a34a; }
        path.floor-guide-plate { animation: floorPlateIn 280ms cubic-bezier(0.16, 1, 0.3, 1) both; }
        @keyframes floorPlateIn { from { opacity: 0; } }
        /* Soft shadow edges: a slight blur on the shadow pane only (the
           buildings, route and pins stay crisp above it). */
        .leaflet-campusShadow-pane { filter: blur(var(--shadow-blur, 1.5px)); }
        .tool-active .campus-hit { pointer-events: none !important; }
        path.campus-hit { cursor: pointer; }
    `;
    document.head.appendChild(style);
}

const pick = (pair, theme) => pair[theme] || pair.dark;

/** Outline + fill for a building in a given base-map theme. */
export function buildingStyle(status, theme = 'dark', departmentColor = null) {
    if (status === 'under_construction') {
        const c = CAMPUS_COLORS.construction;
        return { color: c, weight: 2, opacity: 0.95, dashArray: '7, 5', fillColor: c, fillOpacity: 0.12 };
    }
    if (status === 'planned') {
        const c = pick(CAMPUS_COLORS.planned, theme);
        return { color: c, weight: 1.75, opacity: 0.9, dashArray: '2, 6', lineCap: 'round', fillColor: c, fillOpacity: 0.05 };
    }
    const c = isHex(departmentColor) ? departmentColor : pick(CAMPUS_COLORS.building, theme);
    return {
        color: c, weight: 2, opacity: theme === 'light' ? 0.7 : 0.6, lineJoin: 'round',
        fillColor: c, fillOpacity: theme === 'light' ? 0.08 : 0.1,
    };
}

export function pathwayStyle(kind, status, theme = 'dark') {
    const base = kind === 'road'
        ? { color: pick(CAMPUS_COLORS.road, theme), weight: 7, opacity: 0.5 }
        : kind === 'covered'
            ? { color: pick(CAMPUS_COLORS.covered, theme), weight: 4, opacity: 0.9 }
            : { color: pick(CAMPUS_COLORS.walkway, theme), weight: 3, opacity: 0.75 };
    if (status === 'under_construction' || status === 'planned') {
        return { ...base, color: CAMPUS_COLORS.construction, opacity: 0.95, dashArray: '6, 6' };
    }
    return base;
}

/**
 * A layer group whose shapes (lines, polygons) are drawn in map pane `pane` (prepareCampusPanes), so they
 * stay above or below other layers whatever is redrawn later. Shapes that already chose a pane (shadows,
 * the floor guide) keep it; so do markers and labels.
 */
export function paneLayerGroup(pane) {
    // Groups added inside it (a route's pieces above and below a floor) carry the pane down to their shapes.
    const claim = (layer) => {
        if (layer instanceof L.Path) {
            if (layer.options.pane === 'overlayPane') layer.options.pane = pane;
        } else if (layer instanceof L.LayerGroup && !layer.campusPane) {
            layer.campusPane = pane;
            const add = layer.addLayer.bind(layer);
            layer.addLayer = (child) => { claim(child); return add(child); };
            layer.eachLayer(claim);
        }
    };
    const group = L.layerGroup();
    claim(group);
    return group;
}

/**
 * Map panes for the sunlit 2.5D look, bottom to top:
 *   skyTint            (375)  time-of-day tint over the base map (drawSkyTint)
 *   campusGround       (380)  pathways: the ground that shadows fall onto
 *   campusShadow       (390)  sun shadows (blurred)
 *   campusAreas        (391)  campus areas
 *   campusBack         (393)  walls behind a building
 *   campusBackObjects  (394)  trees, benches, sheds behind a building
 *   campusBuildings    (395)  buildings
 *   campusFront        (396)  walls in front of the buildings
 *   campusFrontObjects (397)  trees, benches, sheds in front of them
 *   campusBridges      (398)  bridges over it all
 *   campusTop          (399)  route, staircases, building cut-away, wall editor
 *   overlayPane        (400)  anything drawn straight on the map: editor drafts, picked-node rings, GPS accuracy
 *   floorGuide         (410)  the "which floor" guide
 * Each its own pane because in one shared pane the last drawn wins: a redraw (Student view -> Admin view
 * -> Student view, saving a tree) put trees, walls and the floor guide behind or in front of the buildings
 * at random. Call once per map before drawing; harmless to call again.
 */
export function prepareCampusPanes(map) {
    ensureStyles();
    if (!map.getPane('campusGround')) map.createPane('campusGround').style.zIndex = 380;
    if (!map.getPane('floorGuide')) {
        const guide = map.createPane('floorGuide');
        guide.style.zIndex = 410;
        guide.style.pointerEvents = 'none';
    }
    const stack = [
        ['campusAreas', 391], ['campusBack', 393], ['campusBackObjects', 394], ['campusBuildings', 395],
        ['campusFront', 396], ['campusFrontObjects', 397], ['campusBridges', 398], ['campusTop', 399],
    ];
    for (const [name, z] of stack) if (!map.getPane(name)) map.createPane(name).style.zIndex = z;
    if (!map.getPane('campusShadow')) {
        const pane = map.createPane('campusShadow');
        pane.style.zIndex = 390;
        pane.style.pointerEvents = 'none';
        // Edge softness tracks the zoom: about 0.15 m of real penumbra, shown
        // as 1-5 px, so zoomed in the edge stays soft instead of banded.
        const blur = () => {
            const px = Math.min(5, Math.max(1, 1.5 * 2 ** (map.getZoom() - 19)));
            pane.style.setProperty('--shadow-blur', `${px.toFixed(2)}px`);
        };
        map.on('zoomend', blur);
        blur();
        // Low detail: hard edges, the blur is redone on every frame of a pan.
        if (lowDetail()) pane.style.filter = 'none';
    }
}

/**
 * Darken (or warm) the base map for the time of day: skyTint for the sun's height, multiplied over
 * the tiles under the roads, buildings and route, so those stay readable at night. `altitudeDeg`
 * null clears it (Admin view, where the imagery is traced).
 */
export function drawSkyTint(map, altitudeDeg) {
    if (!map.getPane('skyTint')) {
        const pane = map.createPane('skyTint');
        pane.style.zIndex = 375;
        pane.style.pointerEvents = 'none';
        // Low detail: a plain see-through sheet; blending with the tiles costs on every frame.
        if (!lowDetail()) pane.style.mixBlendMode = 'multiply';
    }
    const { color, opacity } = skyTint(altitudeDeg);
    if (!map._skyTint) {
        // A plain sheet, not a vector shape: vectors are redrawn only after a zoom ends, which left the newly
        // shown edges untinted while zooming out. The sheet covers the view three times over, kept centred
        // on it as the map moves, so zooms and pans never reach its edge.
        const sheet = L.DomUtil.create('div', '', map.getPane('skyTint'));
        sheet.style.position = 'absolute';
        const place = () => {
            const size = map.getSize();
            const topLeft = map.containerPointToLayerPoint([-size.x, -size.y]);
            L.DomUtil.setPosition(sheet, topLeft);
            sheet.style.width = `${size.x * 3}px`;
            sheet.style.height = `${size.y * 3}px`;
        };
        map.on('move resize viewreset zoomend', place);
        place();
        map._skyTint = sheet;
    }
    map._skyTint.style.background = color;
    map._skyTint.style.opacity = String(opacity);
    // Clear by day: off the page, so the browser does not composite an empty sheet.
    map._skyTint.style.display = opacity > 0 ? '' : 'none';
}

/** Wall colours for the 2.5D look: `shade` facing away from the sun, `lit` facing it. */
const WALL = {
    light: { shade: '#8f8b85', lit: '#d9d5ce' },
    dark: { shade: '#26262c', lit: '#5a5a63' },
};

/** Blend two #rrggbb colours, t = 0 gives a, t = 1 gives b. */
function mixHex(a, b, t) {
    const n = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
    const [x, y] = [n(a), n(b)];
    const k = Math.max(0, Math.min(1, t));
    return `#${x.map((v, i) => Math.round(v + (y[i] - v) * k).toString(16).padStart(2, '0')).join('')}`;
}

/** Opaque roof for sunlit maps: the building reads as solid, above its shadow. */
const ROOF = { light: '#f6f5f2', dark: '#3a3a42' };
/** The same roof in low sun / at night (roofLight mixes between the two). */
const ROOF_DIM = { light: '#bdbab3', dark: '#24242a' };
const roofStyle = (style, theme) => ({
    ...style,
    fillColor: style.dashArray ? style.fillColor : (ROOF[theme] || ROOF.light),
    fillOpacity: style.dashArray ? Math.max(style.fillOpacity, 0.28) : 0.94,
    weight: style.weight + 0.5,
    opacity: Math.max(style.opacity, 0.85),
});

/** Hide labels while zoomed out; call once per map. */
export function bindLabelZoom(map) {
    ensureStyles();
    const apply = () => map.getContainer().classList.toggle('campus-labels-off', map.getZoom() < LABEL_MIN_ZOOM);
    map.on('zoomend', apply);
    apply();
    // Re-check overlaps after every zoom, resize or redraw (one pass per frame).
    let frame = 0;
    const tidy = () => {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(() => declutterLabels(map));
    };
    map.on('zoomend resize layeradd viewreset', tidy);
    tidy();
}

/**
 * Building names never sit on top of each other: on a narrow phone the map is
 * zoomed further out and the chips crowd. In drawing order, a chip that would
 * overlap one already shown first drops its floor count, then hides until the
 * user zooms in; taller buildings keep their name first. Campus-area names give
 * way to building names. The floor guide's tag always shows.
 */
export function declutterLabels(map) {
    const root = map.getContainer();
    const labels = [...root.querySelectorAll('.bldg-label:not(.floor-guide-tag)')];
    const areas = [...root.querySelectorAll('.leaflet-tooltip.campus-area-label')];
    [...labels, ...areas].forEach((el) => el.classList.remove('is-compact', 'is-crowded'));
    const PAD = 3;
    const kept = [...root.querySelectorAll('.floor-guide-tag')].map((el) => el.getBoundingClientRect()).filter((r) => r.width > 0);
    const hits = (r) => kept.some((k) => r.left < k.right + PAD && r.right > k.left - PAD && r.top < k.bottom + PAD && r.bottom > k.top - PAD);
    const place = (el, canCompact) => {
        let r = el.getBoundingClientRect();
        if (!r.width) return; // hidden (zoomed out)
        if (canCompact && hits(r)) {
            el.classList.add('is-compact');
            r = el.getBoundingClientRect();
        }
        if (hits(r)) el.classList.add('is-crowded');
        else kept.push(r);
    };
    labels.sort((a, b) => (Number(b.dataset.rank) || 0) - (Number(a.dataset.rank) || 0)).forEach((el) => place(el, true));
    areas.forEach((el) => place(el, false));
}

/** One-line chip: [department dot] label | "3 floors" or the status. */
function labelHtml(b) {
    const title = b.short_name || b.name;
    const meta = b.status === 'under_construction' || b.status === 'planned' ? statusLabel(b.status) : floorCountLabel(b);
    const dept = b.department?.color;
    const cls = b.status === 'under_construction' ? ' is-construction' : b.status === 'planned' ? ' is-planned' : '';
    return `<div class="bldg-label${cls}" data-rank="${Number(b.floors) || 1}" title="${esc(b.name)} · ${esc(floorCountLabel(b))}">`
        + `<span class="bl-name">${esc(title)}</span><span class="bl-meta">${esc(meta)}</span></div>`;
}

/**
 * Draw every building into `layer` (cleared first).
 * `popup(b)` returns HTML for a click popup; omit it for display-only maps.
 * `skipId` leaves one building out (the admin is reshaping it as a draft).
 * `theme` matches the base map: 'light' or 'dark'.
 * `roofs` gives each building a solid roof (maps that draw shadows).
 * `extrude` draws it 2.5D, like OSM / bboxfinder: the roof lifted north by
 *   its height (see roofLiftM) and the viewer-facing walls filled in, shaded
 *   by `sun` (lit when facing it). Buildings are drawn back (north) to front
 *   (south) so nearer ones overlap the ones behind. Implies `roofs`.
 */
/**
 * `xray`: ids of buildings the current route goes into. In 2.5D their walls
 * and roof turn see-through and their real ground outline is drawn, with
 * the door gaps, so the route visibly enters through a door instead of
 * seeming to cross the (raised) roof.
 */
// viewDeg: the bearing the viewer looks towards (0 = north, the 2D map). Roofs
// lift that way and the walls facing back at the viewer are drawn, so a map
// turned to the walking heading (the tilted 3D map) still looks solid.
// liftScale: extra height for a laid-back map (vertical reads shorter there).
export function drawBuildings(layer, buildings, { popup = null, skipId = null, skipIds = null, theme = 'dark', roofs = false, extrude = false, sun = null, xray = null, viewDeg = 0, liftScale = 1 } = {}) {
    ensureStyles();
    layer._stopCranes?.();
    layer._cranes = [];
    layer.clearLayers();
    // skipIds: buildings drawn by someone else (e.g. cut away at a floor by drawFloorGuide).
    const list = (buildings || []).filter((b) => b.id !== skipId && !(skipIds && skipIds.has(b.id))
        && Array.isArray(b.polygon) && b.polygon.length >= 3);
    const vN = Math.cos(viewDeg * Math.PI / 180);
    const vE = Math.sin(viewDeg * Math.PI / 180);
    const kLng = Math.cos(((list[0]?.polygon?.[0]?.lat) || 0) * Math.PI / 180);
    // How far along the view a point is (larger = further from the viewer).
    const depth = (p) => p.lat * vN + p.lng * kLng * vE;
    if (extrude) {
        // Far buildings first, so nearer ones are drawn over them.
        const nearest = (b) => Math.min(...b.polygon.map(depth));
        list.sort((x, y) => nearest(y) - nearest(x));
    }
    for (const b of list) {
        const flat = buildingStyle(b.status, theme, b.department?.color);
        const style = roofs || extrude ? roofStyle(flat, theme) : flat;
        // Planned buildings do not exist yet: never extruded.
        const lift = extrude && b.status !== 'planned' ? (roofLiftM(buildingHeightM(b)) * liftScale) / 111320 : 0;
        // A point raised by a share f of the roof lift, towards the view direction.
        const raise = (p, f = 1) => [p.lat + lift * f * vN, p.lng + (lift * f * vE) / (kLng || 1)];
        const up = (p) => raise(p);
        const hit = [];
        const seeThrough = lift > 0 && xray && (xray.has ? xray.has(b.id) : xray.includes(b.id));
        // How its department dressed it (Building Studio); the plain look when nobody has, or in low
        // detail (slower phones), where only walls, roof and doors are drawn.
        const lite = lowDetail();
        const look = appearanceOf(lite ? null : b);
        const H = buildingHeightM(b);
        const placeLabel = () => {
            const c = polygonCentroid(b.polygon);
            if (!c) return;
            L.marker([c.lat + lift, c.lng], {
                icon: L.divIcon({ className: '', html: labelHtml(b), iconSize: [0, 0] }),
                interactive: false, keyboard: false,
            }).addTo(layer);
        };
        if (lift > 0 && b.status === 'under_construction') {
            // Being built: its frame, hollow-block walls going up, scaffolding and a tower crane (as in 3D).
            const site = drawSite25D(layer, b, { raise, kLng, sun, theme, viewDeg, depth, interactive: Boolean(popup) });
            if (popup) for (const shape of site) shape.bindPopup(() => popup(b));
            placeLabel();
            continue;
        }

        if (lift > 0) {
            const wallBase = look.walls.color
                ? { shade: mixHex(look.walls.color, '#000000', 0.4), lit: look.walls.color }
                : (theme === 'dark' ? WALL.dark : WALL.light);
            // Back walls first, so a nearer wall of the same building covers them.
            const walls = visibleWalls(b.polygon, viewDeg)
                .sort((w1, w2) => Math.min(depth(w2.a), depth(w2.b)) - Math.min(depth(w1.a), depth(w1.b)));
            for (const w of walls) {
                const light = wallLight(w.normalDeg, sun);
                const fill = b.status === 'under_construction' ? CAMPUS_COLORS.construction : mixHex(wallBase.shade, wallBase.lit, light);
                hit.push(L.polygon([[w.a.lat, w.a.lng], [w.b.lat, w.b.lng], up(w.b), up(w.a)], {
                    stroke: true, color: mixHex(wallBase.shade, '#000000', 0.25), weight: 0.6, opacity: seeThrough ? 0.35 : 0.55,
                    fill: true, fillColor: fill, fillOpacity: seeThrough ? 0.18 : (b.status === 'under_construction' ? 0.35 : 0.97),
                    lineJoin: 'round', interactive: Boolean(popup), className: popup ? 'campus-hit' : '',
                }).addTo(layer));
                if (b.status === 'under_construction' || seeThrough || lite) continue;
                // Contact shading: the foot of a wall is darker where sky light
                // is blocked by the ground (ambient occlusion), fading upwards.
                const at = (p, f) => raise(p, f);
                for (const [f0, f1, o] of [[0, 0.08, 0.16], [0.08, 0.2, 0.08]]) {
                    L.polygon([at(w.a, f0), at(w.b, f0), at(w.b, f1), at(w.a, f1)], {
                        stroke: false, fillColor: '#1a1a20', fillOpacity: o, interactive: false,
                    }).addTo(layer);
                }
                // Storey lines: one floor slab per level, so a 3-floor building
                // visibly has three floors (spacing from the real height).
                const storeys = Math.max(1, Number(b.floors) || Math.round(H / STOREY_M));
                // Its front: windows, arches or pillars on every storey (Building Studio).
                facade25D(layer, w, look, at, H, storeys, kLng);
                for (let k = 1; k < storeys; k += 1) {
                    const f = k / storeys;
                    L.polyline([at(w.a, f), at(w.b, f)], look.walls.accent
                        ? { color: look.walls.accent, weight: 1.8, opacity: 0.95, interactive: false }
                        : { color: mixHex(fill, '#000000', 0.35), weight: 1, opacity: 0.38, interactive: false }).addTo(layer);
                }
            }
            // Doors on the walls facing the viewer: a dark opening with a
            // light frame, door-high (doors on the far walls are hidden by
            // the building itself, as in real life).
            const doorLift = (Math.min(roofLiftM(DOOR_HEIGHT_M), roofLiftM(buildingHeightM(b)) * 0.85) * liftScale) / 111320;
            const RAD = Math.PI / 180;
            const shift = (p, bearing, m) => ({
                lat: p.lat + (Math.cos(bearing * RAD) * m) / 111320,
                lng: p.lng + (Math.sin(bearing * RAD) * m) / (111320 * (kLng || 1)),
            });
            let frontDoor = null;
            for (const d of doorFrames(b.polygon, b.doors)) {
                // Only doors on walls facing the viewer.
                if (Math.cos((d.normalDeg - (viewDeg + 180)) * Math.PI / 180) <= 0.05) continue;
                if (!frontDoor) frontDoor = d;
                if (look.entrance.steps && !seeThrough) {
                    // Two shallow steps out from the threshold (Building Studio).
                    const alongDeg = Math.atan2((d.b.lng - d.a.lng) * (kLng || 1), d.b.lat - d.a.lat) / RAD;
                    for (let s = 0; s < 2; s += 1) {
                        const out0 = 0.15 + s * 0.45;
                        const out1 = out0 + 0.45;
                        const p0 = shift(d.a, alongDeg + 180, 0.55 + s * 0.08);
                        const p1 = shift(d.b, alongDeg, 0.55 + s * 0.08);
                        L.polygon([
                            shift(p0, d.normalDeg, out0), shift(p1, d.normalDeg, out0),
                            shift(p1, d.normalDeg, out1), shift(p0, d.normalDeg, out1),
                        ], {
                            color: '#8d877c', weight: 0.5, opacity: 0.8,
                            fillColor: s ? '#c9c4b8' : '#b9b5ac', fillOpacity: 1, interactive: false,
                        }).addTo(layer);
                    }
                }
                doorway(layer, d, doorLift, { viewDeg, kLng, style: look.entrance.door, color: look.entrance.doorColor });
                if (look.entrance.canopy && !seeThrough) {
                    canopy25D(layer, d, look.entrance.color, raise, H, kLng, look.entrance.canopyShape);
                }
            }
            if (frontDoor && !seeThrough) {
                drawDecor25D(layer, look, frontDoor, { raise, H, kLng, shift });
            }
        }

        // Roof surface brightness follows the sun's height (bright at noon,
        // greyer at dawn and dusk); the rim (outer ring) is a touch darker.
        // A sloped or curved roof (Building Studio): its faces, shaded by the sun, from the eave to the top.
        const slopes = lift > 0 && !seeThrough && b.status === 'existing' && look.roof.style !== 'flat'
            ? slopedRoof25D(layer, b, look, { raise, H, sun, depth, outline: style, interactive: Boolean(popup) })
            : null;
        const flatRoof = lift > 0 && b.status === 'existing' && !seeThrough && !slopes && !lite;
        const surface = flatRoof
            ? (look.roof.color
                ? mixHex(mixHex(look.roof.color, '#000000', 0.25), look.roof.color, roofLight(sun))
                : mixHex(ROOF_DIM[theme] || ROOF_DIM.light, ROOF[theme] || ROOF.light, roofLight(sun)))
            : null;
        const roof = slopes ? slopes[0] : L.polygon(b.polygon.map(up), {
            ...style,
            ...(flatRoof ? { fillColor: mixHex(surface, '#000000', 0.07), fillOpacity: 0.97 } : {}),
            ...(seeThrough ? { fillOpacity: 0.12, opacity: 0.55, dashArray: '5, 5' } : {}),
            interactive: Boolean(popup),
            className: popup ? 'campus-hit' : '',
        }).addTo(layer);
        hit.push(...(slopes || [roof]));
        // A water tank on the roof, standing above the roof surface.
        if (lift > 0 && !seeThrough && look.decor.tank) {
            const c = polygonCentroid(b.polygon);
            if (c) {
                const ring = [];
                for (let i = 0; i < 14; i += 1) {
                    const th = (i / 14) * Math.PI * 2;
                    ring.push(raise({
                        lat: c.lat + (Math.cos(th) * 0.95) / 111320,
                        lng: c.lng + (Math.sin(th) * 0.95) / (111320 * (kLng || 1)),
                    }, 1 + 1.5 / H));
                }
                L.polygon(ring, { color: '#5d636b', weight: 0.8, opacity: 0.9, fillColor: '#9aa3a8', fillOpacity: 1, interactive: false }).addTo(layer);
            }
        }
        if (seeThrough) {
            // The real ground outline with its door gaps, and each door as a
            // transparent glass threshold: the route below walks in through one of them.
            for (const wall of doorGapWalls(b.polygon, b.doors)) {
                L.polyline(wall.map((p) => [p.lat, p.lng]), { color: '#16161b', weight: 3, opacity: 0.9, lineCap: 'butt', interactive: false }).addTo(layer);
            }
            for (const d of doorFrames(b.polygon, b.doors)) {
                L.polyline([[d.a.lat, d.a.lng], [d.b.lat, d.b.lng]], { color: '#c9e1e8', weight: 3, opacity: 0.72, lineCap: 'butt', interactive: false }).addTo(layer);
            }
        }
        if (lift === 0) {
            // Flat map: each door is a light gap across the outline.
            for (const d of doorFrames(b.polygon, b.doors)) {
                const line = [[d.a.lat, d.a.lng], [d.b.lat, d.b.lng]];
                // Glass doors are transparent: retain only a subtle pale edge,
                // never a solid green or white filled door on the flat map.
                L.polyline(line, { color: '#b9d9e2', weight: 2, opacity: 0.7, lineCap: 'butt', interactive: false }).addTo(layer);
            }
        }

        if (flatRoof) {
            const inner = insetPolygon(b.polygon, PARAPET_W);
            if (inner) {
                const innerUp = inner.map(up);
                // The roof inside the parapet.
                L.polygon(innerUp, { stroke: false, fillColor: surface, fillOpacity: 1, interactive: false }).addTo(layer);
                // The rim on the sun side throws a short shadow across the roof.
                const quads = parapetShadowQuads(inner, sun);
                if (quads.length) {
                    L.polygon(quads.map((q) => q.map(up)), {
                        stroke: false, fillColor: shadowColor(sun), fillOpacity: 0.2, fillRule: 'nonzero', interactive: false,
                    }).addTo(layer);
                }
                // Inner lip of the rim: catches light where it faces the sun,
                // dark on the far side (reads as a raised edge, not a line).
                for (const e of edgesWithNormals(inner)) {
                    const facing = sun && sun.altitudeDeg > 0 ? Math.cos((e.normalDeg - sun.azimuthDeg) * Math.PI / 180) : 0;
                    // The lip's own face points inwards: opposite to the edge's outward normal.
                    const lit = -facing;
                    L.polyline([up(e.a), up(e.b)], {
                        color: lit > 0.1 ? '#ffffff' : '#2a2a32',
                        weight: 1.1, opacity: lit > 0.1 ? 0.75 * lit : 0.22 + 0.2 * Math.max(0, -lit),
                        interactive: false, lineCap: 'round',
                    }).addTo(layer);
                }
            }
        }
        if (popup) {
            for (const shape of hit) shape.bindPopup(() => popup(b));
            // Hover lift: a slightly stronger edge and fill on the roof says "tap me".
            const on = () => roof.setStyle({ weight: style.weight + 1, fillOpacity: Math.min(1, style.fillOpacity + 0.08) });
            const off = () => roof.setStyle({ weight: style.weight, fillOpacity: style.fillOpacity });
            for (const shape of hit) { shape.on('mouseover', on); shape.on('mouseout', off); }
        }
        placeLabel();
    }
    const cranes = layer._cranes;
    const reduce = typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (cranes?.length && reduce && typeof window !== 'undefined') {
        // Reduced motion: everything holds still, but the workers still re-size with the zoom.
        let map = null;
        const still = () => { if (layer._map) for (const update of cranes) update(0); };
        const attach = () => { map = layer._map; map?.on('zoomend', still); still(); };
        if (layer._map) attach(); else layer.once('add', attach);
        const stop = () => {
            map?.off('zoomend', still);
            layer.off('add', attach);
            layer.off('remove', stop);
        };
        layer.on('remove', stop);
        layer._stopCranes = stop;
    }
    if (cranes?.length && !reduce && typeof window !== 'undefined') {
        let raf = 0;
        let lastTick = -Infinity;
        // The cranes are a few degrees of slew: TARGET_FPS is plenty, and a drifting roof crane
        // must not cost the map a full frame budget (framePacing.js).
        const step = (now) => {
            raf = window.requestAnimationFrame(step);
            if (!layer._map || document.hidden || !isDue(now, lastTick)) return;
            lastTick = now;
            const sec = now / 1000;
            for (const update of cranes) update(sec);
        };
        raf = window.requestAnimationFrame(step);
        const stop = () => {
            window.cancelAnimationFrame(raf);
            layer.off('remove', stop);
        };
        layer.on('remove', stop);
        layer._stopCranes = stop;
    }
}

/**
 * A wall's front in 2.5D (Building Studio): on every storey, a window per bay (BAY_M) or an arched
 * opening, and with pillars a strip of the accent colour at every bay. One path each, however many bays.
 * `at(p, f)`: a point raised by a share f of the building's height `H`.
 */
function facade25D(layer, w, look, at, H, levels, kLng) {
    const len = Math.hypot((w.b.lat - w.a.lat) * 111320, (w.b.lng - w.a.lng) * 111320 * (kLng || 1));
    if (len < 2 || !(H > 0)) return;
    const bays = Math.max(1, Math.round(len / BAY_M));
    const storeyH = H / levels;
    const pt = (t, hM) => at({ lat: w.a.lat + (w.b.lat - w.a.lat) * t, lng: w.a.lng + (w.b.lng - w.a.lng) * t }, hM / H);
    const facade = look.facade;
    if (facade === 'none') return;
    const arched = facade === 'arches' || facade === 'balcony';
    const frame = look.windows.frame;
    const openings = [];
    const awnings = [];
    for (let k = 0; k < levels; k += 1) {
        const y = k * storeyH;
        for (let i = 0; i < bays; i += 1) {
            if (arched) {
                const tc = (i + 0.5) / bays;
                const rt = 0.38 / bays;
                const spring = y + storeyH * 0.52;
                const ring = [pt(tc - rt, y + storeyH * 0.12)];
                for (let s = 0; s <= 8; s += 1) {
                    const th = Math.PI - (s / 8) * Math.PI;
                    ring.push(pt(tc + rt * Math.cos(th), spring + storeyH * 0.32 * Math.sin(th)));
                }
                ring.push(pt(tc + rt, y + storeyH * 0.12));
                openings.push([ring]);
            } else {
                const glazed = facade === 'glass';
                const t0 = (i + (glazed ? 0.1 : 0.22)) / bays;
                const t1 = (i + (glazed ? 0.9 : 0.78)) / bays;
                const low = y + storeyH * (glazed ? 0.16 : 0.32);
                const high = y + storeyH * (glazed ? 0.86 : 0.72);
                if (facade === 'louvres') {
                    // A louvre screen: slats across the opening, not glass.
                    const slats = [];
                    for (let s = 0; s < 6; s += 1) {
                        const yy = low + ((high - low) * s) / 6;
                        slats.push([[pt(t0, yy), pt(t1, yy), pt(t1, yy + storeyH * 0.05), pt(t0, yy + storeyH * 0.05)]]);
                    }
                    openings.push(...slats);
                } else {
                    openings.push([[pt(t0, low), pt(t1, low), pt(t1, high), pt(t0, high)]]);
                }
                if (look.windows.awning) {
                    // The concrete eyebrow over the window, standing a little proud of the wall.
                    awnings.push([[pt(t0 - 0.03 / bays, high + storeyH * 0.03), pt(t1 + 0.03 / bays, high + storeyH * 0.03),
                        pt(t1 + 0.03 / bays, high + storeyH * 0.12), pt(t0 - 0.03 / bays, high + storeyH * 0.12)]]);
                }
            }
        }
    }
    // A balcony's walkway rail, on every storey: the open gallery of the old blocks.
    if (facade === 'balcony') {
        const rails = [];
        for (let k = 1; k <= levels; k += 1) {
            const y = k * storeyH - storeyH * 0.06;
            rails.push([pt(0, y), pt(1, y)]);
        }
        L.polyline(rails, { color: '#5d636b', weight: 1.4, opacity: 0.9, interactive: false, lineCap: 'round' }).addTo(layer);
    }
    L.polygon(openings, {
        stroke: Boolean(frame), color: frame || '#000000', weight: frame ? 1.1 : 0, opacity: frame ? 1 : 0,
        fillColor: arched ? '#3b3631' : (frame ? mixHex(frame, '#000000', 0.55) : '#2b3440'), fillOpacity: facade === 'louvres' ? 0.9 : 0.85, interactive: false,
    }).addTo(layer);
    if (awnings.length) {
        L.polygon(awnings, { color: '#b9b5ac', weight: 0.6, opacity: 0.8, fillColor: '#efece4', fillOpacity: 1, interactive: false }).addTo(layer);
    }
    if (facade === 'pillars') {
        const dt = 0.35 / len;
        const strips = [];
        for (let i = 0; i <= bays; i += 1) {
            const t0 = Math.max(0, i / bays - dt);
            const t1 = Math.min(1, i / bays + dt);
            strips.push([[pt(t0, 0), pt(t1, 0), pt(t1, H), pt(t0, H)]]);
        }
        L.polygon(strips, { stroke: false, fillColor: look.walls.accent || '#b9b5ac', fillOpacity: 0.95, interactive: false }).addTo(layer);
    }
    // The department's band along the foot of the wall: the maroon or salmon stripe of the photos.
    if (look.walls.band) {
        L.polygon([[pt(0, 0), pt(1, 0), pt(1, storeyH * 0.22), pt(0, storeyH * 0.22)]], {
            stroke: false, fillColor: look.walls.band, fillOpacity: 0.95, interactive: false,
        }).addTo(layer);
    }
}

/** A canopy over a door in 2.5D: a slab door-high, reaching 1.6 m out and a little past each side. */
function canopy25D(layer, d, color, raise, H, kLng, shape = 'slab') {
    if (!(H > DOOR_HEIGHT_M)) return;
    const RAD = Math.PI / 180;
    const shift = (p, bearing, m) => ({
        lat: p.lat + (Math.cos(bearing * RAD) * m) / 111320,
        lng: p.lng + (Math.sin(bearing * RAD) * m) / (111320 * (kLng || 1)),
    });
    const alongDeg = Math.atan2((d.b.lng - d.a.lng) * (kLng || 1), d.b.lat - d.a.lat) / RAD;
    const a = shift(d.a, alongDeg + 180, 0.7);
    const b = shift(d.b, alongDeg, 0.7);
    const f = (DOOR_HEIGHT_M + 0.45) / H;
    let plan;
    if (shape === 'curved') {
        // Bowed out at the middle: a curved canopy in plan.
        const out = [a, b];
        for (let s = 0; s <= 6; s += 1) {
            const t = 1 - s / 6;
            const p = { lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t };
            out.push(shift(p, d.normalDeg, 1.6 + 0.5 * Math.sin(Math.PI * t)));
        }
        plan = out;
    } else {
        plan = [a, b, shift(b, d.normalDeg, 1.6), shift(a, d.normalDeg, 1.6)];
    }
    L.polygon(plan.map((p) => raise(p, f)), {
        color: mixHex(color, '#000000', 0.35), weight: 0.6, fillColor: color, fillOpacity: 1, interactive: false,
    }).addTo(layer);
}

/**
 * The decorations a department dressed its front with (Building Studio): planter boxes and air-con
 * units beside the door, and flags strung across the front. Drawn on the wall of the main door, the
 * side the map looks at. `shift(p, bearing, m)` moves a point; `raise(p, f)` lifts it by a share of H.
 */
function drawDecor25D(layer, look, d, { raise, H, kLng, shift }) {
    const decor = look.decor;
    if (!decor.planters && !decor.ac && !decor.bunting) return;
    const RAD = Math.PI / 180;
    const alongDeg = Math.atan2((d.b.lng - d.a.lng) * (kLng || 1), d.b.lat - d.a.lat) / RAD;
    const mid = { lat: (d.a.lat + d.b.lat) / 2, lng: (d.a.lng + d.b.lng) / 2 };
    // A rectangle `along` metres sideways of the door, `out` metres in front of the wall, raised `f` up it.
    const quad = (along, out, halfAlong, halfOut, f = 0) => {
        const c0 = shift(shift(mid, alongDeg, along), d.normalDeg, out);
        const side = (m) => shift(c0, alongDeg + 90, m);
        return [
            shift(side(-halfAlong), d.normalDeg, -halfOut), shift(side(halfAlong), d.normalDeg, -halfOut),
            shift(side(halfAlong), d.normalDeg, halfOut), shift(side(-halfAlong), d.normalDeg, halfOut),
        ].map((p) => raise(p, f));
    };
    if (decor.planters) {
        const pots = [];
        const leaves = [];
        for (const along of [-3.4, 3.4]) {
            pots.push([quad(along, 0.9, 0.9, 0.3)]);
            leaves.push([quad(along, 0.9, 0.78, 0.2)]);
        }
        L.polygon(pots, { color: '#8d877c', weight: 0.5, opacity: 0.85, fillColor: '#c9c4b8', fillOpacity: 1, interactive: false }).addTo(layer);
        L.polygon(leaves, { stroke: false, fillColor: '#4f7a3a', fillOpacity: 0.95, interactive: false }).addTo(layer);
    }
    if (decor.ac) {
        // Wall-hung air-con units, halfway up the front.
        const units = [];
        for (const along of [-4.8, 4.8]) units.push([quad(along, 0.32, 0.5, 0.18, 0.5)]);
        L.polygon(units, { color: '#5d636b', weight: 0.6, opacity: 0.9, fillColor: '#dadde0', fillOpacity: 1, interactive: false }).addTo(layer);
    }
    if (decor.bunting) {
        // Flags strung across the front, above the doors.
        const f = Math.min(1, (DOOR_HEIGHT_M + 1.6) / (H || 1));
        const a = shift(mid, alongDeg + 90, -4.2);
        const z = shift(mid, alongDeg + 90, 4.2);
        L.polyline([raise(a, f), raise(z, f)], { color: '#5d636b', weight: 1.1, opacity: 0.85, interactive: false }).addTo(layer);
        const colors = ['#b3262e', '#2f6fb3', '#f2c94c', '#2f9e5f'];
        for (let i = 0; i < 8; i += 1) {
            const t = (i + 0.5) / 8;
            const p = { lat: a.lat + (z.lat - a.lat) * t, lng: a.lng + (z.lng - a.lng) * t };
            L.polygon([
                raise(shift(p, alongDeg + 90, -0.13), f),
                raise(shift(p, alongDeg + 90, 0.13), f),
                raise(shift(p, alongDeg, 0.4), f - 0.02),
            ], { stroke: false, fillColor: colors[i % colors.length], fillOpacity: 0.95, interactive: false }).addTo(layer);
        }
    }
}

/**
 * A sloped or curved roof in 2.5D: from its eave (in the department's outline colour, the shape that is
 * tapped) up to its top, every face shaded by where it faces the sun, far faces first.
 * Returns the shapes to tap (the eave first), or null when the outline cannot take a sloped roof.
 */
function slopedRoof25D(layer, b, look, { raise, H, sun, depth, outline, interactive }) {
    const c = polygonCentroid(b.polygon);
    if (!c || !(H > 0)) return null;
    const local = b.polygon.map((p) => { const [x, y] = toLocalMeters(+p.lat, +p.lng, c.lat, c.lng); return { x, y }; });
    const { rings } = roofLayers(local, look.roof.style);
    if (rings.length < 2) return null;
    const back = (q) => { const p = fromLocalMeters(c.lat, c.lng, q.x, q.y); return { lat: p.latitude, lng: p.longitude }; };
    const at = (q, h) => raise(back(q), (H + h) / H);
    const color = roofColorOf(look);
    const tap = interactive ? { interactive: true, className: 'campus-hit' } : { interactive: false };
    const shapes = [L.polygon(rings[0].pts.map((q) => at(q, rings[0].h)), {
        ...outline, fillColor: mixHex(color, '#000000', 0.3), fillOpacity: 1, ...tap,
    }).addTo(layer)];
    const faces = [];
    // The roof's surface: ribs up each slope for metal, rows across it for tile and shingle.
    const material = look.roof.material;
    const ribs = [];
    const rows = [];
    for (let k = 0; k + 1 < rings.length; k += 1) {
        const A = rings[k];
        const B = rings[k + 1];
        const n = A.pts.length;
        for (let i = 0; i < n; i += 1) {
            const a0 = A.pts[i];
            const a1 = A.pts[(i + 1) % n];
            const b0 = B.pts[i];
            const b1 = B.pts[(i + 1) % n];
            // The rings run counter-clockwise: the side's outward normal is to its right.
            const normalDeg = ((Math.atan2(a1.y - a0.y, -(a1.x - a0.x)) * 180) / Math.PI + 360) % 360;
            const run = Math.hypot(b0.x - a0.x, b0.y - a0.y) || 1;
            const steep = Math.min(1, (B.h - A.h) / run);
            const light = (1 - steep) * roofLight(sun) + steep * wallLight(normalDeg, sun);
            faces.push({
                pts: [at(a0, A.h), at(a1, A.h), at(b1, B.h), at(b0, B.h)],
                far: depth(back({ x: (a0.x + a1.x) / 2, y: (a0.y + a1.y) / 2 })),
                fill: mixHex(mixHex(color, '#000000', 0.45), color, 0.25 + 0.75 * light),
            });
            if (material === 'metal') {
                // Ribs up the slope, about every 0.45 m along the eave.
                for (let t = 0.08; t < 1; t += 0.1) {
                    const p0 = { x: a0.x + (a1.x - a0.x) * t, y: a0.y + (a1.y - a0.y) * t };
                    const p1 = { x: b0.x + (b1.x - b0.x) * t, y: b0.y + (b1.y - b0.y) * t };
                    ribs.push([at(p0, A.h), at(p1, B.h)]);
                }
            } else if (material === 'tile' || material === 'shingle') {
                for (let s = 0.15; s < 1; s += 0.2) {
                    const h = A.h + (B.h - A.h) * s;
                    rows.push([
                        at({ x: a0.x + (b0.x - a0.x) * s, y: a0.y + (b0.y - a0.y) * s }, h),
                        at({ x: a1.x + (b1.x - a1.x) * s, y: a1.y + (b1.y - a1.y) * s }, h),
                    ]);
                }
            }
        }
    }
    faces.sort((f1, f2) => f2.far - f1.far);
    for (const f of faces) {
        shapes.push(L.polygon(f.pts, { color: mixHex(color, '#000000', 0.5), weight: 0.5, opacity: 0.6, fillColor: f.fill, fillOpacity: 1, lineJoin: 'round', ...tap }).addTo(layer));
    }
    const grooves = ribs.length ? ribs : rows;
    if (grooves.length) {
        L.polyline(grooves, {
            color: mixHex(color, '#000000', 0.2), weight: 0.5, opacity: 0.4, interactive: false, lineCap: 'round',
        }).addTo(layer);
    }
    const top = rings[rings.length - 1];
    shapes.push(L.polygon(top.pts.map((q) => at(q, top.h)), {
        color: mixHex(color, '#000000', 0.5), weight: 0.5, opacity: 0.6, fillColor: mixHex(mixHex(color, '#000000', 0.3), color, roofLight(sun)), fillOpacity: 1, ...tap,
    }).addTo(layer));
    return shapes;
}

const SITE = {
    concrete: '#a9a59d',
    concreteEdge: '#6f6a62',
    blocks: { light: ['#8d877c', '#d2ccbf'], dark: ['#3a3833', '#6d6a62'] },
    steel: '#5d636b',
    plank: '#9a7446',
    crane: '#f2b705',
    craneEdge: '#3b2f05',
};

/**
 * A building under construction in 2.5D, like the 3D views: the top storey's floor slab (no roof yet),
 * hollow-block walls going up on the sides facing the viewer (the top storey part way), the concrete
 * columns standing above them, scaffolding in front, a yellow tower crane by the longest near side with
 * its jib over the building, and pallets of blocks on the ground. How far along it is comes from its id.
 * `raise(p, f)`: a point lifted by a share f of the building's full height. Returns the shapes to click.
 */
function drawSite25D(layer, b, { raise, kLng, sun, theme, viewDeg, depth, interactive }) {
    const H = buildingHeightM(b);
    const levels = Math.max(1, Number(b.floors) || Math.round(H / STOREY_M));
    const storeyH = H / levels;
    const rand = seededRandom((Number(b.id) || 1) * 7 + 3);
    const RAD = Math.PI / 180;
    const at = (p, hM) => raise(p, hM / H);
    const move = (p, bearingDeg, m) => ({
        lat: p.lat + (Math.cos(bearingDeg * RAD) * m) / 111320,
        lng: p.lng + (Math.sin(bearingDeg * RAD) * m) / (111320 * (kLng || 1)),
    });
    const along = (w, t) => ({ lat: w.a.lat + (w.b.lat - w.a.lat) * t, lng: w.a.lng + (w.b.lng - w.a.lng) * t });
    const lengthM = (w) => Math.hypot((w.b.lat - w.a.lat) * 111320, (w.b.lng - w.a.lng) * 111320 * (kLng || 1));
    const line = (pts, color, weight, opacity = 1) => L.polyline(pts, { color, weight, opacity, interactive: false, lineCap: 'round', lineJoin: 'round' }).addTo(layer);
    const click = interactive ? { interactive: true, className: 'campus-hit' } : { interactive: false };
    const shapes = [];
    const slabH = (levels - 1) * storeyH;
    const wallTop = slabH + storeyH * (0.3 + rand() * 0.35);

    // The floor of the top storey (the roof is not cast yet), seen through the open frame.
    shapes.push(L.polygon(b.polygon.map((p) => at(p, slabH)), {
        color: SITE.concreteEdge, weight: 0.8, fillColor: theme === 'dark' ? '#55524c' : '#bdb8ae', fillOpacity: 0.95, ...click,
    }).addTo(layer));

    const walls = visibleWalls(b.polygon, viewDeg)
        .sort((w1, w2) => Math.min(depth(w2.a), depth(w2.b)) - Math.min(depth(w1.a), depth(w1.b)));
    const [shade, lit] = SITE.blocks[theme] || SITE.blocks.light;
    // Low detail: the walls, slabs and plain columns only (no block courses or scaffolding).
    const lite = lowDetail();
    for (const w of walls) {
        const len = lengthM(w);
        // Hollow blocks up to this side's height (some sides further behind than others).
        const top = Math.max(0.6, wallTop - (rand() < 0.4 ? rand() * storeyH * 0.6 : 0));
        const fill = mixHex(shade, lit, wallLight(w.normalDeg, sun));
        shapes.push(L.polygon([[w.a.lat, w.a.lng], [w.b.lat, w.b.lng], at(w.b, top), at(w.a, top)], {
            color: mixHex(fill, '#000000', 0.35), weight: 0.6, fillColor: fill, fillOpacity: 0.97, lineJoin: 'round', ...click,
        }).addTo(layer));
        // Block courses.
        if (!lite) for (let y = 0.8; y < top - 0.1; y += 0.8) line([at(w.a, y), at(w.b, y)], mixHex(fill, '#000000', 0.4), 0.7, 0.6);
        // Floor slabs and columns, the columns standing bare above the walls.
        for (let k = 1; k < levels; k += 1) line([at(w.a, k * storeyH), at(w.b, k * storeyH)], SITE.concrete, 2.2);
        const bays = Math.max(1, Math.round(len / 4.5));
        for (let i = 0; i <= bays; i += 1) {
            const p = along(w, i / bays);
            if (!lite) line([at(p, 0), at(p, H + 0.6)], SITE.concreteEdge, 3.2);
            line([at(p, 0), at(p, H + 0.6)], SITE.concrete, 2);
        }
        if (lite) continue;
        // Scaffolding a metre out from the wall: standards, braces and a plank every 2 m up.
        const scaffTop = Math.min(H + 1, top + 1.5);
        const o = { a: move(w.a, w.normalDeg, 1), b: move(w.b, w.normalDeg, 1) };
        const sBays = Math.max(1, Math.round(len / 2.2));
        for (let i = 0; i <= sBays; i += 1) {
            const p = along(o, i / sBays);
            line([at(p, 0), at(p, scaffTop)], SITE.steel, 1, 0.9);
        }
        for (let i = 0; i < sBays; i += 1) {
            const zig = [];
            for (let y = 0, k = i; y <= scaffTop + 0.01; y += 2, k += 1) zig.push(at(along(o, (i + (k % 2)) / sBays), Math.min(y, scaffTop)));
            line(zig, SITE.steel, 0.6, 0.7);
        }
        for (let y = 2; y <= scaffTop + 0.01; y += 2) {
            line([at(o.a, y), at(o.b, y)], SITE.steel, 0.8, 0.9);
            line([at(along(o, 0), y + 0.05), at(along(o, 1), y + 0.05)], SITE.plank, 1.3, 0.8);
        }
    }

    // Pallets of blocks: little 2.5D boxes.
    const box = (c, h, from = 0) => {
        const ring = [move(move(c, 90, -0.6), 0, -0.5), move(move(c, 90, 0.6), 0, -0.5), move(move(c, 90, 0.6), 0, 0.5), move(move(c, 90, -0.6), 0, 0.5)];
        for (const f of visibleWalls(ring, viewDeg)) {
            L.polygon([at(f.a, from), at(f.b, from), at(f.b, from + h), at(f.a, from + h)], { color: '#55524c', weight: 0.5, fillColor: mixHex(shade, lit, wallLight(f.normalDeg, sun)), fillOpacity: 1, interactive: false }).addTo(layer);
        }
        L.polygon(ring.map((q) => at(q, from + h)), { color: '#55524c', weight: 0.5, fillColor: lit, fillOpacity: 1, interactive: false }).addTo(layer);
    };

    const style = b.construction_style || 'crane';
    // Low detail (slower phones): the site without its crew or crane, the costliest thing on the map.
    const withCrane = style !== 'workers' && !lowDetail();
    const withWorkers = (style === 'workers' || style === 'workers_crane') && !lowDetail();

    // The tower crane, standing out from the longest side facing the viewer, its jib over the building.
    const front = walls.reduce((best, w) => (!best || lengthM(w) > lengthM(best) ? w : best), null);
    if (!front) return shapes;
    const base = move(along(front, 0.25 + rand() * 0.5), front.normalDeg, 5);
    const inward = (front.normalDeg + 180 + (rand() - 0.5) * 60) % 360;
    const mastH = H + 9;
    const across = (front.normalDeg + 90) % 360;
    const yellow = (pts, weight = 1.6) => { line(pts, SITE.craneEdge, weight + 1.2, 0.8); line(pts, SITE.crane, weight); };
    // The materials yard: where the admin put it (site_yard), else beside the crane.
    const yard = b.site_yard ? { lat: +b.site_yard.lat, lng: +b.site_yard.lng } : move(move(base, front.normalDeg, 2.4), across, -4.5);
    for (let i = 0; i < 3; i += 1) box(move(yard, across, 1.5 - i * 1.5), 0.8);
    // Where the carriers set the blocks down: by the front wall, or, for a yard placed by hand, the
    // nearest side of the building, so nobody walks through it.
    const dropAt = (t) => {
        if (!b.site_yard) return move(along(front, t), front.normalDeg, 1.7);
        let best = null;
        for (let i = 0; i < b.polygon.length; i += 1) {
            const w = { a: b.polygon[i], b: b.polygon[(i + 1) % b.polygon.length] };
            const dx = (w.b.lng - w.a.lng) * (kLng || 1);
            const dy = w.b.lat - w.a.lat;
            const k = Math.max(0, Math.min(1, ((yard.lng - w.a.lng) * (kLng || 1) * dx + (yard.lat - w.a.lat) * dy) / (dx * dx + dy * dy || 1)));
            const q = along(w, k);
            const d = Math.hypot((yard.lat - q.lat) * 111320, (yard.lng - q.lng) * 111320 * (kLng || 1));
            if (!best || d < best.d) best = { q, d };
        }
        const toward = (Math.atan2((yard.lng - best.q.lng) * (kLng || 1), yard.lat - best.q.lat) / RAD + 360) % 360;
        return move(move(best.q, toward, Math.min(1.7, best.d)), toward + 90, (t - 0.38) * 6);
    };

    if (withWorkers) {
        // Each worker is a small person, not a stick figure: limbs and torso are strokes whose width
        // follows the zoom (fixed pixel widths read as twigs up close and as specks further out),
        // with trousers and boots, hands, a reflective two-band vest, a helmet whose peak shows the
        // way he faces, and a soft contact shadow, so he stands on the ground instead of floating.
        const mkLine = (color, opacity = 1) => L.polyline([], {
            color, weight: 1, opacity, interactive: false, lineCap: 'round', lineJoin: 'round',
        }).addTo(layer);
        const mkDot = (fillColor, color = fillColor, fillOpacity = 1) => L.circleMarker([0, 0], {
            radius: 1, color, weight: 0.6, fillColor, fillOpacity, interactive: false,
        }).addTo(layer);
        const SKIN = ['#c68e63', '#a8724c', '#d9a77f', '#8d5a3b'];
        const TROUSERS = ['#1f3a5f', '#3f3f46', '#4b5563', '#28364d'];

        const workers25D = [];
        const lineLengthM = (p, q) => Math.hypot((q.lat - p.lat) * 111320, (q.lng - p.lng) * 111320 * (kLng || 1));
        const addWorker25D = ({ vest = '#f97316', helmet = '#facc15', shirt = '#334155', action = 'walk', ...anim }) => {
            const skin = SKIN[Math.floor(rand() * SKIN.length)];
            const pants = TROUSERS[Math.floor(rand() * TROUSERS.length)];
            // Drawn back to front: shadow, legs and boots, body, arms and hands, head, helmet, load.
            const shadow = L.circleMarker([0, 0], {
                radius: 2, stroke: false, fillColor: '#0f172a', fillOpacity: 0.24, interactive: false,
            }).addTo(layer);
            const parts = {
                shadow,
                legL: mkLine(pants), legR: mkLine(pants),
                bootL: mkLine('#3b2a1a'), bootR: mkLine('#3b2a1a'),
                torso: mkLine(vest),
                // Flat-ended, so each reflective band stays a thin band instead of a round blob.
                stripeA: mkLine('#e5e7eb', 0.9).setStyle({ lineCap: 'butt' }),
                stripeB: mkLine('#e5e7eb', 0.9).setStyle({ lineCap: 'butt' }),
                armL: mkLine(shirt), armR: mkLine(shirt),
                handL: mkDot(skin), handR: mkDot(skin),
                head: mkDot(skin, '#3f2a1d'),
                hat: mkDot(helmet, mixHex(helmet, '#000000', 0.45)),
                brim: mkLine(mixHex(helmet, '#000000', 0.18)),
            };
            const prop = action === 'carry' ? mkLine('#b3ada2')
                : action === 'hammer' ? { handle: mkLine('#8a5a2b'), head: mkLine('#52525b') }
                    : action === 'shovel' ? { handle: mkLine('#9a6b3f'), blade: mkLine('#71717a') }
                        : action === 'lunch' ? { cup: mkDot('#f8fafc', '#3f2312'), bread: mkDot('#d97706', '#78350f') }
                        : action === 'radio' ? { body: mkLine('#1f2937'), aerial: mkLine('#0b0b0f') }
                        : action === 'measure' ? { tape: mkLine('#facc15'), case: mkDot('#facc15', '#854d0e') }
                            : null;
            workers25D.push({
                action, phase: rand() * Math.PI * 2, pace: 0.82 + rand() * 0.36,
                // The line, measured once: a walker paces it at `speed` metres a second (workerGait.js).
                lenM: anim.a && anim.b ? lineLengthM(anim.a, anim.b) : 0,
                ...parts, prop, ...anim,
            });
        };

        const cPt = { lat: b.polygon.reduce((s, p) => s + +p.lat, 0) / b.polygon.length, lng: b.polygon.reduce((s, p) => s + +p.lng, 0) / b.polygon.length };
        const w0 = walls[0];
        const w1 = walls[Math.min(1, walls.length - 1)];
        const midPt = (p, q, k) => ({ lat: p.lat + (q.lat - p.lat) * k, lng: p.lng + (q.lng - p.lng) * k });

        // 1. Walking across the upper open slab.
        addWorker25D({ action: 'walk', a: midPt(cPt, w0.a, 0.45), b: midPt(cPt, w0.b, 0.45), hBase: slabH, speed: 1.0 });
        // 2-6. The rest of the slab crew at work: a metre or two in from the edges.
        const inside = (w, t, m) => move(along(w, t), (w.normalDeg + 180) % 360, m);
        const side = walls.find((w) => w !== front) || front;
        // Checking the edge: leaning out over a side to look down it.
        addWorker25D({ action: 'edge', vest: '#eab308', pos: inside(side, 0.4, 0.55), bearing: side.normalDeg, hBase: slabH });
        // Signalling the crew below from the front edge, facing them.
        addWorker25D({ action: 'signal', helmet: '#f8fafc', pos: inside(front, 0.55, 0.6), bearing: front.normalDeg, hBase: slabH });
        // On the radio, half turned to the front.
        addWorker25D({ action: 'radio', helmet: '#f8fafc', shirt: '#1e3a8a', pos: midPt(cPt, inside(front, 0.3, 1.5), 0.5), bearing: (front.normalDeg + 40) % 360, hBase: slabH });
        // Stamping on the new slab for weak spots, working slowly along a strip of it.
        addWorker25D({ action: 'stomp', vest: '#eab308', a: midPt(cPt, w1.a, 0.35), b: midPt(cPt, w1.b, 0.35), bearing: front.normalDeg, hBase: slabH });
        // Measuring with a tape pinned at the front edge, backing away along it and back.
        addWorker25D({ action: 'measure', pos: inside(front, 0.15, 1.2), a: inside(front, 0.32, 1.2), b: inside(front, 0.7, 1.2), hBase: slabH });
        // 3 & 4. Walking along different ground sides.
        addWorker25D({ action: 'walk', a: move(along(front, 0.12), front.normalDeg, 2.1), b: move(along(front, 0.52), front.normalDeg, 2.1), hBase: 0, speed: 1.1 });
        addWorker25D({ action: 'walk', vest: '#eab308', a: move(along(w1, 0.18), w1.normalDeg, 2.2), b: move(along(w1, 0.82), w1.normalDeg, 2.2), hBase: 0, speed: 1.0 });
        // 5 & 6. Carrying hollow blocks from the pallets (end a) to the wall (end b).
        addWorker25D({ action: 'carry', helmet: '#f97316', a: move(move(yard, front.normalDeg, -0.9), across, 2), b: dropAt(0.48), hBase: 0, speed: 0.72 });
        addWorker25D({ action: 'carry', vest: '#eab308', a: move(move(yard, front.normalDeg, 0.2), across, 0.5), b: dropAt(0.28), hBase: 0, speed: 0.64 });
        // 7. Thinking (white-helmet foreman).
        addWorker25D({ action: 'think', vest: '#eab308', helmet: '#f8fafc', shirt: '#1e3a8a', pos: move(move(base, front.normalDeg, 0.8), across, -1.2), bearing: (front.normalDeg + 180) % 360, hBase: 0 });
        // 8. Looking up at the building.
        addWorker25D({ action: 'inspect', pos: move(along(front, 0.72), front.normalDeg, 3.6), bearing: (front.normalDeg + 180) % 360, hBase: 0 });
        // 9. Drinking coffee & eating bread/lunch beside the pallets.
        addWorker25D({ action: 'lunch', shirt: '#475569', pos: move(move(yard, front.normalDeg, -0.6), across, -0.1), bearing: (front.normalDeg + 210) % 360, hBase: 0 });
        // 10. One trade that changes from site to site, so no two sites move alike.
        const crew = Number(b.id) || 1;
        if (crew % 3 === 0) {
            addWorker25D({ action: 'hammer', pos: move(along(front, 0.62), front.normalDeg, 1.3), bearing: (front.normalDeg + 180) % 360, hBase: 0 });
        } else if (crew % 3 === 1) {
            addWorker25D({ action: 'shovel', vest: '#eab308', pos: move(along(front, 0.3), front.normalDeg, 3.2), bearing: front.normalDeg, hBase: 0 });
        } else {
            addWorker25D({
                action: 'climb', vest: '#eab308', pos: move(along(front, 0.9), front.normalDeg, 0.55),
                bearing: (front.normalDeg + 180) % 360, hBase: 0, climb: Math.min(2.6, Math.max(1.6, H * 0.55)),
            });
        }
        // 11. Signalling the crane.
        addWorker25D({ action: 'wave', helmet: '#f8fafc', pos: move(move(base, front.normalDeg, -0.6), across, 2.4), bearing: (front.normalDeg + 180) % 360, hBase: 0 });

        // Stroke widths as shares of how tall a person is drawn at this zoom (1.7 m on the 2.5D
        // lift), with a floor so a far-out worker is still a readable dot of colour.
        const SIZES = {
            leg: [0.075, 1.4], boot: [0.085, 1.6], torso: [0.2, 3], arm: [0.056, 1.1], hand: [0.03, 0.9],
            head: [0.064, 1.6], hat: [0.074, 1.9], brim: [0.034, 0.8], shadow: [0.13, 2.4],
            block: [0.15, 2.6], handle: [0.026, 0.9], tool: [0.06, 1.4], cup: [0.034, 1], bread: [0.04, 1.1],
        };
        let sizedFor = 0;
        const resize = () => {
            const map = layer._map;
            if (!map) return;
            const personPx = map.latLngToLayerPoint(at(cPt, 1.7)).distanceTo(map.latLngToLayerPoint(at(cPt, 0)));
            if (!(personPx > 0) || Math.abs(personPx - sizedFor) < sizedFor * 0.02) return;
            sizedFor = personPx;
            const px = (key) => Math.max(SIZES[key][1], SIZES[key][0] * personPx);
            for (const w of workers25D) {
                for (const part of [w.legL, w.legR]) part.setStyle({ weight: px('leg') });
                for (const part of [w.bootL, w.bootR]) part.setStyle({ weight: px('boot') });
                for (const part of [w.torso, w.stripeA, w.stripeB]) part.setStyle({ weight: px('torso') });
                for (const part of [w.armL, w.armR]) part.setStyle({ weight: px('arm') });
                w.handL.setRadius(px('hand'));
                w.handR.setRadius(px('hand'));
                w.head.setRadius(px('head'));
                w.hat.setRadius(px('hat'));
                w.brim.setStyle({ weight: px('brim') });
                w.shadow.setRadius(px('shadow'));
                if (w.action === 'carry') w.prop.setStyle({ weight: px('block') });
                if (w.action === 'hammer') { w.prop.handle.setStyle({ weight: px('handle') }); w.prop.head.setStyle({ weight: px('tool') }); }
                if (w.action === 'shovel') { w.prop.handle.setStyle({ weight: px('handle') }); w.prop.blade.setStyle({ weight: px('tool') }); }
                if (w.action === 'lunch') { w.prop.cup.setRadius(px('cup')); w.prop.bread.setRadius(px('bread')); }
                if (w.action === 'radio') { w.prop.body.setStyle({ weight: px('tool') }); w.prop.aerial.setStyle({ weight: px('handle') }); }
                if (w.action === 'measure') { w.prop.tape.setStyle({ weight: px('handle') }); w.prop.case.setRadius(px('cup')); }
            }
        };

        const updateWorkers = (timeSec) => {
            resize();
            for (const w of workers25D) {
                const t = timeSec + w.phase;
                let pos = w.pos;
                const pace = w.pace || 1;
                let bearing = w.bearing || 0;
                let stride = 0;
                let lean = 0;    // shoulders pushed forward of the hips (a walker leans into the step)
                let rise = 0;    // climbing
                let crouch = 0;  // hips dropping under a load, over a shovel, or to pick something up
                let loaded = false;
                let reach = 0;   // carriers: 1 = hands down at the ground (picking up / setting down)
                let stompLift = 0; // the right boot raised to stamp (stomp)
                let headFwd = 0;   // head pushed forward and down: looking at the slab or over the edge
                let headDrop = 0;
                if (w.action === 'walk' || w.action === 'carry') {
                    // Paced in metres a second, and his legs keep step with the ground he covers, so a
                    // worker walks across the site instead of sprinting it. He stops at each end: a
                    // carrier to set his block down at the wall or pick the next one up at the pallet,
                    // a walker just long enough to turn round on the spot (workerGait.js).
                    const carry = w.action === 'carry';
                    const gait = walkAlong(t, (w.speed || 1) * pace, w.lenM, carry ? CARRY_STEP_M : WALK_STEP_M, carry ? 1.6 : 0.7);
                    const mix = gait.along;
                    pos = { lat: w.a.lat + (w.b.lat - w.a.lat) * mix, lng: w.a.lng + (w.b.lng - w.a.lng) * mix };
                    const dLat = (w.b.lat - w.a.lat) * gait.dir * 111320;
                    const dLng = (w.b.lng - w.a.lng) * gait.dir * 111320 * (kLng || 1);
                    bearing = (Math.atan2(dLng, dLat) * 180) / Math.PI;
                    stride = Math.sin(gait.cycle);
                    lean = carry && gait.dir === 1 ? -0.04 : 0.06;
                    if (gait.pause >= 0) {
                        const p = gait.pause;
                        // Turning round in the last part of the stop, with a couple of small steps.
                        const turnFrom = carry ? 0.62 : 0;
                        const turn = p > turnFrom ? (p - turnFrom) / (1 - turnFrom) : 0;
                        const eased = turn * turn * (3 - 2 * turn);
                        bearing += 180 * eased;
                        stride = turn > 0 && turn < 1 ? Math.sin(turn * Math.PI * 2) * 0.35 : 0;
                        lean = 0;
                        if (carry) {
                            // Bend down and come back up over the first part of the stop.
                            const bend = p < turnFrom ? Math.sin((p / turnFrom) * Math.PI) : 0;
                            crouch = bend * 0.24;
                            lean = bend * 0.22;
                            reach = bend;
                            // At the wall (dir +1) the block leaves his hands halfway down; at the
                            // pallet (dir -1) the next one comes up with them.
                            loaded = gait.dir === 1 ? p < turnFrom * 0.5 : p > turnFrom * 0.5;
                        }
                    } else if (carry) {
                        loaded = gait.dir === 1;
                    }
                } else if (w.action === 'climb') {
                    rise = ((t * 0.13 * pace) % 1) * (w.climb || 2.4);
                    stride = Math.sin(t * 4.4 * pace);
                } else if (w.action === 'shovel') {
                    lean = 0.2;
                    crouch = 0.05;
                } else if (w.action === 'hammer') {
                    crouch = 0.03;
                } else if (w.action === 'stomp') {
                    // Three stamps on one spot, then a few slow steps on along the strip and stamp again.
                    const cycle = (t * 0.32 * pace) % 1;
                    const steps = cycle > 0.75 ? (cycle - 0.75) / 0.25 : 0;
                    const leg = Math.floor(t * 0.32 * pace);
                    const mix = 0.5 - 0.5 * Math.cos((leg + steps) * 0.9);
                    pos = { lat: w.a.lat + (w.b.lat - w.a.lat) * mix, lng: w.a.lng + (w.b.lng - w.a.lng) * mix };
                    if (steps > 0) {
                        stride = Math.sin(steps * Math.PI * 4);
                    } else {
                        const beat = (cycle / 0.75) * 3 % 1;
                        // Up slowly, down hard.
                        stompLift = beat < 0.7 ? Math.sin((beat / 0.7) * Math.PI * 0.5) : Math.max(0, 1 - (beat - 0.7) / 0.08);
                    }
                    headFwd = 0.08;
                    headDrop = 0.06;
                } else if (w.action === 'measure') {
                    // Backing away from the pinned end with the tape paying out, then reeling it in.
                    const mix = 0.5 - 0.5 * Math.cos(t * 0.35 * pace);
                    pos = { lat: w.a.lat + (w.b.lat - w.a.lat) * mix, lng: w.a.lng + (w.b.lng - w.a.lng) * mix };
                    const toEnd = Math.atan2((w.pos.lng - pos.lng) * (kLng || 1), w.pos.lat - pos.lat) * 180 / Math.PI;
                    bearing = toEnd;
                    stride = Math.sin(t * 3.4) * Math.abs(Math.sin(t * 0.35 * pace)) * 0.6;
                    crouch = 0.3;
                    lean = 0.22;
                    headFwd = 0.06;
                    headDrop = 0.05;
                } else if (w.action === 'edge') {
                    // Leaning out to look down the side, then straightening up again.
                    const look = Math.max(0, Math.sin(t * 0.45 * pace));
                    lean = 0.08 + look * 0.22;
                    crouch = look * 0.12;
                    headFwd = 0.04 + look * 0.1;
                    headDrop = look * 0.1;
                }
                // Standing workers shift their weight from foot to foot now and then.
                const standing = w.action !== 'walk' && w.action !== 'carry' && w.action !== 'climb' && w.action !== 'measure';
                const sway = standing ? Math.sin(t * 0.7) * 0.025 : 0;
                const ground = w.hBase + rise;
                const right = (bearing + 90) % 360;
                const back = (bearing + 180) % 360;
                const bob = Math.abs(stride) * 0.035;
                const hipH = ground + 0.86 + bob - crouch;
                const shH = ground + 1.42 + bob - crouch * 1.1;
                const hips = sway ? move(pos, right, sway) : pos;
                // Shoulders `lean` further along the facing than the hips.
                const shoulders = lean ? move(hips, bearing, lean) : hips;
                const hipL = move(hips, right, -0.1);
                const hipR = move(hips, right, 0.1);
                const swing = stride * 0.3;
                const footL = move(move(pos, right, -0.12), bearing, swing);
                const footR = move(move(pos, right, 0.12), bearing, -swing);
                // Knees fold back on the back swing (the boot lifts instead of sliding) and forward
                // when he crouches.
                const kneeL = move(midPt(hipL, footL, 0.5), back, Math.max(0, -stride) * 0.14 - crouch * 0.8);
                // A raised boot (stamping) brings its knee up and forward.
                const kneeR = move(midPt(hipR, footR, 0.5), back, Math.max(0, stride) * 0.14 - crouch * 0.8 - stompLift * 0.2);
                const kneeH = (hipH + ground) / 2 + crouch * 0.2;
                const liftL = Math.max(0, -stride) * 0.06;
                const liftR = Math.max(0, stride) * 0.06 + stompLift * 0.3;
                w.legL.setLatLngs([at(footL, ground + liftL), at(kneeL, kneeH), at(hipL, hipH)]);
                w.legR.setLatLngs([at(footR, ground + liftR), at(kneeR, kneeH + stompLift * 0.2), at(hipR, hipH)]);
                w.bootL.setLatLngs([at(move(footL, back, 0.04), ground + liftL), at(move(footL, bearing, 0.1), ground + liftL)]);
                w.bootR.setLatLngs([at(move(footR, back, 0.04), ground + liftR), at(move(footR, bearing, 0.1), ground + liftR)]);
                w.shadow.setLatLng(at(pos, w.hBase));
                w.torso.setLatLngs([at(hips, hipH), at(shoulders, shH)]);
                const band = (k0, k1) => [at(midPt(hips, shoulders, k0), hipH + (shH - hipH) * k0), at(midPt(hips, shoulders, k1), hipH + (shH - hipH) * k1)];
                w.stripeA.setLatLngs(band(0.3, 0.4));
                w.stripeB.setLatLngs(band(0.58, 0.68));

                const shL = move(shoulders, right, -0.2);
                const shR = move(shoulders, right, 0.2);
                let handL = move(move(shoulders, right, -0.25), bearing, -stride * 0.22);
                let handR = move(move(shoulders, right, 0.25), bearing, stride * 0.22);
                let handLH = ground + 0.9 + bob - crouch;
                let handRH = ground + 0.9 + bob - crouch;
                let headOff = 0;

                if (w.action === 'carry') {
                    if (loaded || reach > 0) {
                        // Both hands under the block, elbows tucked: the load sits between them. While
                        // he bends, the hands (and the block) go down towards the ground.
                        handL = move(move(shoulders, right, -0.17), bearing, 0.3 + reach * 0.08);
                        handR = move(move(shoulders, right, 0.17), bearing, 0.3 + reach * 0.08);
                        handLH = ground + 1.04 + bob - reach * 0.78;
                        handRH = handLH;
                    }
                    if (loaded) {
                        const blkL = move(move(shoulders, right, -0.2), bearing, 0.36 + reach * 0.08);
                        const blkR = move(move(shoulders, right, 0.2), bearing, 0.36 + reach * 0.08);
                        w.prop.setLatLngs([at(blkL, handLH + 0.03), at(blkR, handLH + 0.03)]);
                    } else {
                        w.prop.setLatLngs([]);
                    }
                } else if (w.action === 'hammer') {
                    // Two beats: lift, then hit. The whole body drops into the blow.
                    const beat = (t * 0.85 * pace) % 1;
                    const lift = beat < 0.7 ? Math.sin((beat / 0.7) * Math.PI * 0.5) : 0;
                    const hit = beat < 0.7 ? 0 : Math.sin(((beat - 0.7) / 0.3) * Math.PI);
                    handR = move(move(shoulders, right, 0.14), bearing, 0.2 - lift * 0.2 + hit * 0.2);
                    handRH = ground + 1.02 + lift * 0.72 - hit * 0.3;
                    handL = move(move(shoulders, right, -0.16), bearing, 0.24);
                    handLH = ground + 1.0;
                    const tip = move(handR, bearing, 0.2);
                    const tipH = handRH + 0.2 - hit * 0.4;
                    w.prop.handle.setLatLngs([at(handR, handRH), at(tip, tipH)]);
                    w.prop.head.setLatLngs([at(move(tip, right, -0.05), tipH), at(move(tip, right, 0.05), tipH)]);
                } else if (w.action === 'shovel') {
                    // Bent over the pile: scoop, straighten, throw it back over the shoulder.
                    const beat = (t * 0.5 * pace) % 1;
                    const dig = Math.sin(beat * Math.PI);
                    const toss = Math.max(0, Math.sin((beat - 0.45) * Math.PI * 1.8));
                    handL = move(move(shoulders, right, -0.14), bearing, 0.3 - toss * 0.42);
                    handLH = ground + 1.05 - dig * 0.26 + toss * 0.24;
                    handR = move(move(shoulders, right, 0.1), bearing, 0.18 - toss * 0.42);
                    handRH = handLH - 0.12;
                    const blade = move(handL, bearing, 0.72 - toss * 0.5);
                    const bladeH = ground + 0.06 + toss * 0.5;
                    w.prop.handle.setLatLngs([at(handR, handRH), at(blade, bladeH)]);
                    w.prop.blade.setLatLngs([at(blade, bladeH), at(move(blade, bearing, 0.16), bladeH - 0.02)]);
                } else if (w.action === 'wave') {
                    // Signalling the crane: arm up, hand sweeping.
                    const sweep = Math.sin(t * 3.1 * pace);
                    handR = move(move(shoulders, right, 0.3 + sweep * 0.2), bearing, 0.08);
                    handRH = ground + 1.86 + sweep * 0.06;
                    handL = move(move(shoulders, right, -0.24), bearing, 0.06);
                    handLH = ground + 1.0;
                } else if (w.action === 'climb') {
                    // Up the scaffold, hand over hand with the feet.
                    handL = move(move(shoulders, right, -0.2), bearing, 0.26 - stride * 0.12);
                    handR = move(move(shoulders, right, 0.2), bearing, 0.26 + stride * 0.12);
                    handLH = ground + 1.78 + stride * 0.16;
                    handRH = ground + 1.78 - stride * 0.16;
                } else if (w.action === 'think') {
                    // Hand to the chin, the other arm across the waist, head tilting.
                    handR = move(shoulders, bearing, 0.14);
                    handRH = ground + 1.5 + Math.sin(t * 1.4 * pace) * 0.03;
                    handL = move(move(shoulders, right, -0.12), bearing, 0.12);
                    handLH = ground + 1.05;
                    headOff = Math.sin(t * 0.8) * 0.04;
                } else if (w.action === 'inspect') {
                    // Shading his eyes, looking along the wall.
                    handR = move(move(shoulders, right, 0.1), bearing, 0.2);
                    handRH = ground + 1.6 + Math.sin(t * 0.9) * 0.03;
                    headOff = Math.sin(t * 0.6) * 0.06;
                } else if (w.action === 'lunch') {
                    const sip = Math.max(0, Math.sin(t * 1.4));
                    const bite = Math.max(0, Math.sin(t * 1.4 + Math.PI));
                    handR = move(move(shoulders, right, 0.16 - sip * 0.1), bearing, 0.18);
                    handRH = ground + 1.05 + sip * 0.45;
                    handL = move(move(shoulders, right, -0.16 + bite * 0.1), bearing, 0.18);
                    handLH = ground + 1.05 + bite * 0.45;
                    w.prop.cup.setLatLng(at(handR, handRH + 0.05));
                    w.prop.bread.setLatLng(at(handL, handLH + 0.04));
                } else if (w.action === 'signal') {
                    // Hand signals to the crew below, one after another: both arms crossed over the head
                    // (stop), pointing down to a spot, then a hand circling over the head (hoist).
                    const step = Math.floor((t * 0.2 * pace) % 3);
                    const k = t * 2.6 * pace;
                    if (step === 0) {
                        const cross = 0.5 + 0.5 * Math.sin(k);
                        handL = move(move(shoulders, right, -0.28 + cross * 0.36), bearing, 0.06);
                        handR = move(move(shoulders, right, 0.28 - cross * 0.36), bearing, 0.06);
                        handLH = ground + 1.95;
                        handRH = ground + 1.95;
                    } else if (step === 1) {
                        handR = move(move(shoulders, right, 0.18), bearing, 0.55 + Math.sin(k) * 0.05);
                        handRH = ground + 1.05;
                        handL = move(move(shoulders, right, -0.22), bearing, 0.04);
                        handLH = ground + 0.95;
                        headFwd = 0.08;
                        headDrop = 0.06;
                    } else {
                        handR = move(move(shoulders, right, 0.16 + Math.cos(k * 1.6) * 0.14), bearing, 0.08 + Math.sin(k * 1.6) * 0.14);
                        handRH = ground + 1.98;
                        handL = move(move(shoulders, right, -0.24), bearing, 0.04);
                        handLH = ground + 0.95;
                    }
                } else if (w.action === 'radio') {
                    // Radio to the ear in the left hand, the right hand gesturing while he talks.
                    handL = move(move(shoulders, right, -0.12), bearing, 0.06);
                    handLH = ground + 1.56;
                    const talk = Math.sin(t * 2.2 * pace);
                    handR = move(move(shoulders, right, 0.26), bearing, 0.22 + talk * 0.08);
                    handRH = ground + 1.15 + Math.max(0, talk) * 0.18;
                    headOff = Math.sin(t * 0.35) * 0.05;
                    w.prop.body.setLatLngs([at(handL, handLH - 0.04), at(handL, handLH + 0.1)]);
                    w.prop.aerial.setLatLngs([at(handL, handLH + 0.1), at(handL, handLH + 0.22)]);
                } else if (w.action === 'stomp') {
                    // Hands on his hips while he stamps, arms out as he steps on.
                    handL = move(move(hips, right, -0.24), bearing, -0.02);
                    handR = move(move(hips, right, 0.24), bearing, -0.02);
                    handLH = hipH + 0.08;
                    handRH = hipH + 0.08;
                } else if (w.action === 'measure') {
                    // Tape case in the right hand near the slab; the tape runs back to the pinned end.
                    handR = move(move(shoulders, right, 0.1), bearing, -0.05);
                    handRH = ground + 0.5;
                    handL = move(move(shoulders, right, -0.16), bearing, 0.1);
                    handLH = ground + 0.75;
                    w.prop.case.setLatLng(at(handR, handRH));
                    w.prop.tape.setLatLngs([at(handR, handRH), at(w.pos, ground + 0.02)]);
                } else if (w.action === 'edge') {
                    // One hand on his knee, the other pointing down the side now and then.
                    const point = Math.max(0, Math.sin(t * 0.45 * pace - 0.6));
                    handL = move(move(hips, right, -0.14), bearing, 0.22);
                    handLH = hipH - 0.3;
                    handR = move(move(shoulders, right, 0.2), bearing, 0.3 + point * 0.25);
                    handRH = ground + 1.0 + point * 0.1 - crouch;
                }
                // Elbow set slightly behind the shoulder-hand line, so the arm has a bend in it.
                const elL = move(midPt(shL, handL, 0.5), back, 0.05);
                const elR = move(midPt(shR, handR, 0.5), back, 0.05);
                w.armL.setLatLngs([at(shL, shH), at(elL, (shH + handLH) / 2), at(handL, handLH)]);
                w.armR.setLatLngs([at(shR, shH), at(elR, (shH + handRH) / 2), at(handR, handRH)]);
                w.handL.setLatLng(at(handL, handLH));
                w.handR.setLatLng(at(handR, handRH));
                const headPos = move(move(shoulders, right, headOff), bearing, headFwd);
                const headH = shH + 0.15 - headDrop;
                w.head.setLatLng(at(headPos, headH));
                w.hat.setLatLng(at(headPos, headH + 0.08));
                // The helmet's peak sticks out the way he faces.
                w.brim.setLatLngs([at(move(headPos, back, 0.05), headH + 0.05), at(move(headPos, bearing, 0.17), headH + 0.04)]);
            }
        };
        updateWorkers(0);
        if (Array.isArray(layer._cranes)) layer._cranes.push(updateWorkers);
    }
    if (!withCrane) return shapes;

    // Concrete foundation pad + base anchor struts.
    const padRing = [
        move(move(base, across, -1.7), front.normalDeg, -1.7),
        move(move(base, across, 1.7), front.normalDeg, -1.7),
        move(move(base, across, 1.7), front.normalDeg, 1.7),
        move(move(base, across, -1.7), front.normalDeg, 1.7),
    ];
    for (const f of visibleWalls(padRing, viewDeg)) {
        L.polygon([at(f.a, 0), at(f.b, 0), at(f.b, 0.55), at(f.a, 0.55)], {
            color: '#55524c', weight: 0.6, fillColor: mixHex('#8b867d', SITE.concrete, wallLight(f.normalDeg, sun)), fillOpacity: 1, interactive: false,
        }).addTo(layer);
    }
    L.polygon(padRing.map((q) => at(q, 0.55)), {
        color: '#55524c', weight: 0.6, fillColor: SITE.concrete, fillOpacity: 1, interactive: false,
    }).addTo(layer);

    // 4-cornered mast with horizontal cross-ties, X-bracing, and base stabilizer struts.
    const mW = 0.8;
    const mFL = move(move(base, across, -mW), front.normalDeg, mW);
    const mFR = move(move(base, across, mW), front.normalDeg, mW);
    const mBL = move(move(base, across, -mW), front.normalDeg, -mW);
    const mBR = move(move(base, across, mW), front.normalDeg, -mW);
    for (const corner of [mFL, mFR, mBL, mBR]) {
        yellow([at(corner, 0.55), at(corner, mastH)], 1.5);
    }
    yellow([at(move(move(base, across, -1.45), front.normalDeg, 1.45), 0.55), at(mFL, 2.2)], 1.0);
    yellow([at(move(move(base, across, 1.45), front.normalDeg, 1.45), 0.55), at(mFR, 2.2)], 1.0);
    for (let y = 0.6; y < mastH - 0.1; y += 1.6) {
        const yNext = Math.min(mastH, y + 1.6);
        yellow([at(mFL, y), at(mFR, y), at(mBR, y), at(mBL, y), at(mFL, y)], 0.85);
        yellow([at(mFL, y), at(mFR, yNext)], 0.75);
        yellow([at(mFR, y), at(mFL, yNext)], 0.75);
        yellow([at(mBL, y), at(mBR, yNext)], 0.65);
    }

    // Dark steel slewing ring / turntable collar at mast top.
    const ringPts = [
        move(move(base, across, -1.05), front.normalDeg, -1.05),
        move(move(base, across, 1.05), front.normalDeg, -1.05),
        move(move(base, across, 1.05), front.normalDeg, 1.05),
        move(move(base, across, -1.05), front.normalDeg, 1.05),
    ];
    L.polygon(ringPts.map((q) => at(q, mastH + 0.15)), {
        color: '#1b1d22', weight: 0.8, fillColor: '#2c3038', fillOpacity: 1, interactive: false,
    }).addTo(layer);

    // Jib over the building and the counter-jib behind, with the counterweight and the ties to the head.
    const extent = Math.max(...b.polygon.map((q) => Math.hypot((q.lat - base.lat) * 111320, (q.lng - base.lng) * 111320 * (kLng || 1))));
    const jibL = Math.min(45, Math.max(14, extent * 0.85));
    const backL = Math.max(6.5, jibL * 0.32);

    // Moving upper assembly (cat-head, jib, counter-jib, cab, counterweight, trolley, dual cables, hook block, hanging pallet) updated in place via setLatLngs.
    const mkLine = (color, weight, opacity = 1) => L.polyline([], { color, weight, opacity, interactive: false, lineCap: 'round', lineJoin: 'round' }).addTo(layer);
    const mkYellow = (weight = 1.6) => [mkLine(SITE.craneEdge, weight + 1.2, 0.8), mkLine(SITE.crane, weight)];
    const catHeadL = mkYellow(1.35);
    const catHeadR = mkYellow(1.35);
    const jibWebBack = mkYellow(0.85);
    const jibWebFront = mkYellow(0.95);
    const counterWeb = mkYellow(0.9);
    const boomFrontPair = mkYellow(1.9);
    const boomBackPair = mkYellow(1.65);
    const topBoomPair = mkYellow(1.6);
    const tieFront1 = mkYellow(0.95);
    const tieFront2 = mkYellow(0.95);
    const tieBack1 = mkYellow(0.95);
    const tieBack2 = mkYellow(0.95);
    const beaconGlow = L.circleMarker([0, 0], {
        radius: 3.2, color: '#fca5a5', weight: 1, fillColor: '#ef4444', fillOpacity: 0.95, interactive: false,
    }).addTo(layer);
    const cabBody = L.polygon([], {
        color: '#3f3d38', weight: 0.7, fillColor: '#e9e4d6', fillOpacity: 1, interactive: false,
    }).addTo(layer);
    const cabGlass = L.polygon([], {
        color: '#162836', weight: 0.5, fillColor: '#254a63', fillOpacity: 0.95, interactive: false,
    }).addTo(layer);
    const winchPoly = L.polygon([], {
        color: '#1b1d22', weight: 0.6, fillColor: '#2f343d', fillOpacity: 1, interactive: false,
    }).addTo(layer);
    const weightFront = L.polygon([], {
        color: '#55524c', weight: 0.6, fillColor: mixHex('#7b766d', SITE.concrete, 0.55), fillOpacity: 1, interactive: false,
    }).addTo(layer);
    const weightTop = L.polygon([], {
        color: '#55524c', weight: 0.6, fillColor: SITE.concrete, fillOpacity: 1, interactive: false,
    }).addTo(layer);
    const trolleyBody = L.polygon([], {
        color: '#1b1d22', weight: 0.7, fillColor: '#2c3038', fillOpacity: 1, interactive: false,
    }).addTo(layer);
    const trolleyFrame = L.polygon([], {
        color: SITE.craneEdge, weight: 0.7, fillColor: SITE.crane, fillOpacity: 1, interactive: false,
    }).addTo(layer);
    const cableLine1 = mkLine('#222226', 0.9, 1);
    const cableLine2 = mkLine('#222226', 0.9, 1);
    const palletSides = [0, 1].map(() => L.polygon([], {
        color: '#4a3820', weight: 0.5, fillColor: '#a67f49', fillOpacity: 1, interactive: false,
    }).addTo(layer));
    const loadSides = [0, 1].map(() => L.polygon([], {
        color: '#55524c', weight: 0.55, fillColor: shade, fillOpacity: 1, interactive: false,
    }).addTo(layer));
    const loadTop = L.polygon([], {
        color: '#55524c', weight: 0.55, fillColor: lit, fillOpacity: 1, interactive: false,
    }).addTo(layer);
    const loadSeams = mkLine('#55524c', 0.55, 0.55);
    const slingLines = [mkLine('#222226', 0.65, 0.9), mkLine('#222226', 0.65, 0.9)];
    const hookBlockPoly = L.polygon([], {
        color: '#1b1d22', weight: 0.7, fillColor: SITE.crane, fillOpacity: 1, interactive: false,
    }).addTo(layer);

    const phase = rand() * Math.PI * 2;
    const hookMin = Math.max(1.8, H * 0.3);
    const hookMax = Math.max(2.6, Math.min(mastH - 2.8, H * 0.92));

    const updateCrane = (timeSec) => {
        const t = timeSec + phase;
        const dir = inward + Math.sin(t * 0.25) * 28;
        const perp = (dir + 90) % 360;
        const jibY = mastH + 0.35;
        const headY = mastH + 5.2;
        const jibW = 0.6;
        const jibH0 = 1.55;
        const jibHTip = 0.92;
        const jibHBack = 0.78;
        const tip = move(base, dir, jibL);
        const tail = move(base, dir, -backL);
        const headPt = at(base, headY);

        for (const l of catHeadL) l.setLatLngs([at(move(base, perp, -jibW), jibY), headPt, at(move(base, dir, 0.8), jibY)]);
        for (const l of catHeadR) l.setLatLngs([at(move(base, perp, jibW), jibY), headPt, at(move(base, dir, -0.8), jibY)]);
        beaconGlow.setLatLng(headPt);

        // Dense 3D triangular truss along the main jib (front web, back web, bottom cross-ties, and tip cap).
        const webBackSegs = [];
        const webFrontSegs = [];
        const jibBay = 1.15;
        for (let x = 0; x < jibL - 0.05; x += jibBay) {
            const x2 = Math.min(jibL, x + jibBay);
            const xm = (x + x2) * 0.5;
            const h1 = jibH0 - ((jibH0 - jibHTip) * x) / jibL;
            const hm = jibH0 - ((jibH0 - jibHTip) * xm) / jibL;
            const p1 = move(base, dir, x);
            const p2 = move(base, dir, x2);
            const pm = move(base, dir, xm);
            const b1L = at(move(p1, perp, -jibW), jibY);
            const b1R = at(move(p1, perp, jibW), jibY);
            const b2L = at(move(p2, perp, -jibW), jibY);
            const b2R = at(move(p2, perp, jibW), jibY);
            const t1 = at(p1, jibY + h1);
            const tm = at(pm, jibY + hm);
            // Back face diagonals + bottom cross-tie + diagonal floor brace.
            webBackSegs.push([b1L, tm], [tm, b2L], [b1L, b1R], [b1L, b2R]);
            // Front face diagonals + vertical post + top-to-bottom rib.
            webFrontSegs.push([b1R, t1], [b1R, tm], [tm, b2R]);
        }
        // Sturdy jib tip triangular frame.
        const tipL = at(move(tip, perp, -jibW), jibY);
        const tipR = at(move(tip, perp, jibW), jibY);
        const tipT = at(tip, jibY + jibHTip);
        webFrontSegs.push([tipL, tipR], [tipL, tipT], [tipR, tipT]);
        for (const l of jibWebBack) l.setLatLngs(webBackSegs);
        for (const l of jibWebFront) l.setLatLngs(webFrontSegs);

        // Dense counter-jib truss.
        const cSegs = [];
        const cBay = 1.15;
        for (let x = 0; x < backL - 0.05; x += cBay) {
            const x2 = Math.min(backL, x + cBay);
            const xm = (x + x2) * 0.5;
            const h1 = jibH0 - ((jibH0 - jibHBack) * x) / backL;
            const hm = jibH0 - ((jibH0 - jibHBack) * xm) / backL;
            const p1 = move(base, dir, -x);
            const p2 = move(base, dir, -x2);
            const pm = move(base, dir, -xm);
            const b1L = at(move(p1, perp, -jibW), jibY);
            const b1R = at(move(p1, perp, jibW), jibY);
            const b2L = at(move(p2, perp, -jibW), jibY);
            const b2R = at(move(p2, perp, jibW), jibY);
            const t1 = at(p1, jibY + h1);
            const tm = at(pm, jibY + hm);
            cSegs.push([b1L, b1R], [b1L, tm], [tm, b2L], [b1R, t1], [b1R, tm], [tm, b2R]);
        }
        cSegs.push([at(move(tail, perp, -jibW), jibY), at(move(tail, perp, jibW), jibY)]);
        for (const l of counterWeb) l.setLatLngs(cSegs);

        for (const l of boomFrontPair) l.setLatLngs([at(move(tail, perp, jibW), jibY), at(move(tip, perp, jibW), jibY)]);
        for (const l of boomBackPair) l.setLatLngs([at(move(tail, perp, -jibW), jibY), at(move(tip, perp, -jibW), jibY)]);
        for (const l of topBoomPair) l.setLatLngs([at(tail, jibY + jibHBack), at(base, jibY + jibH0), at(tip, jibY + jibHTip)]);

        const f1 = jibL * 0.42;
        const f2 = jibL * 0.78;
        const b1 = backL * 0.55;
        for (const l of tieFront1) l.setLatLngs([headPt, at(move(base, dir, f1), jibY + jibH0 - ((jibH0 - jibHTip) * f1) / jibL)]);
        for (const l of tieFront2) l.setLatLngs([headPt, at(move(base, dir, f2), jibY + jibH0 - ((jibH0 - jibHTip) * f2) / jibL)]);
        for (const l of tieBack1) l.setLatLngs([headPt, at(move(base, dir, -b1), jibY + jibH0 - ((jibH0 - jibHBack) * b1) / backL)]);
        for (const l of tieBack2) l.setLatLngs([headPt, at(tail, jibY + jibHBack)]);

        // Operator cab beside the mast.
        const cabCenter = move(move(base, dir, 0.7), perp, 1.25);
        const cA = move(move(cabCenter, dir, -0.7), perp, -0.55);
        const cB = move(move(cabCenter, dir, 0.7), perp, -0.55);
        const cC = move(move(cabCenter, dir, 0.7), perp, 0.55);
        const cD = move(move(cabCenter, dir, -0.7), perp, 0.55);
        cabBody.setLatLngs([at(cA, mastH - 1.2), at(cB, mastH - 1.2), at(cC, mastH + 0.3), at(cD, mastH + 0.3)]);
        cabGlass.setLatLngs([at(cA, mastH - 0.55), at(cB, mastH - 0.55), at(cC, mastH + 0.12), at(cD, mastH + 0.12)]);

        // Winch housing on counter-jib.
        const winchC = move(base, dir, -2.0);
        winchPoly.setLatLngs([
            at(move(move(winchC, dir, -0.8), perp, -0.5), jibY + 0.05),
            at(move(move(winchC, dir, 0.8), perp, -0.5), jibY + 0.05),
            at(move(move(winchC, dir, 0.8), perp, 0.5), jibY + 0.95),
            at(move(move(winchC, dir, -0.8), perp, 0.5), jibY + 0.95),
        ]);

        // 2.5D concrete counterweight block.
        const wPos = move(base, dir, -backL + 1.3);
        const wFL = move(move(wPos, dir, 0.95), perp, -0.7);
        const wFR = move(move(wPos, dir, 0.95), perp, 0.7);
        const wBL = move(move(wPos, dir, -0.95), perp, -0.7);
        const wBR = move(move(wPos, dir, -0.95), perp, 0.7);
        weightFront.setLatLngs([at(wFL, jibY - 1.35), at(wFR, jibY - 1.35), at(wFR, jibY + 0.15), at(wFL, jibY + 0.15)]);
        weightTop.setLatLngs([at(wFL, jibY + 0.15), at(wFR, jibY + 0.15), at(wBR, jibY + 0.15), at(wBL, jibY + 0.15)]);

        const reach = jibL * (0.42 + 0.44 * (0.5 + 0.5 * Math.sin(t * 0.35 + 1.1)));
        const hook = move(base, dir, reach);
        const hy = hookMin + (hookMax - hookMin) * (0.5 + 0.5 * Math.sin(t * 0.5 + 2.3));

        // Compact steel trolley carriage riding under the jib chords + dual hoist cables + hook block + slings.
        const tB0 = move(hook, dir, -0.45);
        const tB1 = move(hook, dir, 0.45);
        trolleyBody.setLatLngs([
            at(move(tB0, perp, -0.48), jibY - 0.32),
            at(move(tB1, perp, -0.48), jibY - 0.32),
            at(move(tB1, perp, 0.48), jibY - 0.02),
            at(move(tB0, perp, 0.48), jibY - 0.02),
        ]);
        trolleyFrame.setLatLngs([
            at(move(tB0, perp, jibW), jibY - 0.24),
            at(move(tB1, perp, jibW), jibY - 0.24),
            at(move(tB1, perp, jibW), jibY + 0.06),
            at(move(tB0, perp, jibW), jibY + 0.06),
        ]);
        const c1 = move(hook, perp, -0.1);
        const c2 = move(hook, perp, 0.1);
        cableLine1.setLatLngs([at(c1, jibY - 0.28), at(c1, hy + 1.45)]);
        cableLine2.setLatLngs([at(c2, jibY - 0.28), at(c2, hy + 1.45)]);
        hookBlockPoly.setLatLngs([
            at(move(hook, perp, -0.22), hy + 1.12),
            at(move(hook, perp, 0.22), hy + 1.12),
            at(move(hook, perp, 0.22), hy + 1.48),
            at(move(hook, perp, -0.22), hy + 1.48),
        ]);

        const pRing = [
            move(move(hook, dir, -0.6), perp, -0.5),
            move(move(hook, dir, 0.6), perp, -0.5),
            move(move(hook, dir, 0.6), perp, 0.5),
            move(move(hook, dir, -0.6), perp, 0.5),
        ];
        const pWalls = visibleWalls(pRing, viewDeg);
        const seamSegs = [];
        for (let i = 0; i < 2; i += 1) {
            const f = pWalls[i];
            if (f) {
                const kLight = wallLight(f.normalDeg, sun);
                palletSides[i].setLatLngs([at(f.a, hy), at(f.b, hy), at(f.b, hy + 0.14), at(f.a, hy + 0.14)]);
                palletSides[i].setStyle({ fillColor: mixHex('#856336', '#c2995b', kLight) });
                loadSides[i].setLatLngs([at(f.a, hy + 0.14), at(f.b, hy + 0.14), at(f.b, hy + 0.88), at(f.a, hy + 0.88)]);
                loadSides[i].setStyle({ fillColor: mixHex(shade, lit, kLight) });
                const mid = { lat: (f.a.lat + f.b.lat) * 0.5, lng: (f.a.lng + f.b.lng) * 0.5 };
                seamSegs.push([at(f.a, hy + 0.51), at(f.b, hy + 0.51)], [at(mid, hy + 0.14), at(mid, hy + 0.88)]);
            } else {
                palletSides[i].setLatLngs([]);
                loadSides[i].setLatLngs([]);
            }
        }
        seamSegs.push(
            [at(move(hook, dir, -0.6), hy + 0.88), at(move(hook, dir, 0.6), hy + 0.88)],
            [at(move(hook, perp, -0.5), hy + 0.88), at(move(hook, perp, 0.5), hy + 0.88)],
        );
        loadSeams.setLatLngs(seamSegs);
        loadTop.setLatLngs(pRing.map((q) => at(q, hy + 0.88)));
        const hookTipPt = at(hook, hy + 1.12);
        slingLines[0].setLatLngs([at(pRing[0], hy + 0.88), hookTipPt, at(pRing[2], hy + 0.88)]);
        slingLines[1].setLatLngs([at(pRing[1], hy + 0.88), hookTipPt, at(pRing[3], hy + 0.88)]);
    };
    updateCrane(0);
    if (Array.isArray(layer._cranes)) layer._cranes.push(updateCrane);
    return shapes;
}

/**
 * Live sun shadows for every existing / under-construction building (planned
 * ones are not built yet, so they cast none). Every shadow ring of every
 * building goes into ONE path filled with the non-zero rule: where shadows of
 * a building, or of two neighbours, overlap, the shade stays even instead of
 * doubling up. Draw this layer UNDER the buildings so each roof sits on top.
 *
 * @returns {{ altitudeDeg: number, azimuthDeg: number }} the sun used
 */
export function drawShadows(layer, buildings, { date = new Date(), lat, lng } = {}) {
    ensureStyles();
    layer.clearLayers();
    const sun = sunPosition(date, lat, lng);
    const base = shadowOpacity(sun);
    if (base === 0) return sun;

    const cast = (buildings || []).filter((b) => b.status !== 'planned' && Array.isArray(b.polygon) && b.polygon.length >= 3);
    if (!cast.length) return sun;
    // Darkest at the wall, fading to the tip (see penumbraLayers). Each copy
    // is one non-zero path, so within a copy overlaps never double up.
    const pane = layer._map?.getPane('campusShadow') ? 'campusShadow' : undefined;
    const fill = shadowColor(sun);
    // Low detail: one copy at full length instead of the fading stack.
    for (const { fraction, opacity } of lowDetail() ? [{ fraction: 1, opacity: base }] : penumbraLayers(base * 1.25)) {
        const rings = [];
        for (const b of cast) {
            for (const ring of shadowRings(b.polygon, buildingHeightM(b) * fraction, sun)) {
                rings.push(ring.map((p) => [p.lat, p.lng]));
            }
        }
        if (rings.length) {
            L.polygon(rings, {
                pane, stroke: false, fillColor: fill, fillOpacity: opacity, fillRule: 'nonzero',
                interactive: false, className: 'campus-shadow',
            }).addTo(layer);
        }
    }
    return sun;
}

// ── Floor guide: "which floor am I placing this on" ─────────────────
// While department staff add a node inside a building, the building is drawn
// as a cut-away: solid up to the chosen floor, that floor as a highlighted
// plate, the floors above as ghost outlines. Each floor's height is the
// building's height divided by its floors (the entered height, otherwise the
// floors x 3.2 m estimate), on the same 2.5D lift as the extruded buildings.

/** North offset (degrees of latitude) of a floor plate drawn at `level`. */
export function floorLiftDeg(building, level) {
    const floors = Math.max(1, Number(building?.floors) || 1);
    const perFloorM = buildingHeightM(building) / floors;
    return (Math.max(0, level) * perFloorM * EXTRUDE_FACTOR) / 111320;
}

const GUIDE = '#16a34a';

/**
 * Draw the floor guide into `layer` (cleared first). Returns the chosen
 * plate's latitude lift, so the caller can show the pin on the plate and turn
 * taps on the plate back into the real (ground) position.
 * `named`: label the plate with the building's name too (the student map,
 * where the cut-away replaces the building's own label).
 */
export function drawFloorGuide(layer, building, level, { named = false } = {}) {
    ensureStyles();
    layer.clearLayers();
    if (!building || !Array.isArray(building.polygon) || building.polygon.length < 3) return 0;
    const floors = Math.max(1, Number(building.floors) || 1);
    const chosen = Math.min(Math.max(0, level), floors - 1);
    const ring = building.polygon;
    const at = (k) => ring.map((p) => [p.lat + floorLiftDeg(building, k), p.lng]);
    const liftOf = (k) => floorLiftDeg(building, k);
    const pane = layer._map?.getPane('floorGuide') ? 'floorGuide' : undefined;

    // Ghost of the whole building: roof outline and every floor above.
    for (let k = floors; k > chosen; k -= 1) {
        L.polygon(at(k), {
            pane, color: '#2a2a33', weight: 1, opacity: 0.35, dashArray: '3, 5',
            fill: false, interactive: false,
        }).addTo(layer);
    }
    // Walls from the ground up to the chosen floor (solid: you are "inside" it).
    if (chosen > 0) {
        for (const w of visibleWalls(ring)) {
            L.polygon([[w.a.lat, w.a.lng], [w.b.lat, w.b.lng], [w.b.lat + liftOf(chosen), w.b.lng], [w.a.lat + liftOf(chosen), w.a.lng]], {
                stroke: true, pane, color: '#55555f', weight: 0.8, opacity: 0.6, fillColor: '#c9c6c0', fillOpacity: 0.75, interactive: false,
            }).addTo(layer);
        }
        for (let k = 1; k < chosen; k += 1) {
            L.polygon(at(k), { pane, color: '#55555f', weight: 1, opacity: 0.45, fill: false, interactive: false }).addTo(layer);
        }
    }
    // Doors: on the ground floor they are gaps in the plate's edge; seen from
    // an upper floor they are openings at the foot of the walls facing you.
    const doors = doorFrames(ring, building.doors);
    if (chosen > 0) {
        const doorLift = Math.min(roofLiftM(DOOR_HEIGHT_M), liftOf(chosen) * 111320 * 0.85) / 111320;
        for (const d of doors) {
            if (Math.cos((d.normalDeg - 180) * Math.PI / 180) <= 0.05) continue;
            L.polygon([[d.a.lat, d.a.lng], [d.b.lat, d.b.lng], [d.b.lat + doorLift, d.b.lng], [d.a.lat + doorLift, d.a.lng]], {
                pane, color: '#f4f1ea', weight: 1.2, opacity: 0.9, fillColor: '#2a2420', fillOpacity: 0.92, interactive: false,
            }).addTo(layer);
        }
    }
    // The chosen floor: a highlighted plate the pin stands on.
    L.polygon(at(chosen), {
        pane, color: GUIDE, weight: 2.5, opacity: 1, fillColor: GUIDE, fillOpacity: 0.16, lineJoin: 'round',
        interactive: false, className: 'floor-guide-plate',
    }).addTo(layer);
    if (chosen === 0) {
        for (const d of doors) {
            const line = [[d.a.lat, d.a.lng], [d.b.lat, d.b.lng]];
            L.polyline(line, { pane, color: '#16161b', weight: 8, opacity: 0.85, lineCap: 'butt', interactive: false }).addTo(layer);
            L.polyline(line, { pane, color: '#ffffff', weight: 4, opacity: 1, lineCap: 'butt', interactive: false }).addTo(layer);
        }
    }
    const c = interiorPoint(ring);
    if (c) {
        const title = named ? (building.short_name || building.name) : floorAria(chosen);
        const meta = named ? `${floorAria(chosen)} of ${floors}` : `of ${floors}`;
        L.marker([c.lat + liftOf(chosen), c.lng], {
            icon: L.divIcon({
                className: '',
                html: `<div class="bldg-label floor-guide-tag"><span class="bl-name">${esc(title)}</span><span class="bl-meta">${esc(meta)}</span></div>`,
                iconSize: [0, 0],
            }),
            interactive: false, keyboard: false,
        }).addTo(layer);
    }
    return liftOf(chosen);
}

/**
 * A door as a standing doorway in 2.5D: an opening from the ground up to
 * door height between its two jambs, with a light frame and threshold.
 * `behind`: on a far wall (seen through the building), drawn lighter with a
 * dashed frame so it still reads as being at the back.
 */
function doorway(layer, d, doorLift, { behind = false, viewDeg = 0, kLng = 1, style = 'glass', color = null } = {}) {
    // A door behind a transparent building is translucent neutral glass, never the
    // route green: green is reserved for the route and destination markers.
    const glazed = style === 'glass' || style === 'sliding' || style === 'arched';
    const leaf = behind ? '#b9d9e2' : (glazed ? '#b9d9e2' : (color || (style === 'wood' ? '#6b4a2f' : '#6f757c')));
    const vN = Math.cos(viewDeg * Math.PI / 180);
    const vE = Math.sin(viewDeg * Math.PI / 180);
    const up = (p) => [p.lat + doorLift * vN, p.lng + (doorLift * vE) / (kLng || 1)];
    const a = [d.a.lat, d.a.lng];
    const b = [d.b.lat, d.b.lng];
    L.polygon([a, b, up(d.b), up(d.a)], {
        stroke: false, fillColor: leaf, fillOpacity: behind ? 0.1 : (glazed ? 0.16 : 0.92), interactive: false,
    }).addTo(layer);
    if (!behind) {
        // The leaves: a stile down the middle, and a pair of panels on a timber door.
        const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        const midUp = [(up(d.a)[0] + up(d.b)[0]) / 2, (up(d.a)[1] + up(d.b)[1]) / 2];
        L.polyline([mid, midUp], { color: 'rgba(255, 255, 255, 0.9)', weight: 1.6, opacity: 0.95, interactive: false, lineCap: 'round' }).addTo(layer);
        if (style === 'wood') {
            for (const t of [0.3, 0.7]) {
                const p = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
                const q = [up(d.a)[0] + (up(d.b)[0] - up(d.a)[0]) * t, up(d.a)[1] + (up(d.b)[1] - up(d.a)[1]) * t];
                L.polyline([p, q], { color: 'rgba(0, 0, 0, 0.35)', weight: 1.2, opacity: 0.8, interactive: false }).addTo(layer);
            }
        }
    }
    L.polyline([a, up(d.a), up(d.b), b], {
        color: '#ffffff', weight: behind ? 1.6 : 2, opacity: behind ? 0.95 : 1, lineJoin: 'round', lineCap: 'round',
        ...(behind ? { dashArray: '3, 3' } : {}), interactive: false,
    }).addTo(layer);
    // Threshold on the ground: where the route steps through.
    L.polyline([a, b], { color: behind ? '#c9e1e8' : '#ffffff', weight: 2, opacity: behind ? 0.7 : 1, lineCap: 'round', interactive: false }).addTo(layer);
}

/**
 * A building on the student's route, in the 3D building style but only as
 * tall as the route needs: sun-shaded walls from the ground up to the
 * CEILING of the highest floor the route uses (one storey for a ground-floor
 * route), one line per storey, and a roof on top, a little see-through so the
 * floor inside and the route on it stay visible. Inside, the floor being
 * viewed is green and the route's other floors are see-through grey; floors
 * the route does not use are left out. Draws into `layer` (cleared first).
 *   floors: the floor numbers the route uses in this building
 *   active: the floor being viewed (always drawn)
 *   destinationFloor: labelled "destination" when it is not the active one
 */
export function drawRouteFloors(layer, building, { floors = [], active = 0, destinationFloor = null, sun = null } = {}) {
    ensureStyles();
    layer.clearLayers();
    const ring = building?.polygon;
    if (!Array.isArray(ring) || ring.length < 3) return;
    const total = Math.max(1, Number(building.floors) || 1);
    const clampF = (f) => Math.min(Math.max(0, Number(f) || 0), total - 1);
    const shown = clampF(active);
    const used = [...new Set([...floors.map(clampF), shown])].sort((a, b) => a - b);
    const top = used[used.length - 1];
    // Floor k stands at lift(k); the cut is the ceiling of the top floor.
    const lift = (k) => floorLiftDeg(building, k);
    const ceiling = lift(top + 1);
    const at = (k) => ring.map((p) => [p.lat + lift(k), p.lng]);
    const doors = doorFrames(ring, building.doors);

    // Floors inside, lowest first (under the walls and the roof).
    for (const f of used) {
        const isShown = f === shown;
        L.polygon(at(f), isShown
            ? { color: GUIDE, weight: 2, opacity: 0.9, fillColor: GUIDE, fillOpacity: 0.22, lineJoin: 'round', interactive: false }
            : { color: '#5f5f68', weight: 1.2, opacity: 0.7, fillColor: '#8a8f98', fillOpacity: 0.3, lineJoin: 'round', interactive: false },
        ).addTo(layer);
    }

    // Walls up to the ceiling, back walls first, as the 3D buildings.
    const walls = visibleWalls(ring).sort((w1, w2) => Math.min(w2.a.lat, w2.b.lat) - Math.min(w1.a.lat, w1.b.lat));
    for (const w of walls) {
        const fill = mixHex(WALL.light.shade, WALL.light.lit, wallLight(w.normalDeg, sun));
        L.polygon([[w.a.lat, w.a.lng], [w.b.lat, w.b.lng], [w.b.lat + ceiling, w.b.lng], [w.a.lat + ceiling, w.a.lng]], {
            stroke: true, color: mixHex(WALL.light.shade, '#000000', 0.25), weight: 0.7, opacity: 0.6,
            fill: true, fillColor: fill, fillOpacity: 0.95, lineJoin: 'round', interactive: false,
        }).addTo(layer);
        // Contact shading at the foot, then one line per storey.
        for (const [f0, f1, o] of [[0, 0.08, 0.16], [0.08, 0.2, 0.08]]) {
            L.polygon([[w.a.lat + ceiling * f0, w.a.lng], [w.b.lat + ceiling * f0, w.b.lng], [w.b.lat + ceiling * f1, w.b.lng], [w.a.lat + ceiling * f1, w.a.lng]], {
                stroke: false, fillColor: '#1a1a20', fillOpacity: o, interactive: false,
            }).addTo(layer);
        }
        for (let k = 1; k <= top; k += 1) {
            L.polyline([[w.a.lat + lift(k), w.a.lng], [w.b.lat + lift(k), w.b.lng]], {
                color: mixHex(fill, '#000000', 0.35), weight: 1, opacity: 0.45, interactive: false,
            }).addTo(layer);
        }
    }
    // Doors as standing doorways, door-high: the ones in the walls facing the
    // viewer sit in those walls; the ones on far walls are drawn after the
    // roof (below), lighter and dashed, so the way in is never hidden.
    const doorLift = Math.min(roofLiftM(DOOR_HEIGHT_M), ceiling * 111320 * 0.85) / 111320;
    const facesViewer = (d) => Math.cos(((d.normalDeg - 180) * Math.PI) / 180) > 0.05;
    for (const d of doors) if (facesViewer(d)) doorway(layer, d, doorLift);
    // Roof at the cut: the 3D buildings' roof colour, see-through enough for
    // the green floor and the route under it; a green edge marks the building
    // the route goes into.
    L.polygon(ring.map((p) => [p.lat + ceiling, p.lng]), {
        color: GUIDE, weight: 2, opacity: 0.95, fillColor: mixHex(ROOF_DIM.light, ROOF.light, roofLight(sun)),
        fillOpacity: 0.55, lineJoin: 'round', interactive: false,
    }).addTo(layer);
    for (const d of doors) if (!facesViewer(d)) doorway(layer, d, doorLift, { behind: true });

    // Labels: the building and the floor being viewed; the destination's floor.
    const c = interiorPoint(ring);
    if (!c) return;
    const tag = (f, title, meta) => L.marker([c.lat + lift(f), c.lng], {
        icon: L.divIcon({
            className: '',
            html: `<div class="bldg-label floor-guide-tag"><span class="bl-name">${esc(title)}</span><span class="bl-meta">${esc(meta)}</span></div>`,
            iconSize: [0, 0],
        }),
        interactive: false, keyboard: false,
    }).addTo(layer);
    tag(shown, building.short_name || building.name, `${floorAria(shown)} of ${total}`);
    if (destinationFloor !== null && clampF(destinationFloor) !== shown) tag(clampF(destinationFloor), floorAria(clampF(destinationFloor)), 'destination');
}

const STAIR_TREAD = '#ffb02e';
const STAIR_RISER = '#a35f00';

/**
 * A staircase in 2.5D: every tread and landing lifted from the lower node's
 * floor plate up to the upper node's, so the two floors read as one
 * staircase joining them (not a flat line with an arrow). Draws into `layer`
 * (not cleared). `liftOf(floor)` is the latitude lift of that floor's plate.
 *   muted: floors below the one being looked at (grey, see-through)
 *   ghost: climbs to a floor that is cut away (faint, ends at its outline)
 *   walls: a footbridge's staircase, as built: solid concrete walls along both sides of each flight and
 *          round its landings (the far ones behind the steps, the near ones in front)
 *   wallsOnly: just those walls, drawn again over a deck that would otherwise cover them
 */
export function drawStairs25D(layer, link, a, b, liftOf, { muted = false, ghost = false, walls = false, wallsOnly = false } = {}) {
    if (!a || !b) return;
    const { plan, bottom, top } = planFromLink(link, a, b);
    const l0 = liftOf(floorOf(bottom));
    const l1 = liftOf(floorOf(top));
    const liftAt = (u) => l0 + (plan.rise > 0 ? Math.min(1, Math.max(0, u / plan.rise)) : 0) * (l1 - l0);
    const toLL = ([e, n], u) => {
        const p = fromLocalMeters(bottom.latitude, bottom.longitude, e, n);
        return [p.latitude + liftAt(u), p.longitude];
    };
    const tread = muted ? '#9a9aa2' : STAIR_TREAD;
    const riser = muted ? '#6b6b74' : STAIR_RISER;
    const alpha = muted ? 0.45 : ghost ? 0.4 : 0.95;
    // Far (north) to near (south): nearer steps cover the ones behind them.
    const centreN = (t) => t.ring.reduce((sum, p) => sum + p[1], 0) / t.ring.length;
    const parts = stairTreads(plan).sort((x, y) => centreN(y) - centreN(x) || x.u - y.u);
    // The walls' sides (stairWallSides); the far ones face north, away from the viewer.
    const sides = walls || wallsOnly ? stairWallSides(plan).map((w) => ({ ...w, far: w.outward[1] > 0 })) : [];
    // A parapet's top, RAIL_M above the steps: lifted at the stairs' own scale, past the top floor's plate.
    const perMetre = plan.rise > 0 ? (l1 - l0) / plan.rise : 0;
    const railLL = ([e, n], u) => {
        const p = fromLocalMeters(bottom.latitude, bottom.longitude, e, n);
        return [p.latitude + l0 + (u + RAIL_M) * perMetre, p.longitude];
    };
    const wallStyle = { stroke: true, color: FOOTBRIDGE.edge, weight: 0.6, opacity: alpha, fillColor: FOOTBRIDGE.concrete, fillOpacity: alpha, interactive: false };
    const parapet = (w) => L.polygon([toLL(w.a, w.ua), toLL(w.b, w.ub), railLL(w.b, w.ub), railLL(w.a, w.ua)], wallStyle).addTo(layer);
    // Behind the steps: the far parapets, and the near sides' solid body from the ground up to the steps.
    sides.filter((w) => w.far && !w.open).forEach(parapet);
    sides.filter((w) => !w.far).forEach((w) => L.polygon([toLL(w.a, 0), toLL(w.b, 0), toLL(w.b, w.ub), toLL(w.a, w.ua)], { ...wallStyle, fillColor: mixHex(FOOTBRIDGE.concrete, '#000000', 0.12) }).addTo(layer));
    for (const t of wallsOnly ? [] : parts) {
        // The riser under a tread shows when it faces the viewer (south).
        if (t.riser && Math.cos(((t.facingDeg - 180) * Math.PI) / 180) > 0.05) {
            const [r0, r1] = t.riser;
            L.polygon([toLL(r0, t.u0), toLL(r1, t.u0), toLL(r1, t.u), toLL(r0, t.u)], {
                stroke: false, fillColor: riser, fillOpacity: alpha, interactive: false,
            }).addTo(layer);
        }
        L.polygon(t.ring.map((p) => toLL(p, t.u)), {
            color: riser, weight: 0.8, opacity: alpha, fillColor: tread,
            fillOpacity: t.kind === 'landing' ? alpha * 0.8 : alpha, interactive: false,
            ...(ghost ? { dashArray: '3, 3' } : {}),
        }).addTo(layer);
    }
    // In front of the steps: the near parapets.
    sides.filter((w) => !w.far && !w.open).forEach(parapet);
    if (wallsOnly) return;
    // Where the top of the plan is not exactly on the upper node: a short
    // dashed link on the upper floor so the two still read as connected.
    const end = fromLocalMeters(bottom.latitude, bottom.longitude, plan.end.e, plan.end.n);
    L.polyline([[end.latitude + l1, end.longitude], [top.latitude + l1, top.longitude]], {
        color: riser, weight: 2, opacity: alpha, dashArray: '2, 5', lineCap: 'round', interactive: false,
    }).addTo(layer);
}

/**
 * The route climbing a staircase in 2.5D, as [lat, lng] points from node
 * `from` to node `to` (either may be the lower end): along the walking line,
 * each point lifted to its height between the two floor plates, then over to
 * the far node. Same lifts as drawStairs25D, so the line runs on the steps.
 */
export function stairRouteLine(link, from, to, liftOf) {
    if (!from || !to) return [];
    const { plan, bottom, top } = planFromLink(link, from, to);
    const l0 = liftOf(floorOf(bottom));
    const l1 = liftOf(floorOf(top));
    const liftAt = (u) => l0 + (plan.rise > 0 ? Math.min(1, Math.max(0, u / plan.rise)) : 0) * (l1 - l0);
    const up = walkLine(plan).map((p) => {
        const q = fromLocalMeters(bottom.latitude, bottom.longitude, p.e, p.n);
        return [q.latitude + liftAt(p.u), q.longitude];
    });
    up.push([top.latitude + l1, top.longitude]);
    return bottom === from ? up : up.reverse();
}

/** Outline + fill for a bridge deck in a given base-map theme (under construction / planned like buildings). */
export function bridgeStyle(status, theme = 'dark') {
    if (status === 'under_construction' || status === 'planned') return buildingStyle(status, theme);
    const c = pick(CAMPUS_COLORS.bridge, theme);
    return { color: c, weight: 2.5, opacity: 0.95, lineJoin: 'round', fillColor: c, fillOpacity: theme === 'light' ? 0.28 : 0.32 };
}

/** How thick a raised deck is drawn, metres (its edge band in 2.5D). */
const DECK_SLAB_M = 0.6;
/** Railing height along a deck's long sides, metres (RouteModel3D's RAIL_M). */
const RAIL_M = 1.05;
/** A raised deck drawn like the campus footbridge (RouteModel3D's colours): concrete deck, cream concrete
 * pillars and parapets, a dark edge band with light diagonal stripes. */
const FOOTBRIDGE = { deck: '#bdb6a6', concrete: '#e6dabd', edge: '#8a8170', band: '#26262a', stripe: '#ece6d6' };

/**
 * Draw every bridge into `layer` (cleared first): the deck in teal (raised: as the real footbridge) and a label chip such as
 * "Footbridge · 1 floor up". `extrude` (the student map and Student view, like the 2.5D buildings):
 * a raised deck is lifted to its real height (bridgeDeckHeightM, the 3D views' height) on pillars,
 * with its edge band facing the viewer (north-up). Call it after drawBuildings so the deck crosses over them.
 * Raised decks look like the 3D views: railings that stop at each entrance, door-high entrance frames,
 * and with `links` and `nodes` the staircases from the ground up to the deck, seen through the
 * stairwell cut out of the deck above them.
 */
export function drawBridges(layer, bridges, { popup = null, skipId = null, theme = 'dark', extrude = false, links = [], nodes = [] } = {}) {
    ensureStyles();
    layer.clearLayers();
    const nodeById = new Map((nodes || []).map((n) => [n.id, n]));
    for (const b of bridges || []) {
        if (b.id === skipId || !Array.isArray(b.polygon) || b.polygon.length < 3) continue;
        // Closed (an event): drawn like a planned structure, grey and dashed.
        const style = bridgeStyle(b.closed ? 'planned' : b.status, theme);
        const heightM = extrude && b.status !== 'planned' ? bridgeDeckHeightM(b) : 0;
        const lift = heightM > 0.3 ? roofLiftM(heightM) / 111320 : 0;
        // A point raised by a share f of the deck's lift (north-up, as drawBuildings with viewDeg 0).
        const up = (p, f = 1) => [p.lat + lift * f, p.lng];
        // Stairwells: one opening per flight and landing over the deck, in flat metres east (x) / north (z)
        // of the deck's first corner, as the 3D views cut them.
        const holes = [];
        const ref = b.polygon[0];
        const k = Math.cos((ref.lat * Math.PI) / 180) * 111320;
        const toLocal = (p) => ({ x: (p.lng - ref.lng) * k, z: (p.lat - ref.lat) * 111320 });
        const toLL = (p) => up({ lat: +ref.lat + p.z / 111320, lng: +ref.lng + p.x / k });
        const ring = b.polygon.map(toLocal);
        const stairs = [];
        if (lift > 0) {
            const under = Math.max(0, (heightM - DECK_SLAB_M) / heightM);
            // The ground it crosses, faint; pillars at the deck's corners; the deck's edge facing the viewer.
            L.polygon(b.polygon.map((p) => [p.lat, p.lng]), { stroke: false, fillColor: style.color, fillOpacity: 0.08, interactive: false }).addTo(layer);
            for (const p of b.polygon) {
                L.polyline([[p.lat, p.lng], up(p, under)], { color: b.closed ? '#9ca3af' : FOOTBRIDGE.concrete, weight: 5, opacity: 0.95, lineCap: 'butt', interactive: false }).addTo(layer);
            }
            // Staircases from the ground up to this deck, under the see-through deck as in 3D.
            const onDeck = (n) => n && n.building_id == null && floorOf(n) === Number(b.deck_floor)
                && pointInPolygon(+n.latitude, +n.longitude, b.polygon);
            for (const l of links || []) {
                const a = nodeById.get(l.node_a_id);
                const z = nodeById.get(l.node_b_id);
                if (!a || !z || floorOf(a) === floorOf(z) || !(onDeck(a) || onDeck(z))) continue;
                // The steps here, under the deck; their walls after it (below), so the deck does not hide them.
                drawStairs25D(layer, l, a, z, (f) => (f > 0 ? lift : 0), { muted: Boolean(b.closed) });
                stairs.push([l, a, z]);
                const { plan, bottom } = planFromLink(l, a, z);
                const base = toLocal({ lat: +bottom.latitude, lng: +bottom.longitude });
                for (const f of footprint(plan)) {
                    const hole = convexHull(f.ring.map(([e, n]) => ({ x: base.x + e, z: base.z + n })));
                    if (clipToConvex(ring, hole).length >= 3) holes.push(hole);
                }
            }
            // Each entrance is on the ground, under the deck's edge: a door-high white frame with a faint
            // pane, drawn before the deck so the deck covers the ones behind it.
            const door = Math.min(DOOR_HEIGHT_M / heightM, under);
            for (const d of doorFrames(b.polygon, b.doors)) {
                L.polygon([up(d.a, 0), up(d.b, 0), up(d.b, door), up(d.a, door)], { stroke: false, fillColor: '#e5e7eb', fillOpacity: 0.16, interactive: false }).addTo(layer);
                L.polyline([up(d.a, 0), up(d.a, door), up(d.b, door), up(d.b, 0)], { color: '#ffffff', weight: 2, opacity: 1, lineJoin: 'round', lineCap: 'round', interactive: false }).addTo(layer);
                L.polyline([up(d.a, 0), up(d.b, 0)], { color: '#ffffff', weight: 3, opacity: 1, lineCap: 'round', interactive: false }).addTo(layer);
            }
            for (const w of visibleWalls(b.polygon, 0)) {
                L.polygon([up(w.a, under), up(w.b, under), up(w.b), up(w.a)], {
                    stroke: true, color: b.closed ? mixHex(style.color, '#000000', 0.45) : '#111114', weight: 0.6, opacity: 0.7,
                    fillColor: b.closed ? mixHex(style.color, '#000000', 0.3) : FOOTBRIDGE.band, fillOpacity: b.closed ? 0.45 : 0.95, interactive: false,
                }).addTo(layer);
                // The striped band along the deck's edge: short light dashes across its middle.
                if (!b.closed) {
                    const mid = (under + 1) / 2;
                    L.polyline([up(w.a, mid), up(w.b, mid)], { color: FOOTBRIDGE.stripe, weight: 3, opacity: 0.9, dashArray: '2 5', lineCap: 'butt', interactive: false }).addTo(layer);
                }
            }
        }
        // The stairwells are holes in the deck: the steps below show through them. With holes the
        // outline is drawn on its own (a cut ring's own stroke would trace slivers across the opening).
        const cut = holes.length ? cutStairwells(ring, holes) : null;
        const concrete = lift > 0 && !b.closed;
        const deck = L.polygon(cut ? cut.pieces.map((piece) => piece.map(toLL)) : b.polygon.map((p) => up(p)), {
            ...style, ...(concrete ? { fillColor: FOOTBRIDGE.deck, color: FOOTBRIDGE.edge, fillOpacity: 0.95 } : {}), ...(cut ? { stroke: false } : {}),
            interactive: Boolean(popup), className: popup ? 'campus-hit' : '',
        }).addTo(layer);
        if (cut) {
            // Drawn on their own (the pieces' own strokes would show the cuts between them): the deck's
            // outline, open where a stairwell reaches its edge, and each stairwell's edge over the deck in amber.
            const seg = ([p, q], color, weight) => L.polyline([toLL(p), toLL(q)], { color, weight, opacity: style.opacity, lineCap: 'round', interactive: false }).addTo(layer);
            cut.outline.forEach((part) => seg(part, concrete ? FOOTBRIDGE.edge : style.color, style.weight));
            cut.wellEdges.forEach((part) => seg(part, STAIR_TREAD, 1.5));
        }
        for (const [l, a, z] of stairs) drawStairs25D(layer, l, a, z, (f) => (f > 0 ? lift : 0), { muted: Boolean(b.closed), wallsOnly: true });
        if (lift > 0) {
            // Parapets along the long sides (the walking line's direction): solid cream concrete with a top edge.
            const rail = (RAIL_M + heightM) / heightM;
            const line = Array.isArray(b.centre_line) ? b.centre_line : [];
            const k = Math.cos((b.polygon[0].lat * Math.PI) / 180);
            const vec = (p, q) => [(q.lng - p.lng) * k, q.lat - p.lat];
            const axis = line.length >= 2 ? vec(line[0], line[1]) : null;
            b.polygon.forEach((p, i) => {
                const q = b.polygon[(i + 1) % b.polygon.length];
                const d = vec(p, q);
                const len = Math.hypot(...d);
                if (len * 111320 < 0.2) return;
                if (axis && Math.abs((d[0] * axis[0] + d[1] * axis[1]) / (len * Math.hypot(...axis))) < 0.7) return;
                L.polygon([up(p), up(q), up(q, rail), up(p, rail)], { stroke: false, fillColor: b.closed ? '#e5e7eb' : FOOTBRIDGE.concrete, fillOpacity: b.closed ? 0.15 : 0.92, interactive: false }).addTo(layer);
                L.polyline([up(p, rail), up(q, rail)], { color: b.closed ? style.color : FOOTBRIDGE.edge, weight: 1.5, opacity: 0.9, interactive: false }).addTo(layer);
            });
        } else {
            // Flat map: each door is a light gap across the outline, like a building's.
            for (const d of doorFrames(b.polygon, b.doors)) {
                const line = [[d.a.lat, d.a.lng], [d.b.lat, d.b.lng]];
                L.polyline(line, { color: '#16161b', weight: 8, opacity: 0.85, lineCap: 'butt', interactive: false }).addTo(layer);
                L.polyline(line, { color: '#ffffff', weight: 4, opacity: 1, lineCap: 'butt', interactive: false }).addTo(layer);
            }
        }
        if (popup) deck.bindPopup(() => popup(b));
        const c = polygonCentroid(b.polygon);
        if (c) {
            const meta = b.closed ? `Closed${b.closed_reason ? ` · ${b.closed_reason}` : ''}`
                : b.status === 'under_construction' || b.status === 'planned' ? statusLabel(b.status) : deckLevelLabel(b.deck_floor);
            const html = `<div class="bldg-label is-bridge" data-rank="1" title="${esc(b.name)} · ${esc(bridgeKindLabel(b.kind))}">`
                + `<span class="bl-name">${esc(b.short_name || b.name)}</span><span class="bl-meta">${esc(meta)}</span></div>`;
            L.marker(up(c), { icon: L.divIcon({ className: '', html, iconSize: [0, 0] }), interactive: false, keyboard: false }).addTo(layer);
        }
    }
}

/** Draw every pathway into `layer` (cleared first). Same options as drawBuildings. */
/** Line weight in pixels that is `widthM` metres wide at the map's zoom, never under `minPx`. */
export function pathWeightPx(map, widthM, minPx = 0) {
    const metresPerPx = (40075016.686 * Math.cos((map.getCenter().lat * Math.PI) / 180)) / 2 ** (map.getZoom() + 8);
    return Math.max(minPx, widthM / metresPerPx);
}

/** How tall a campus wall or fence is drawn in 2.5D, metres. */
export const WALL_HEIGHT_M = 2.2;
/** Walls are judged in front of or behind buildings in pieces of at most this length. */
const WALL_PIECE_M = 2;

/**
 * The drawn walls (borders: [{ coordinates: [{lat, lng}] }]) in 2.5D, as the student sees the
 * buildings: each stretch raised WALL_HEIGHT_M (north-up, like drawBuildings), its face shaded by
 * the sun like a building's wall, a darker top edge. Far stretches first, so nearer ones cover them.
 * Draws into `layer` (cleared first), the one under the buildings; with `frontLayer` (over them) and
 * `buildings`, a stretch in front of every building (wallBehindBuilding) goes there instead.
 */
export function drawWalls25D(layer, borders, { theme = 'light', sun = null, buildings = [], frontLayer = null } = {}) {
    layer.clearLayers();
    frontLayer?.clearLayers();
    const lift = roofLiftM(WALL_HEIGHT_M) / 111320;
    const tone = WALL[theme] || WALL.light;
    const segs = [];
    for (const g of borders || []) {
        const pts = (g?.coordinates || []).filter((p) => Number.isFinite(+p.lat) && Number.isFinite(+p.lng));
        for (let i = 1; i < pts.length; i += 1) {
            // Short pieces, each in front of or behind the buildings on its own: a long stretch judged by its
            // middle alone was drawn over a building that hides only part of it.
            const [a, c] = [pts[i - 1], pts[i]];
            const lenM = Math.hypot((+c.lat - +a.lat) * 111320, (+c.lng - +a.lng) * 111320 * Math.cos((+a.lat * Math.PI) / 180));
            const n = Math.max(1, Math.ceil(lenM / (lowDetail() ? WALL_PIECE_M * 4 : WALL_PIECE_M)));
            const at = (t) => ({ lat: +a.lat + (+c.lat - +a.lat) * t, lng: +a.lng + (+c.lng - +a.lng) * t });
            for (let k = 0; k < n; k += 1) segs.push([at(k / n), at((k + 1) / n)]);
        }
    }
    segs.sort(([a1, b1], [a2, b2]) => Math.max(+a2.lat, +b2.lat) - Math.max(+a1.lat, +b1.lat));
    for (const [a, b] of segs) {
        const k = Math.cos((+a.lat * Math.PI) / 180);
        const de = (+b.lng - +a.lng) * k;
        const dn = +b.lat - +a.lat;
        // The face towards the viewer: of the wall's two sides, the one facing south. Its compass
        // bearing (0 = north, clockwise) says how much sun falls on it.
        const [ne, nn] = -de <= 0 ? [dn, -de] : [-dn, de];
        const normalDeg = ((Math.atan2(ne, nn) * 180) / Math.PI + 360) % 360;
        const fill = mixHex(tone.shade, tone.lit, wallLight(normalDeg, sun));
        const up = (p) => [+p.lat + lift, +p.lng];
        const into = frontLayer && !wallBehindBuilding(a, b, buildings) ? frontLayer : layer;
        // No outline on the face: it would draw a seam at every piece's join.
        L.polygon([[+a.lat, +a.lng], [+b.lat, +b.lng], up(b), up(a)], {
            stroke: false, fillColor: fill, fillOpacity: 1, interactive: false,
        }).addTo(into);
        if (!lowDetail()) L.polyline([[+a.lat, +a.lng], [+b.lat, +b.lng]], { color: mixHex(fill, '#000000', 0.35), weight: 0.6, opacity: 0.8, interactive: false }).addTo(into);
        // Its top: a darker edge (a wall running north-south shows mostly as this line).
        L.polyline([up(a), up(b)], { color: mixHex(fill, '#000000', 0.45), weight: 2.5, opacity: 0.95, lineCap: 'round', interactive: false }).addTo(into);
    }
}

export function drawPathways(layer, pathways, { popup = null, skipId = null, theme = 'dark' } = {}) {
    ensureStyles();
    layer.clearLayers();
    const lines = [];
    for (const p of pathways || []) {
        if (p.id === skipId || !Array.isArray(p.coordinates) || p.coordinates.length < 2) continue;
        const latlngs = p.coordinates.map((c) => [c.lat, c.lng]);
        const style = pathwayStyle(p.kind, p.status, theme);
        // On the ground pane (under the shadows) when the map has one, in a sub-pane per see-through level:
        // the lines are drawn solid and the pane fades them as one, so where pathways cross or join they
        // read as one surface instead of a darker overlap.
        const ground = layer._map?.getPane('campusGround');
        let pane;
        let opacity = style.opacity;
        if (ground) {
            pane = `campusGround${Math.round(style.opacity * 100)}`;
            if (!layer._map.getPane(pane)) layer._map.createPane(pane, ground).style.opacity = String(style.opacity);
            opacity = 1;
        }
        const line = L.polyline(latlngs, { ...style, opacity, pane, lineCap: 'round', lineJoin: 'round', interactive: false }).addTo(layer);
        lines.push({ line, minPx: style.weight, widthM: pathwayWidthM(p.kind, p.width_m) });
        if (popup) {
            // Fat invisible hit line: a 3 px walkway is untappable on phones.
            L.polyline(latlngs, { weight: 22, opacity: 0, interactive: true, className: 'campus-hit' })
                .bindPopup(() => popup(p))
                .addTo(layer);
        }
    }
    // Each line as wide as the pathway really is (the 3D strips use the same widths), never
    // thinner than its style's weight when zoomed out. One zoom handler per layer.
    const map = layer._map;
    if (!map) return;
    if (layer._fitPathWidths) map.off('zoomend', layer._fitPathWidths);
    layer._fitPathWidths = () => {
        for (const { line, minPx, widthM } of lines) line.setStyle({ weight: pathWeightPx(map, widthM, minPx) });
    };
    map.on('zoomend', layer._fitPathWidths);
    layer._fitPathWidths();
}

// ── Campus objects: trees, benches, sheds and gates ─────────────────
const TREE_GREENS = ['#3f7d3a', '#467f36', '#3b7442', '#4d8a3c', '#38703a'];
const POND_TONES = { water: '#2f7fa3', deep: '#215f80', rim: '#9c9488', rimEdge: '#6f685d', shine: '#a9d8ea', pad: '#4d8a3c', padEdge: '#2f5d24' };

/**
 * Ponds: water inside a stone rim, a few lily pads, and fish swimming loops (campusObjects.pondFish), drawn
 * flat on the ground into `layer`. The fish move on the map's paced animation (one loop per layer, held still
 * under reduced motion) and keep their size in metres as the map zooms. The selected pond (editor) gets a
 * handle on every corner to reshape it and a move handle in its middle.
 */
function drawPonds(layer, frontLayer, ponds, { onSelect, selectedId, onMove, onTransform }) {
    layer._stopFish?.();
    layer._stopFish = null;
    const fishes = [];
    for (const o of ponds) {
        const ring = pondRing(o);
        if (!ring.length) continue;
        const latlngs = ring.map((q) => [q.lat, q.lng]);
        const selected = selectedId !== null && String(o.id) === String(selectedId);
        const water = L.polygon(latlngs, {
            color: selected ? '#22c55e' : POND_TONES.rim, weight: selected ? 4 : 5, opacity: 1, lineJoin: 'round',
            fillColor: POND_TONES.water, fillOpacity: 0.95, interactive: Boolean(onSelect),
        }).addTo(layer);
        L.polygon(latlngs, { color: POND_TONES.rimEdge, weight: 1, opacity: 0.8, fill: false, interactive: false }).addTo(layer);
        if (onSelect) water.on('click', (e) => { L.DomEvent.stopPropagation(e); onSelect(o); });
        const fish = pondFish(o);
        for (const f of lowDetail() ? [] : fish) {
            const shape = (opts) => L.polygon([[0, 0]], { interactive: false, ...opts }).addTo(layer);
            const ring = () => L.circle([0, 0], { radius: 0.1, color: POND_TONES.shine, weight: 1.2, opacity: 0, fill: false, interactive: false }).addTo(layer);
            const dot = (color) => L.circle([0, 0], { radius: 0.01, stroke: false, fillColor: color, fillOpacity: 0, interactive: false }).addTo(layer);
            // Back to front: its shadow on the pond floor, fins under the body, the body, markings, the fin
            // along its back, eyes; then the splash (rings and drops) over the water.
            fishes.push({
                f,
                shadow: shape({ stroke: false, fillColor: POND_TONES.deep, fillOpacity: 0.45 }),
                tail: shape({ color: f.fin, weight: 0.6, opacity: 0.9, fillColor: f.fin, fillOpacity: 0.7 }),
                finL: shape({ stroke: false, fillColor: f.fin, fillOpacity: 0.75 }),
                finR: shape({ stroke: false, fillColor: f.fin, fillOpacity: 0.75 }),
                body: shape({ color: mixHex(f.color, '#000000', 0.35), weight: 0.6, opacity: 0.8, fillColor: f.color, fillOpacity: 0.97 }),
                patches: (f.patches || []).map((pt) => ({ pt, shape: shape({ stroke: false, fillColor: pt.color, fillOpacity: 0.95 }) })),
                dorsal: L.polyline([[0, 0]], { color: mixHex(f.color, '#000000', 0.3), weight: 1, opacity: 0.7, lineCap: 'round', interactive: false }).addTo(layer),
                eyes: [dot('#0b0b0f'), dot('#0b0b0f')],
                rings: [ring(), ring()],
                drops: [0, 1, 2, 3].map(() => dot('#e0f2fe')),
            });
        }
        // Lily pads floating at the middle of some fish loops, over the fish swimming under them (L.circle sizes are metres).
        const rand = seededRandom((Number(o.seed) || 1) * 7 + 1);
        fish.slice(0, 3).forEach((f) => {
            if (rand() < 0.4) return;
            L.circle([f.centre.lat, f.centre.lng], { radius: 0.35 + rand() * 0.3, color: POND_TONES.padEdge, weight: 1, fillColor: POND_TONES.pad, fillOpacity: 0.9, interactive: false }).addTo(layer);
        });
        if (selected && onTransform) {
            ring.forEach((q, k) => {
                const m = L.marker([q.lat, q.lng], { icon: PILLAR_HANDLE_ICON, draggable: true, zIndexOffset: 2100, keyboard: false, title: 'Drag this corner' });
                m.on('dragend', () => {
                    const at = m.getLatLng();
                    const next = ring.map((r, i) => (i === k ? { lat: at.lat, lng: at.lng } : r));
                    onTransform({
                        polygon: next,
                        latitude: next.reduce((sum, r) => sum + r.lat, 0) / next.length,
                        longitude: next.reduce((sum, r) => sum + r.lng, 0) / next.length,
                    });
                });
                m.on('click', (e) => L.DomEvent.stopPropagation(e));
                m.addTo(frontLayer || layer);
            });
        }
        if (selected && onMove) {
            const handle = L.marker([+o.latitude, +o.longitude], { icon: MOVE_HANDLE_ICON, draggable: true, zIndexOffset: 2000, keyboard: false, title: 'Drag to move the pond' });
            handle.on('dragend', () => { const q = handle.getLatLng(); onMove(q.lat, q.lng); });
            handle.on('click', (e) => L.DomEvent.stopPropagation(e));
            handle.addTo(frontLayer || layer);
        }
    }
    if (!fishes.length || typeof window === 'undefined') return;
    const M = 1 / 111320;
    const update = (timeSec) => {
        const map = layer._map;
        if (!map) return;
        for (const x of fishes) {
            const f = x.f;
            const at = fishAt(f, timeSec);
            const rad = (at.bearingDeg * Math.PI) / 180;
            const k = 1 / Math.cos((at.lat * Math.PI) / 180);
            // (forward, side) metres in the fish's own frame to a map point; `dx` shifts it (the shadow).
            const pt = (fwd, side, dx = 0) => [
                at.lat + (Math.cos(rad) * fwd - Math.sin(rad) * side) * M - dx * 0.6 * M,
                at.lng + (Math.sin(rad) * fwd + Math.cos(rad) * side) * M * k + dx * M * k,
            ];
            const L0 = f.size;
            const W = L0 * 0.19;
            // A swimming body: a wave runs from head to tail, stronger towards the tail.
            const beat = timeSec * (6 + Math.abs(f.speed) * 4) + f.phase;
            const spine = (u) => L0 * 0.11 * u ** 1.6 * Math.sin(u * 5.2 - beat);
            const fwdOf = (u) => L0 * (0.5 - u);
            // Half width along the body (u: 0 nose, 1 tail root): a rounded head, widest just behind it, a slim tail stalk.
            const halfW = (u) => (u < 0.28 ? W * Math.sqrt(1 - ((0.28 - u) / 0.28) ** 2) : W * (1 - 0.82 * ((u - 0.28) / 0.72) ** 1.25));
            const outline = (dx = 0) => {
                const left = [];
                const right = [];
                for (let s = 0; s <= 14; s += 1) {
                    const u = s / 14;
                    left.push(pt(fwdOf(u), spine(u) - halfW(u), dx));
                    right.push(pt(fwdOf(u), spine(u) + halfW(u), dx));
                }
                return [...left, ...right.reverse()];
            };
            x.body.setLatLngs(outline());
            x.shadow.setLatLngs(outline(0.12));
            // A forked tail fin turned with the end of the body.
            const root = { f: fwdOf(1), s: spine(1) };
            const swing = Math.atan2(spine(1) - spine(0.9), L0 * 0.1);
            const tailPt = (back, side) => pt(root.f - back * Math.cos(swing) - side * Math.sin(swing) * 0.3, root.s + side + back * Math.sin(swing));
            x.tail.setLatLngs([tailPt(0, -halfW(1)), tailPt(L0 * 0.34, -L0 * 0.2), tailPt(L0 * 0.2, 0), tailPt(L0 * 0.34, L0 * 0.2), tailPt(0, halfW(1))]);
            // Side fins behind the head, paddling.
            const flap = 0.55 + 0.35 * Math.sin(beat * 1.5);
            for (const [fin, sign] of [[x.finL, -1], [x.finR, 1]]) {
                const u = 0.3;
                const edge = spine(u) + sign * halfW(u) * 0.9;
                fin.setLatLngs([pt(fwdOf(u), edge), pt(fwdOf(u) - L0 * 0.1, edge), pt(fwdOf(u) - L0 * 0.16, edge + sign * L0 * 0.15 * flap)]);
            }
            // Markings: rounded patches that ride the body's wave.
            for (const { pt: p, shape } of x.patches) {
                const r = p.r * L0;
                const c = { f: fwdOf(p.u), s: spine(p.u) + p.side * halfW(p.u) * 0.6 };
                const ring = [];
                for (let a = 0; a < 8; a += 1) {
                    const t = (a / 8) * Math.PI * 2;
                    ring.push(pt(c.f + Math.cos(t) * r * 1.3, c.s + Math.sin(t) * Math.min(r, halfW(p.u) * 0.7)));
                }
                shape.setLatLngs(ring);
            }
            x.dorsal.setLatLngs([0.25, 0.35, 0.45, 0.55, 0.62].map((u) => pt(fwdOf(u), spine(u))));
            const pxPerM = map.latLngToLayerPoint([at.lat, at.lng]).distanceTo(map.latLngToLayerPoint([at.lat + M, at.lng]));
            // Eyes only once they are at least a pixel: Leaflet never draws a circle smaller, so further out
            // the two merged into a black cap on the nose.
            const eyeSeen = L0 * 0.028 * pxPerM >= 1;
            x.eyes.forEach((eye, i) => {
                eye.setLatLng(pt(fwdOf(0.09), spine(0.09) + (i ? 1 : -1) * halfW(0.09) * 0.62));
                eye.setRadius(L0 * 0.028);
                eye.setStyle({ fillOpacity: eyeSeen ? 0.95 : 0 });
            });
            // The dorsal line's width at this zoom: a twenty-fifth of the fish.
            x.dorsal.setStyle({ weight: Math.max(0.8, L0 * 0.04 * pxPerM) });
            // Breaking the surface now and then: two rings spreading out and fading, and drops thrown out early on.
            const splash = pondSplash(f, timeSec);
            x.rings.forEach((ring, i) => {
                const p = splash ? splash.progress - i * 0.22 : -1;
                if (p <= 0) { ring.setStyle({ opacity: 0 }); return; }
                ring.setLatLng([splash.lat, splash.lng]);
                ring.setRadius(0.1 + p * (0.9 + L0));
                ring.setStyle({ opacity: 0.75 * (1 - p) });
            });
            x.drops.forEach((drop, i) => {
                const p = splash ? splash.progress / 0.35 : 2;
                if (p >= 1) { drop.setStyle({ fillOpacity: 0 }); return; }
                const t = (i / x.drops.length) * Math.PI * 2 + f.phase;
                const reach = 0.12 + p * 0.45;
                drop.setLatLng([splash.lat + Math.cos(t) * reach * M, splash.lng + Math.sin(t) * reach * M * k]);
                drop.setRadius(0.035 * (1 - p * 0.5));
                drop.setStyle({ fillOpacity: 0.9 * (1 - p) });
            });
        }
    };
    const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let raf = 0;
    let lastTick = -Infinity;
    let map = null;
    const still = () => update(0);
    const step = (now) => {
        raf = window.requestAnimationFrame(step);
        if (!layer._map || document.hidden || !isDue(now, lastTick)) return;
        lastTick = now;
        update(now / 1000);
    };
    const start = () => {
        map = layer._map;
        if (reduce) { map?.on('zoomend', still); still(); } else raf = window.requestAnimationFrame(step);
    };
    if (layer._map) start(); else layer.once('add', start);
    const stop = () => {
        window.cancelAnimationFrame(raf);
        map?.off('zoomend', still);
        layer.off('add', start);
        layer.off('remove', stop);
    };
    layer.on('remove', stop);
    layer._stopFish = stop;
}

const OBJECT_TONES = { trunk: '#6b4a2e', bench: '#8b5a2b', benchSide: '#5f3c1d', shedRoof: '#8d9f96', shedEdge: '#5e6e66', post: '#5b5f63', gate: '#e6dabd', gateEdge: '#8a8170' };

// A gate, as a campus entrance, in one of four styles (campusObjects.GATE_STYLES):
//   plain   two capped stone pillars and a dark steel sliding gate;
//   framed  white square pillars joined by a beam across the top, a red steel gate with diagonal bars,
//           and a post splitting off a pedestrian side gate (when the opening is wide enough);
//   arch    tall posts holding a signboard over the opening (its own text), a red tube-steel gate;
//   twin    two walk-in entrances (male, female) under one rusty hip roof, split by a guard room,
//           each with red barred swing gates.
// Every style: a light threshold on the ground, the gate across the opening when closed (its two leaves
// swung open inside the opening when open), and an optional guard house beside it.
/** Longest a gate leaf is drawn swung open (m): a wide gate's leaves stop short of the way in. */
const GATE_LEAF_MAX_M = 2.5;

const GATE_TONES = {
    pillarLit: '#ece6d8', pillarShade: '#9b9485', cap: '#f6f1e6', edge: '#6f6a5f',
    whiteLit: '#f8f8f5', whiteShade: '#b9b9b2',
    leaf: '#2f3136', leafFill: '#1f2024', red: '#b91c1c', redFill: '#7f1d1d', threshold: '#b8b2a7',
    board: '#7c2d12', boardShade: '#4a1b0b',
    boothLit: '#e8ebef', boothShade: '#98a1ad', boothRoof: '#4b5563', boothEdge: '#334155', window: '#8fb4d8',
    rustRoof: '#9a4a2f', rustEdge: '#5e2a17',
};

function drawGate25D(into, o, liftM, hit, outline, { sun = null, closed = false, selectable = false } = {}) {
    const style = gateStyle(o);
    const lat0 = +o.latitude;
    const lng0 = +o.longitude;
    const rot = ((Number(o.rotation_deg) || 0) * Math.PI) / 180;
    // u: metres along the wall (the gate's facing); v: metres across it.
    const P = (u, v) => {
        const q = fromLocalMeters(lat0, lng0, Math.sin(rot) * u + Math.cos(rot) * v, Math.cos(rot) * u - Math.sin(rot) * v);
        return { lat: q.latitude, lng: q.longitude };
    };
    const up = (p, h) => [p.lat + liftM(h), p.lng];
    const W = Math.max(1, Number(o.width_m) || 4);
    const H = Math.max(1.2, Number(o.height_m) || 2.6);
    const half = W / 2;
    const box = (u, v, du, dv) => [P(u - du, v - dv), P(u + du, v - dv), P(u + du, v + dv), P(u - du, v + dv)];
    // A block: its sunlit and shaded sides as seen, then its top. `tappable` tops are created clickable:
    // Leaflet fixes a shape's clickability when it is added, so it cannot be switched on afterwards.
    const block = (ring, h0, h1, lit, shade, top, edge, windows = false, tappable = false) => {
        for (const f of visibleWalls(ring, 0)) {
            L.polygon([up(f.a, h0), up(f.b, h0), up(f.b, h1), up(f.a, h1)], {
                color: edge, weight: 0.6, fillColor: mixHex(shade, lit, wallLight(f.normalDeg, sun)), fillOpacity: 1, interactive: false,
            }).addTo(into);
            if (windows) {
                const at = (k) => ({ lat: f.a.lat + (f.b.lat - f.a.lat) * k, lng: f.a.lng + (f.b.lng - f.a.lng) * k });
                L.polygon([up(at(0.28), 1.1), up(at(0.72), 1.1), up(at(0.72), 1.85), up(at(0.28), 1.85)], {
                    color: edge, weight: 0.6, fillColor: GATE_TONES.window, fillOpacity: 0.9, interactive: false,
                }).addTo(into);
            }
        }
        return L.polygon(ring.map((q) => up(q, h1)), {
            color: outline?.color || edge, weight: outline?.weight || 0.8, fillColor: top, fillOpacity: 1, interactive: tappable && selectable,
        }).addTo(into);
    };

    // The guard house sits inside the line of the wall, past one pillar; behind the gate (north, as the
    // map is seen) it is drawn first, in front of it last. An arch gate's has the rusty corrugated roof
    // of a covered pedestrian entrance.
    const booth = () => {
        const rust = style === 'arch';
        block(box(half + 1.6, 2.1, 1.2, 1.1), 0, 2.6, GATE_TONES.boothLit, GATE_TONES.boothShade, GATE_TONES.boothRoof, GATE_TONES.boothEdge, true);
        const roof = block(box(half + 1.6, 2.1, 1.45, 1.35), 2.6, 2.8,
            rust ? GATE_TONES.rustRoof : GATE_TONES.boothRoof, rust ? GATE_TONES.rustEdge : GATE_TONES.boothEdge,
            rust ? GATE_TONES.rustRoof : GATE_TONES.boothRoof, rust ? GATE_TONES.rustEdge : GATE_TONES.boothEdge, false, true);
        hit(roof);
        if (rust) {
            // Corrugations across the roof.
            for (let k = -3; k <= 3; k += 1) {
                L.polyline([up(P(half + 1.6 + k * 0.4, 0.75), 2.8), up(P(half + 1.6 + k * 0.4, 3.45), 2.8)], {
                    color: GATE_TONES.rustEdge, weight: 0.8, opacity: 0.7, interactive: false,
                }).addTo(into);
            }
        }
    };
    const boothBehind = o.guardhouse && P(half + 1.6, 2.1).lat > lat0;
    if (boothBehind) booth();

    // The threshold is the gate's big tap target in the editor: the whole opening, not just the pillars.
    hit(L.polygon(box(0, 0, half, 0.9).map((q) => [q.lat, q.lng]), {
        stroke: false, fillColor: GATE_TONES.threshold, fillOpacity: 0.35, interactive: selectable,
    }).addTo(into));

    // A gate panel between u0 and u1: a frame, then its pattern (upright bars, or diagonal ones).
    const red = style !== 'plain';
    const leafH = Math.min(H - 0.3, style === 'framed' ? 2.2 : 2);
    const panel = (u0, u1, diagonal) => {
        const a = P(u0, 0);
        const b = P(u1, 0);
        L.polygon([up(a, 0.08), up(b, 0.08), up(b, leafH), up(a, leafH)], {
            color: red ? GATE_TONES.red : GATE_TONES.leaf, weight: 1.6,
            fillColor: red ? GATE_TONES.redFill : GATE_TONES.leafFill, fillOpacity: 0.22, interactive: false,
        }).addTo(into);
        const line = (u, h, u2, h2) => L.polyline([up(P(u, 0), h), up(P(u2, 0), h2)], {
            color: red ? GATE_TONES.red : GATE_TONES.leaf, weight: 1, opacity: 0.9, interactive: false,
        }).addTo(into);
        if (diagonal) {
            // Diagonal bars at 45 degrees (rise = run), clipped to the panel, plus a solid kick band.
            const len = u1 - u0;
            const span = leafH - 0.5;
            for (let s = -span; s < len; s += 0.32) {
                const ua = Math.max(0, s);
                const ub = Math.min(len, s + span);
                if (ub - ua < 0.05) continue;
                line(u0 + ua, 0.5 + (ua - s), u0 + ub, 0.5 + (ub - s));
            }
            L.polygon([up(a, 0.08), up(b, 0.08), up(b, 0.45), up(a, 0.45)], {
                stroke: false, fillColor: GATE_TONES.red, fillOpacity: 0.85, interactive: false,
            }).addTo(into);
        } else {
            const bars = Math.max(3, Math.round((u1 - u0) / 0.28));
            for (let i = 1; i < bars; i += 1) {
                const u = u0 + ((u1 - u0) * i) / bars;
                line(u, 0.08, u, leafH);
            }
            if (style === 'arch') line(u0, leafH * 0.55, u1, leafH * 0.55); // a mid rail of tube steel
        }
    };

    // Framed: a post splits off a pedestrian gate at one end of a wide opening.
    const postU = style === 'framed' && W >= 3.6 ? half - 1.3 : null;
    const mainTo = postU !== null ? postU - 0.2 : half - 0.35;
    // Closed: the gate across the opening. Open (the usual): two leaves inside the opening, hinged on the
    // pillars and swung in, at most GATE_LEAF_MAX_M long so a wide gate keeps clear of the way in.
    // Twin: its own gates, below.
    if (closed && style !== 'twin') panel(-half + 0.35, mainTo, style === 'framed');
    if (!closed && style !== 'twin') {
        const u0 = -half + 0.35;
        const len = Math.min((mainTo - u0) / 2, GATE_LEAF_MAX_M);
        for (const [hingeU, sign] of [[u0, 1], [mainTo, -1]]) {
            const hinge = P(hingeU, 0);
            const tip = P(hingeU + sign * 0.15, len);
            L.polygon([up(hinge, 0.08), up(tip, 0.08), up(tip, leafH), up(hinge, leafH)], {
                color: red ? GATE_TONES.red : GATE_TONES.leaf, weight: 1.3,
                fillColor: red ? GATE_TONES.redFill : GATE_TONES.leafFill, fillOpacity: 0.22, interactive: false,
            }).addTo(into);
            // Its bars, upright across the leaf.
            const bars = Math.max(2, Math.round(len / 0.3));
            for (let k = 1; k < bars; k += 1) {
                const q = P(hingeU + sign * 0.15 * (k / bars), len * (k / bars));
                L.polyline([up(q, 0.08), up(q, leafH)], { color: red ? GATE_TONES.red : GATE_TONES.leaf, weight: 0.8, opacity: 0.85, interactive: false }).addTo(into);
            }
        }
    }
    if (postU !== null) {
        if (closed) panel(postU + 0.2, half - 0.35, true);
        else {
            // The pedestrian gate swung open, standing across the line of the wall.
            const hinge = P(half - 0.35, 0);
            const tip = P(half - 0.35, 1.05);
            L.polygon([up(hinge, 0.08), up(tip, 0.08), up(tip, leafH), up(hinge, leafH)], {
                color: GATE_TONES.red, weight: 1.4, fillColor: GATE_TONES.redFill, fillOpacity: 0.22, interactive: false,
            }).addTo(into);
        }
    }

    // Twin: two walk-in entrances, male (u < 0) and female (u > 0), either side of a guard room, under one
    // rusty corrugated hip roof. Returns the height for the name chip.
    function drawTwinEntrance() {
        const E = Math.max(H, 2.4) + 0.3;
        const room = 0.7;
        const U = half + 0.5;
        const V = 1.9;
        const r = Math.max(0, U - V);
        const ridgeH = E + 1.1;
        // End walls and the guard room, its grille door and window on the faces in view.
        for (const u of [-half, half]) {
            block(box(u, 0, 0.14, 1.3), 0, E, GATE_TONES.pillarLit, GATE_TONES.pillarShade, GATE_TONES.pillarLit, GATE_TONES.edge);
        }
        block(box(0, 0, room, 1.3), 0, E, GATE_TONES.pillarLit, GATE_TONES.pillarShade, GATE_TONES.pillarLit, GATE_TONES.edge, true);
        // The gates: barred panels across each opening when closed; swung in, two leaves each, when open.
        const openings = [[-half + 0.14, -room], [room, half - 0.14]];
        for (const [u0, u1] of openings) {
            if (closed) { panel(u0, u1, false); continue; }
            const leaf = (u1 - u0) / 2;
            for (const [hingeU, sign] of [[u0, 1], [u1, -1]]) {
                const hinge = P(hingeU, 0);
                const tip = P(hingeU + sign * 0.15, leaf);
                L.polygon([up(hinge, 0.08), up(tip, 0.08), up(tip, leafH), up(hinge, leafH)], {
                    color: GATE_TONES.red, weight: 1.2, fillColor: GATE_TONES.redFill, fillOpacity: 0.22, interactive: false,
                }).addTo(into);
            }
        }
        // The hip roof: four faces, the ones facing away (north, as the map is seen) first.
        const A = [-U, -V]; const B = [U, -V]; const C = [U, V]; const D = [-U, V];
        const R1 = [-r, 0]; const R2 = [r, 0];
        const faces = [
            { eave: [A, B], ridge: [R2, R1], out: [0, -1] },
            { eave: [C, D], ridge: [R1, R2], out: [0, 1] },
            { eave: [D, A], ridge: [R1], out: [-1, 0] },
            { eave: [B, C], ridge: [R2], out: [1, 0] },
        ].map((f) => {
            const o0 = P(0, 0);
            const o1 = P(f.out[0], f.out[1]);
            const normalDeg = (Math.atan2((o1.lng - o0.lng) * Math.cos(lat0 * Math.PI / 180), o1.lat - o0.lat) * 180 / Math.PI + 360) % 360;
            return { ...f, normalDeg, north: o1.lat - o0.lat };
        }).sort((f1, f2) => f2.north - f1.north);
        for (const f of faces) {
            const ring = [...f.eave.map(([u, v]) => up(P(u, v), E)), ...f.ridge.map(([u, v]) => up(P(u, v), ridgeH))];
            const fill = mixHex(GATE_TONES.rustEdge, GATE_TONES.rustRoof, 0.35 + 0.65 * wallLight(f.normalDeg, sun));
            hit(L.polygon(ring, { color: outline?.color || GATE_TONES.rustEdge, weight: outline?.weight || 0.8, fillColor: fill, fillOpacity: 1, interactive: selectable }).addTo(into));
            // Corrugations running down the long faces, eave to ridge.
            if (f.ridge.length === 2) {
                const v = f.eave[0][1];
                for (let u = -U + 0.4; u < U - 0.2; u += 0.4) {
                    L.polyline([up(P(u, v), E), up(P(Math.max(-r, Math.min(r, u)), 0), ridgeH)], {
                        color: GATE_TONES.rustEdge, weight: 0.7, opacity: 0.55, interactive: false,
                    }).addTo(into);
                }
            }
        }
        // MALE and FEMALE boards over the two entrances, on the roof's front edge.
        let angle = (Math.atan2(-Math.cos(rot), Math.sin(rot)) * 180) / Math.PI;
        if (angle > 90) angle -= 180;
        if (angle <= -90) angle += 180;
        const front = P(0, -V).lat < lat0 ? -V : V;
        for (const [u0, u1, word] of [[...openings[0], 'Male'], [...openings[1], 'Female']]) {
            const mid = (u0 + u1) / 2;
            block(box(mid, front, Math.min(0.8, (u1 - u0) / 2 - 0.1), 0.05), E - 0.45, E - 0.05, GATE_TONES.board, GATE_TONES.boardShade, GATE_TONES.board, GATE_TONES.boardShade);
            L.marker(up(P(mid, front), E - 0.25), {
                icon: L.divIcon({ className: '', html: `<div class="gate-sign" style="--sign-angle:${angle.toFixed(1)}deg">${word}</div>`, iconSize: [0, 0] }),
                interactive: false, keyboard: false,
            }).addTo(into);
        }
        return ridgeH + 1.5;
    }

    let top = H + 1;
    if (style === 'twin') {
        top = drawTwinEntrance();
    } else if (style === 'plain') {
        for (const u of [-half, half]) {
            block(box(u, 0, 0.35, 0.35), 0, H, GATE_TONES.pillarLit, GATE_TONES.pillarShade, GATE_TONES.pillarLit, GATE_TONES.edge);
            hit(block(box(u, 0, 0.45, 0.45), H, H + 0.18, GATE_TONES.cap, GATE_TONES.pillarShade, GATE_TONES.cap, GATE_TONES.edge, false, true));
        }
    } else if (style === 'framed') {
        const PH = H + 0.4;
        const posts = postU !== null ? [-half, postU, half] : [-half, half];
        for (const u of posts) {
            hit(block(box(u, 0, 0.3, 0.3), 0, PH, GATE_TONES.whiteLit, GATE_TONES.whiteShade, GATE_TONES.whiteLit, GATE_TONES.edge, false, true));
        }
        // The beam across the top, pillar to pillar.
        hit(block(box(0, 0, half + 0.3, 0.2), PH, PH + 0.35, GATE_TONES.whiteLit, GATE_TONES.whiteShade, GATE_TONES.whiteLit, GATE_TONES.edge, false, true));
        top = PH + 1.2;
    } else {
        // Arch: tall posts, and the signboard spanning the opening.
        const AH = Math.max(H + 2.2, 4.8);
        for (const u of [-half, half]) {
            hit(block(box(u, 0, 0.22, 0.22), 0, AH, GATE_TONES.pillarLit, GATE_TONES.pillarShade, GATE_TONES.pillarLit, GATE_TONES.edge, false, true));
        }
        hit(block(box(0, 0, half + 0.4, 0.12), AH - 1.1, AH, GATE_TONES.board, GATE_TONES.boardShade, GATE_TONES.board, GATE_TONES.boardShade, false, true));
        const text = String(o.sign_text || o.name || '').trim();
        if (text) {
            // The words on the board, turned to run along it as the map shows it (north up: the board
            // runs along the wall's bearing), never upside down. A marker keeps its pixel size, so it
            // hides with the other labels when zoomed out.
            let angle = (Math.atan2(-Math.cos(rot), Math.sin(rot)) * 180) / Math.PI;
            if (angle > 90) angle -= 180;
            if (angle <= -90) angle += 180;
            L.marker(up(P(0, 0), AH - 0.55), {
                icon: L.divIcon({ className: '', html: `<div class="gate-sign" style="--sign-angle:${angle.toFixed(1)}deg">${esc(text)}</div>`, iconSize: [0, 0] }),
                interactive: false, keyboard: false,
            }).addTo(into);
        }
        // The name chip well above the board, so it never covers the sign.
        top = AH + 3;
    }
    if (o.guardhouse && !boothBehind) booth();
    return up(P(0, 0), top);
}

/**
 * A gate's map chip: its name, then one word: Open or Closed (the reason and reopening time are in its
 * tooltip, the search list and the footer, so a long status never squeezes the name). Vehicle and staff
 * gates say who they are for; the editor's flat view, without a status, says the same or "Open".
 */
function gateLabelHtml(o, status) {
    const name = String(o.name || '').trim();
    const meta = o.access === 'vehicles' ? 'Vehicles only' : o.access === 'staff' ? 'Staff only'
        : status?.open === false ? 'Closed' : 'Open';
    const cls = status && !status.open ? ' is-closed' : '';
    return `<div class="bldg-label is-gate${cls}" data-rank="0" title="${esc(name)}${status ? ` · ${esc(status.label)}` : ''}">`
        + `<span class="bl-name">${esc(name)}</span><span class="bl-meta">${esc(meta)}</span></div>`;
}

/**
 * Trees, benches, sheds and gates on the map. `extrude` (the student map, like the 2.5D buildings): each
 * stands up north-up by its real height, with the trees' and sheds' shadows on the ground for `sun`.
 * Flat (the admin map): a top-down symbol. Objects behind a building (north of it, as the map is seen)
 * are drawn into `layer` under the buildings, the rest into `frontLayer` over them. `onSelect(obj)` makes
 * them clickable (the editor); `selectedId` is outlined.
 */
export function drawCampusObjects(layer, objects, { extrude = false, sun = null, buildings = [], frontLayer = null, onSelect = null, onParkingStall = null, selectedId = null, onMove = null, onTransform = null, gateStatusOf = null, labels = false, snapGateEnd = null } = {}) {
    // The selected one's frame: resize and rotate handles (or a tree's crown handle), drawn last, on top.
    const framed = onTransform && selectedId !== null ? (objects || []).find((o) => String(o.id) === String(selectedId)) : null;
    layer.clearLayers();
    frontLayer?.clearLayers();
    const placed = (objects || []).filter((o) => Number.isFinite(+o.latitude) && Number.isFinite(+o.longitude));
    // Parking lots first: painted on the ground, under the trees and the shadows.
    for (const o of placed.filter((p) => p.kind === 'parking')) {
        const lot = parkingLayout(o);
        const selected = selectedId !== null && String(o.id) === String(selectedId);
        const ground = L.polygon(lot.outline.map((p) => [p.lat, p.lng]), {
            color: selected ? '#22c55e' : '#d4d4d8', weight: selected ? 3 : 1, opacity: 0.9,
            fillColor: '#3f4047', fillOpacity: 0.92, interactive: Boolean(onSelect),
        }).addTo(layer);
        if (onSelect || onParkingStall) ground.on('click', (e) => {
            L.DomEvent.stopPropagation(e);
            if (onParkingStall?.(o, e.latlng)) return;
            onSelect?.(o);
        });
        L.polyline(lot.lines.map(([a, b]) => [[a.lat, a.lng], [b.lat, b.lng]]), { color: '#f4f4f5', weight: 1.4, opacity: 0.85, interactive: false }).addTo(layer);
        for (const car of Array.isArray(o.parking_cars) ? o.parking_cars : []) {
            const spot = lot.stallSpots.find((candidate) => candidate.index === Number(car.stall));
            if (!spot) continue;
            // Cars are shown from above on the Leaflet map. Do not fake their
            // height by shifting the roof in latitude: that tilts/distorts the
            // body and makes it look upside down. The upright height belongs to
            // the Three.js preview/follow views.
            const carHeight = 0;
            const type = PARKING_CAR_TYPES.find((candidate) => candidate.value === car.type) || PARKING_CAR_TYPES[0];
            const model = vehicleModel(type.value);
            const project = ([x, z], lift = carHeight) => {
                const direction = spot.row === 0 ? 1 : -1;
                const point = lot.at(spot.x + direction * z, spot.y - direction * x);
                return [point.lat + lift, point.lng];
            };
            const groundBody = model.topView.body.map((point) => project(point, 0));
            const roofBody = model.topView.body.map((point) => project(point));
            const body = L.polygon(roofBody, {
                color: '#17181d', weight: extrude ? 0.9 : 0.8, opacity: 1, fillColor: model.colors.paint || type.color, fillOpacity: 0.98, interactive: false,
            }).addTo(layer);
            // Paint the cabin, glass, wheels and lights from the same top-view model as 3D.
            L.polygon(model.topView.cabin.map((point) => project(point)), { color: '#111827', weight: 0.45, fillColor: model.colors.paint, fillOpacity: 0.98, interactive: false }).addTo(layer);
            for (const window of model.topView.windows) {
                L.polygon(window.map((point) => project(point)), { color: '#152131', weight: 0.35, fillColor: model.colors.glass, fillOpacity: 0.98, interactive: false }).addTo(layer);
            }
            const wheelShape = (x, z, width, length, color) => {
                // A tire is a short rounded rectangle in plan, not a detached
                // circular dot. Its long axis follows the vehicle body.
                const points = Array.from({ length: 12 }, (_, i) => {
                    const a = i * Math.PI / 6;
                    return project([x + Math.cos(a) * width / 2, z + Math.sin(a) * length / 2]);
                });
                L.polygon(points, { color, weight: 0.25, fillColor: color, fillOpacity: 1, interactive: false }).addTo(layer);
            };
            for (const wheel of model.topView.wheels) wheelShape(wheel.x, wheel.z, wheel.width, wheel.length, model.colors.rubber);
            for (const hub of model.topView.hubs) wheelShape(hub.x, hub.z, hub.width, hub.length, model.colors.alloy);
            for (const light of model.topView.headlights) wheelShape(light.x, light.z, 0.18, 0.12, model.colors.headlight);
            for (const light of model.topView.taillights) wheelShape(light.x, light.z, 0.16, 0.1, model.colors.taillight);
            // Keep the paint underneath the cabin, glass, wheels and lights so
            // the flat map follows the same visual layer order as the 3D car.
        }
        // In the lot's own pane, so a building in front of the lot covers its sign too.
        L.marker([lot.sign.lat, lot.sign.lng], { icon: PARKING_SIGN_ICON, interactive: false, keyboard: false, pane: layer.campusPane || 'markerPane' }).addTo(layer);
        if (selected && onMove) {
            const handle = L.marker([+o.latitude, +o.longitude], { icon: MOVE_HANDLE_ICON, draggable: true, zIndexOffset: 2000, keyboard: false, title: 'Drag to move' });
            handle.on('dragend', () => { const p = handle.getLatLng(); onMove(p.lat, p.lng); });
            handle.on('click', (e) => L.DomEvent.stopPropagation(e));
            handle.addTo(frontLayer || layer);
        }
    }
    // Ponds: water on the ground (under the buildings, like the lots), with fish swimming in it.
    drawPonds(layer, frontLayer, placed.filter((p) => p.kind === 'pond'), { onSelect, selectedId, onMove, onTransform });
    const list = placed.filter((o) => o.kind !== 'parking' && o.kind !== 'pond');
    // Shadows first, all on the ground layer.
    if (extrude && sun && !lowDetail()) {
        const fill = shadowColor(sun);
        const opacity = shadowOpacity(sun) * 0.85;
        for (const o of list) {
            const rings = objectShadowRings([o], sun);
            if (rings.length) L.polygon(rings.map((r) => r.map((p) => [p.lat, p.lng])), { stroke: false, fillColor: fill, fillOpacity: opacity, fillRule: 'nonzero', interactive: false }).addTo(layer);
        }
    }
    // Lowest first, so what stands taller covers it: benches, then gates, sheds, and the tree crowns over them;
    // within each, far (north) first, so nearer ones cover them.
    const RANK = { bench: 0, gate: 1, shed: 2, tree: 3 };
    const sorted = [...list].sort((a, b) => (RANK[a.kind] ?? 2) - (RANK[b.kind] ?? 2) || +b.latitude - +a.latitude);
    // In front of the buildings or behind them; a tree's crown reaches out over its width.
    const behind = (o) => {
        const point = { lat: +o.latitude, lng: +o.longitude };
        if (o.kind === 'tree' && buildings.some((building) => building.status !== 'planned'
            && pointInPolygon(point.lat, point.lng, building.polygon || []))) {
            return false;
        }

        return wallBehindBuilding(
            point,
            point,
            buildings,
            o.kind === 'tree' ? (Number(o.width_m) || 4) / 2 : 1,
            Number(o.height_m) > 0 ? Number(o.height_m) : null,
        );
    };
    const trees = list.filter((t) => t.kind === 'tree');
    for (const o of sorted) {
        const here = { lat: +o.latitude, lng: +o.longitude };
        // A bench, shed or gate under a tree's crown goes where that tree goes, so the crown always covers it.
        const under = o.kind === 'tree' ? null : trees.find((t) => Math.hypot(...toLocalMeters(+o.latitude, +o.longitude, +t.latitude, +t.longitude)) < (Number(t.width_m) || 4) / 2);
        const selected = selectedId !== null && String(o.id) === String(selectedId);
        const occludingBuilding = o.kind === 'tree'
            ? buildings.find((building) => building.status !== 'planned'
                && wallBehindBuilding(here, here, [building], (Number(o.width_m) || 4) / 2))
            : null;
        const buildingHeight = occludingBuilding ? buildingHeightM(occludingBuilding) : null;
        const tallTree = o.kind === 'tree' && buildingHeight !== null && Number(o.height_m) > buildingHeight;
        // Only the map's projected height/depth decides the pane. Selection
        // handles are drawn in front separately; the object itself must obey
        // the same occlusion as an unselected object.
        const into = frontLayer && !behind(under || o) ? frontLayer : layer;
        const hit = (shape) => {
            if (!onSelect || !shape) return;
            shape.options.interactive = true;
            shape.on('click', (e) => { L.DomEvent.stopPropagation(e); onSelect(o); });
        };
        const outline = selected ? { color: '#22c55e', weight: 3, opacity: 1 } : null;
        const liftM = (m) => (extrude ? roofLiftM(m) / 111320 : 0);
        if (o.kind === 'tree') {
            if (tallTree && frontLayer) {
                drawTree25D(layer, o, liftM, hit, null, Boolean(onSelect), { belowHeight: buildingHeight });
                drawTree25D(frontLayer, o, liftM, hit, outline, Boolean(onSelect), { aboveHeight: buildingHeight });
            } else {
                drawTree25D(into, o, liftM, hit, outline, Boolean(onSelect));
            }
        }
        else if (o.kind === 'bench') {
            const rect = objectRect(o, Number(o.width_m) || 0.5, Number(o.length_m) || 1.8);
            const seat = liftM(Number(o.height_m) || 0.45);
            if (seat) L.polygon(rect.map((p) => [p.lat, p.lng]), { stroke: false, fillColor: OBJECT_TONES.benchSide, fillOpacity: 0.9, interactive: false }).addTo(into);
            const top = L.polygon(rect.map((p) => [p.lat + seat, p.lng]), { color: outline?.color || OBJECT_TONES.benchSide, weight: outline?.weight || 0.8, fillColor: OBJECT_TONES.bench, fillOpacity: 1, interactive: Boolean(onSelect) }).addTo(into);
            hit(top);
        } else if (o.kind === 'shed') {
            const roof = shedRoof(o);
            const h = liftM(Number(o.height_m) || 2.6);
            for (const p of roof) L.polyline([[p.lat, p.lng], [p.lat + h, p.lng]], { color: OBJECT_TONES.post, weight: 2, opacity: 0.9, interactive: false }).addTo(into);
            const top = L.polygon(roof.map((p) => [p.lat + h, p.lng]), { color: outline?.color || OBJECT_TONES.shedEdge, weight: outline?.weight || 1, fillColor: OBJECT_TONES.shedRoof, fillOpacity: 0.95, interactive: Boolean(onSelect) }).addTo(into);
            // The roof's ridge along its length.
            const [a, b, c, d] = roof;
            L.polyline([[(a.lat + b.lat) / 2 + h, (a.lng + b.lng) / 2], [(c.lat + d.lat) / 2 + h, (c.lng + d.lng) / 2]], { color: OBJECT_TONES.shedEdge, weight: 1, opacity: 0.8, interactive: false }).addTo(into);
            hit(top);
        } else if (o.kind === 'gate') {
            // Its status (hours and announcements) closes the sliding gate; the editor shows it open.
            const status = gateStatusOf ? gateStatusOf(o) : null;
            const top = drawGate25D(into, o, liftM, hit, outline, { sun, closed: status?.open === false, selectable: Boolean(onSelect) });
            // Named gates get a chip like a building's: "Main Gate · Open".
            if (labels && String(o.name || '').trim()) {
                L.marker(top, {
                    icon: L.divIcon({ className: '', html: gateLabelHtml(o, status), iconSize: [0, 0] }),
                    interactive: false, keyboard: false,
                }).addTo(frontLayer || into);
            }
        }
        // The selected one gets a handle to drag it somewhere else (tapping the map also moves it).
        if (selected && onMove) {
            const handle = L.marker([here.lat, here.lng], { icon: MOVE_HANDLE_ICON, draggable: true, zIndexOffset: 2000, keyboard: false, title: 'Drag to move' });
            handle.on('dragend', () => { const p = handle.getLatLng(); onMove(p.lat, p.lng); });
            handle.on('click', (e) => L.DomEvent.stopPropagation(e));
            handle.addTo(frontLayer || layer);
        }
    }
    if (framed && framed.kind !== 'gate' && framed.kind !== 'pond') drawTransformFrame(frontLayer || layer, framed, onTransform);
    if (framed && framed.kind === 'gate' && snapGateEnd) drawGatePillarHandles(frontLayer || layer, framed, onTransform, snapGateEnd);
}

/**
 * The transform frame of the selected tree, bench, shed or parking lot, like a design tool's: an outline,
 * round corner handles and edge bars to resize (the opposite side stays put), and a round rotate handle
 * behind it; a tree gets one handle on its crown's edge for the crown width. While a handle is dragged a
 * dashed outline shows the result; it is applied (onTransform(patch)) when the handle is let go.
 */
function drawTransformFrame(into, o, onTransform) {
    const ll = (p) => [p.lat, p.lng];
    const ghost = L.polygon([[0, 0]], { color: '#22c55e', weight: 2, dashArray: '6 5', fill: false, opacity: 0, interactive: false }).addTo(into);
    const handle = (at, icon, title, onDrag, onDrop) => {
        const m = L.marker(ll(at), { icon, draggable: true, zIndexOffset: 2100, keyboard: false, title });
        m.on('drag', () => { const p = m.getLatLng(); ghost.setLatLngs(onDrag(p.lat, p.lng)); ghost.setStyle({ opacity: 1 }); });
        m.on('dragend', () => { const p = m.getLatLng(); onDrop(p.lat, p.lng); });
        m.on('click', (e) => L.DomEvent.stopPropagation(e));
        return m.addTo(into);
    };
    const { w, l } = objectSize(o);
    if (o.kind === 'tree') {
        // A tree: a square round its crown. Corners and edges widen the crown from the trunk (which stays
        // put), the round arrow turns it, and the up-down handle above sets its height.
        const square = (width) => objectRect(o, width, width).map(ll);
        L.polygon(square(w), { color: '#22c55e', weight: 1.5, fill: false, interactive: false }).addTo(into);
        for (const { sx, sy } of RESIZE_HANDLES) {
            const corner = sx !== 0 && sy !== 0;
            const icon = corner ? FRAME_CORNER_ICON : frameEdgeIcon((Number(o.rotation_deg) || 0) + (sy !== 0 ? 90 : 0));
            handle(fromObjectFrame(o, (sx * w) / 2, (sy * w) / 2), icon, 'Drag to change the crown width',
                (lat, lng) => square(crownFromFrame(o, lat, lng)), (lat, lng) => onTransform({ width_m: crownFromFrame(o, lat, lng) }));
        }
        const knob = rotateHandleAt(o);
        L.polyline([ll(fromObjectFrame(o, 0, -w / 2)), ll(knob)], { color: '#22c55e', weight: 1.5, interactive: false }).addTo(into);
        handle(knob, FRAME_ROTATE_ICON, 'Drag to turn the tree',
            (lat, lng) => objectRect({ ...o, rotation_deg: rotateTo(o, lat, lng) }, w, w).map(ll), (lat, lng) => onTransform({ rotation_deg: rotateTo(o, lat, lng) }));
        const top = heightHandleAt(o);
        L.polyline([[+o.latitude, +o.longitude], ll(top)], { color: '#22c55e', weight: 1, dashArray: '2 4', interactive: false }).addTo(into);
        handle(top, FRAME_HEIGHT_ICON, 'Drag up or down to change the height',
            (lat) => [[+o.latitude, +o.longitude], [lat, +o.longitude]], (lat, lng) => onTransform({ height_m: heightTo(o, lat, lng) }));
        return;
    }
    L.polygon(objectRect(o, w, l).map(ll), { color: '#22c55e', weight: 1.5, fill: false, interactive: false }).addTo(into);
    const rectOf = (patch) => { const n = { ...o, ...patch }; return objectRect(n, objectSize(n).w, objectSize(n).l).map(ll); };
    for (const { sx, sy } of RESIZE_HANDLES) {
        const corner = sx !== 0 && sy !== 0;
        // An edge bar lies along its edge: across the facing on the front and back, along it on the sides.
        const icon = corner ? FRAME_CORNER_ICON : frameEdgeIcon((Number(o.rotation_deg) || 0) + (sy !== 0 ? 90 : 0));
        handle(fromObjectFrame(o, (sx * w) / 2, (sy * l) / 2), icon, corner ? 'Drag to resize' : 'Drag to stretch this side',
            (lat, lng) => rectOf(resizeFrom(o, sx, sy, lat, lng)), (lat, lng) => onTransform(resizeFrom(o, sx, sy, lat, lng)));
    }
    // The rotate handle, joined to the back edge by a short line.
    const knob = rotateHandleAt(o);
    L.polyline([ll(fromObjectFrame(o, 0, -l / 2)), ll(knob)], { color: '#22c55e', weight: 1.5, interactive: false }).addTo(into);
    handle(knob, FRAME_ROTATE_ICON, 'Drag to rotate',
        (lat, lng) => rectOf({ rotation_deg: rotateTo(o, lat, lng) }), (lat, lng) => onTransform({ rotation_deg: rotateTo(o, lat, lng) }));
}

const FRAME_CORNER_ICON = L.divIcon({
    className: '',
    html: '<div style="width:14px;height:14px;border-radius:50%;background:#fff;border:2px solid #22c55e;box-shadow:0 1px 4px rgba(0,0,0,0.45);cursor:nwse-resize"></div>',
    iconSize: [14, 14],
    iconAnchor: [7, 7],
});
/** An edge bar, turned to lie along its edge (bearing of the edge, degrees). */
const frameEdgeIcon = (bearing) => L.divIcon({
    className: '',
    html: `<div style="width:18px;height:18px;display:flex;align-items:center;justify-content:center;transform:rotate(${Math.round(bearing) - 90}deg)">`
        + '<div style="width:16px;height:6px;border-radius:3px;background:#fff;border:2px solid #22c55e;box-shadow:0 1px 4px rgba(0,0,0,0.45)"></div></div>',
    iconSize: [18, 18],
    iconAnchor: [9, 9],
});
// The height handle: an up-down arrow in a pill, above the tree's crown.
const FRAME_HEIGHT_ICON = L.divIcon({
    className: '',
    html: '<div style="width:24px;height:30px;border-radius:12px;background:#fff;border:2px solid #22c55e;box-shadow:0 2px 6px rgba(0,0,0,0.45);display:flex;align-items:center;justify-content:center;cursor:ns-resize" role="img" aria-label="Height">'
        + '<svg width="14" height="20" viewBox="0 0 14 20" fill="none" stroke="#15803d" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
        + '<path d="M7 2v16M3 6l4-4 4 4M3 14l4 4 4-4"/></svg></div>',
    iconSize: [24, 30],
    iconAnchor: [12, 15],
});
const FRAME_ROTATE_ICON = L.divIcon({
    className: '',
    html: '<div style="width:28px;height:28px;border-radius:50%;background:#22c55e;border:2px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,0.45);display:flex;align-items:center;justify-content:center;cursor:grab" role="img" aria-label="Rotate">'
        + '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
        + '<path d="M20 12a8 8 0 1 1-2.34-5.66"/><path d="M20 4v5h-5"/></svg></div>',
    iconSize: [28, 28],
    iconAnchor: [14, 14],
});

// The parking lot's sign: a blue square with a white P, as on road signs.
const PARKING_SIGN_ICON = L.divIcon({
    className: '',
    html: '<div style="width:20px;height:20px;border-radius:4px;background:#1d4ed8;border:2px solid #fff;color:#fff;font:700 13px/16px system-ui,sans-serif;text-align:center;box-shadow:0 1px 4px rgba(0,0,0,0.4)" role="img" aria-label="Parking">P</div>',
    iconSize: [20, 20],
    iconAnchor: [10, 10],
});

// A round green grip with four arrows, on the selected campus object's base point.
// A gate's pillar as a handle: a stone square with a green edge, dragged to set where the opening ends.
const PILLAR_HANDLE_ICON = L.divIcon({
    className: '',
    html: '<div style="width:22px;height:22px;border-radius:4px;background:#f6f1e6;border:3px solid #22c55e;box-shadow:0 2px 6px rgba(0,0,0,0.45);cursor:grab" role="img" aria-label="Drag this pillar"></div>',
    iconSize: [22, 22],
    iconAnchor: [11, 11],
});

/**
 * The selected gate's two pillars as handles: drag one and the opening runs from the other pillar to
 * where it is dropped, snapped onto a wall or a wall's loose end (snapGateEnd), so a gate can span the
 * gap between two walls. A dashed line shows the opening while dragging; onTransform gets the new
 * centre, width and facing when it is let go.
 */
function drawGatePillarHandles(into, gate, onTransform, snapGateEnd) {
    const ends = gateEnds(gate);
    const ghost = L.polyline([], { color: '#22c55e', weight: 3, dashArray: '6 5', opacity: 0, interactive: false }).addTo(into);
    ends.forEach((end, i) => {
        const other = ends[1 - i];
        const m = L.marker([end.lat, end.lng], { icon: PILLAR_HANDLE_ICON, draggable: true, zIndexOffset: 2100, keyboard: false, title: 'Drag this pillar onto a wall' });
        m.on('drag', () => {
            const p = m.getLatLng();
            const s = snapGateEnd(p.lat, p.lng);
            ghost.setLatLngs([[other.lat, other.lng], [s.lat, s.lng]]);
            ghost.setStyle({ opacity: 1 });
        });
        m.on('dragend', () => {
            const p = m.getLatLng();
            const s = snapGateEnd(p.lat, p.lng);
            onTransform(i === 0 ? gateFromEnds(s, other) : gateFromEnds(other, s));
        });
        m.on('click', (e) => L.DomEvent.stopPropagation(e));
        m.addTo(into);
    });
}

const MOVE_HANDLE_ICON = L.divIcon({
    className: '',
    html: '<div style="width:34px;height:34px;border-radius:50%;background:#22c55e;border:2px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,0.45);display:flex;align-items:center;justify-content:center;cursor:grab" role="img" aria-label="Drag to move">'
        + '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
        + '<path d="M12 2v20M2 12h20M12 2l-3 3M12 2l3 3M12 22l-3-3M12 22l3-3M2 12l3-3M2 12l3 3M22 12l-3-3M22 12l-3 3"/></svg></div>',
    iconSize: [34, 34],
    iconAnchor: [17, 17],
});

/** One tree: the trunk standing up to the crown, then the crown's puffs (or a palm's fronds), lit from above. */
function drawTree25D(into, o, liftM, hit, outline, interactive, { belowHeight = null, aboveHeight = null } = {}) {
    if (lowDetail()) {
        // Low detail: a trunk line and one round crown at its height, instead of a crown of many puffs.
        if (aboveHeight !== null) return;
        const h = Number(o.height_m) || 6;
        const top = [+o.latitude + liftM(h * 0.65), +o.longitude];
        L.polyline([[+o.latitude, +o.longitude], top], { color: OBJECT_TONES.trunk, weight: 2, interactive: false }).addTo(into);
        hit(L.circle(top, {
            radius: (Number(o.width_m) || 4) / 2, color: outline?.color || '#2f5d24', weight: outline?.weight || 1,
            fillColor: TREE_GREENS[0], fillOpacity: 0.95, interactive,
        }).addTo(into));
        return;
    }
    const visual = treeVisualParts(o);
    const m = visual.model;
    const rand = seededRandom((Number(o.seed) || 1) + 3);
    const green = TREE_GREENS[Math.floor(rand() * TREE_GREENS.length)];
    const base = { lat: +o.latitude, lng: +o.longitude };
    const k = Math.cos((base.lat * Math.PI) / 180) * 111320;
    const off = (e, n, u = 0) => [base.lat + n / 111320 + liftM(u), base.lng + e / k];
    const visible = (low, high) => {
        const centre = (low + high) / 2;
        if (belowHeight !== null && aboveHeight === null) return centre <= belowHeight;
        if (aboveHeight !== null) return centre >= aboveHeight;
        return true;
    };
    // Trunk: a thin upright band from the ground to where the crown starts.
    const tr = m.trunkR;
    const topU = trunkTopM(m);
    if (m.stems.length) {
        // A banana plant: its clumped stems, yellow-green.
        for (const s of m.stems) {
            if (!visible(0, s.h)) continue;
            L.polygon([off(s.e - s.r, s.n, 0), off(s.e + s.r, s.n, 0), off(s.te + s.r * 0.75, s.tn, s.h), off(s.te - s.r * 0.75, s.tn, s.h)], {
                color: '#6f7a2e', weight: 0.6, fillColor: '#a9b356', fillOpacity: 1, interactive: false,
            }).addTo(into);
        }
    } else if (visible(0, topU)) {
        L.polygon([off(-tr, 0, 0), off(tr, 0, 0), off(m.lean.e + tr * 0.7, m.lean.n, topU), off(m.lean.e - tr * 0.7, m.lean.n, topU)], {
            stroke: false, fillColor: OBJECT_TONES.trunk, fillOpacity: 1, interactive: false,
        }).addTo(into);
    }
    // A shade tree's limbs, from the top of the trunk out to its clumps (drawn first: the leaves cover their ends).
    for (const l of m.limbs) {
        if (!visible(l.u - tr, l.u + tr)) continue;
        const len = Math.hypot(l.e, l.n) || 1;
        const pe = -l.n / len;
        const pn = l.e / len;
        const w0 = tr * 0.6;
        const w1 = tr * 0.22;
        L.polygon([
            off(m.lean.e + pe * w0, m.lean.n + pn * w0, m.trunkH), off(m.lean.e - pe * w0, m.lean.n - pn * w0, m.trunkH),
            off(l.e - pe * w1, l.n - pn * w1, l.u), off(l.e + pe * w1, l.n + pn * w1, l.u),
        ], { stroke: false, fillColor: OBJECT_TONES.trunk, fillOpacity: 1, interactive: false }).addTo(into);
    }
    if (m.fronds.length) {
        let lastFrond = null;
        // Back leaves (north) first, so the near ones cover them.
        for (const f of [...m.fronds].sort((p, q) => Math.cos((q.dir * Math.PI) / 180) - Math.cos((p.dir * Math.PI) / 180))) {
            const a = (f.dir * Math.PI) / 180;
            if (!visible(f.h ?? m.trunkH, (f.h ?? m.trunkH) + f.len)) continue;
            if (f.wide) {
                // A banana leaf: a long paddle from its stem's top, rising or drooping towards its tip.
                const oe = f.e ?? m.lean.e;
                const on = f.n ?? m.lean.n;
                const oh = f.h ?? m.trunkH;
                const at = (t, side) => off(
                    oe + Math.sin(a) * f.len * t + Math.cos(a) * side,
                    on + Math.cos(a) * f.len * t - Math.sin(a) * side,
                    oh + 0.15 - f.droop * f.len * t * t,
                );
                const hw = f.wide / 2;
                const leaf = L.polygon([at(0.05, 0), at(0.22, hw * 0.8), at(0.55, hw), at(0.88, hw * 0.65), at(1, 0), at(0.88, -hw * 0.65), at(0.55, -hw), at(0.22, -hw * 0.8)], {
                    color: '#3f7a2a', weight: 0.6, fillColor: f.droop > 0.3 ? '#6aa63d' : '#86c04f', fillOpacity: 1, interactive,
                }).addTo(into);
                // The midrib, a lighter line down the leaf.
                L.polyline([at(0.05, 0), at(1, 0)], { color: '#c7e39a', weight: 0.8, opacity: 0.8, interactive: false }).addTo(into);
                hit(leaf);
                lastFrond = leaf;
                continue;
            }
            const w = 0.35;
            const tip = off(m.lean.e + Math.sin(a) * f.len, m.lean.n + Math.cos(a) * f.len, m.trunkH - f.droop * f.len);
            const side = (s) => off(m.lean.e + Math.sin(a) * f.len * 0.45 + Math.cos(a) * w * s, m.lean.n + Math.cos(a) * f.len * 0.45 - Math.sin(a) * w * s, m.trunkH + 0.2);
            lastFrond = L.polygon([off(m.lean.e, m.lean.n, m.trunkH + 0.2), side(1), tip, side(-1)], { color: '#2f5f2c', weight: 0.6, fillColor: green, fillOpacity: 1, interactive }).addTo(into);
            hit(lastFrond);
        }
        if (outline) L.polygon(crownFootprint(o).map((p) => [p.lat + liftM(m.trunkH), p.lng]), { ...outline, fill: false, interactive: false }).addTo(into);
        return;
    }
    // Crown: back puffs first (north, low), front ones last; each a disc with a lighter top-left highlight.
    const puffs = [...visual.puffs].sort((p, q) => q.n - p.n || p.u - q.u);
    const disc = (cx, cn, u, r, sides = 14) => Array.from({ length: sides }, (_, i) => {
        const t = (i / sides) * Math.PI * 2;
        return off(cx + Math.sin(t) * r, cn + Math.cos(t) * r * 0.92, u);
    });
    for (const p of puffs) {
        if (!visible(p.u - p.r, p.u + p.r)) continue;
        const puff = L.polygon(disc(p.e, p.n, p.u, p.r), { color: '#2b5a28', weight: 0.7, opacity: 0.9, fillColor: green, fillOpacity: 1, interactive }).addTo(into);
        hit(puff);
        L.polygon(disc(p.e - p.r * 0.25, p.n + p.r * 0.2, p.u + p.r * 0.3, p.r * 0.5, 10), { stroke: false, fillColor: '#6aa85a', fillOpacity: 0.55, interactive: false }).addTo(into);
    }
    if (outline) {
        const top = (m.crownBase + m.crownTop) / 2;
        L.polygon(crownFootprint(o).map((p) => [p.lat + liftM(top), p.lng]), { ...outline, fill: false, interactive: false }).addTo(into);
    }
}

// ── Route direction: chevrons along the route and the arrow at your position ─────
/** A small white chevron on the route line, pointing along `bearing`. */
export function chevronIcon(bearing) {
    return L.divIcon({
        className: '',
        html: `<div style="width:14px;height:14px;transform:rotate(${Math.round(bearing)}deg)">`
            + '<svg viewBox="0 0 14 14" width="14" height="14" aria-hidden="true"><path d="M3 9.5 7 4.5l4 5" fill="none" stroke="#ffffff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg></div>',
        iconSize: [14, 14],
        iconAnchor: [7, 7],
    });
}

/**
 * The large raised arrow at your position, pointing along `bearing`: a blue arrow with a darker copy
 * offset straight down on screen (its side, like a 3D marker lying on the map) and a soft shadow.
 */
export function directionArrowIcon(bearing) {
    const arrow = (fill, stroke) => `<path d="M24 1 35 46 24 38 13 46Z" fill="${fill}" stroke="${stroke}" stroke-width="2.5" stroke-linejoin="round"/>`;
    // `--dir` on .route-dir-arrow turns it live without rebuilding the icon (the 2D map: where you face).
    const rotDeg = `${Math.round(bearing)}deg`;
    return L.divIcon({
        className: '',
        html: '<div class="route-dir-arrow" style="position:relative;width:48px;height:48px;filter:drop-shadow(0 3px 4px rgba(0,0,0,0.45))" role="img" aria-label="Walk this way">'
            + `<svg viewBox="0 0 48 48" width="48" height="48" style="position:absolute;inset:0;transform:translateY(4px) rotate(var(--dir, ${rotDeg}))" aria-hidden="true">${arrow('#0b3d91', '#0b3d91')}</svg>`
            + `<svg viewBox="0 0 48 48" width="48" height="48" style="position:absolute;inset:0;transform:rotate(var(--dir, ${rotDeg}))" aria-hidden="true">${arrow('#3d8bff', '#ffffff')}</svg>`
            + '</div>',
        iconSize: [48, 48],
        iconAnchor: [24, 24],
    });
}

/**
 * Draw the chevrons along each route line and the raised arrow at its start into `layer`.
 * `lines`: arrays of [lat, lng] (the route on the floor shown). The arrow goes on the first line's start.
 */
export function drawRouteDirection(layer, lines, { everyM = 14, userArrow = true } = {}) {
    for (const line of lines || []) {
        for (const a of arrowsAlong(line, everyM)) {
            L.marker([a.lat, a.lng], { icon: chevronIcon(a.bearing), interactive: false, keyboard: false, zIndexOffset: 300 }).addTo(layer);
        }
    }
    const first = (lines || [])[0];
    const bearing = userArrow ? startBearing(first) : null;
    if (bearing !== null) {
        L.marker(first[0], { icon: directionArrowIcon(bearing), interactive: false, keyboard: false, zIndexOffset: 1200 }).addTo(layer);
    }
}
