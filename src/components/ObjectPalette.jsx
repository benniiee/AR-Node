import React from 'react';
import { ActionBar, Sheet, Segmented } from './MapControls';
import { OBJECT_KINDS, TREE_FORMS, PARKING_CAR_TYPES, GATE_ACCESS, GATE_STYLES, kindLabel, newSeed, parkingCarLabel, parkingLayout } from '../campusObjects';
import HoursEditor from './HoursEditor';
import { ObjectPreview3D } from './Lazy3D';

/** A number field in metres (or degrees), clamped on blur by the server's limits. */
function NumberField({ id, label, value, onChange, step = 0.1, min = 0.2, max = 40, unit = 'm', hint = null }) {
    return (
        <div className="ui-field">
            <label className="ui-label" htmlFor={id}>{label}</label>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <input
                    id={id} className="ui-input" type="number" inputMode="decimal" step={step} min={min} max={max}
                    value={value ?? ''} onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))}
                    style={{ maxWidth: 120 }}
                />
                <span className="ui-hint" style={{ margin: 0 }}>{unit}</span>
            </div>
            {hint && <span className="ui-hint">{hint}</span>}
        </div>
    );
}

/**
 * Campus objects tool (admin): pick what to place (tree, bench, shed, gate) and tap the map, like placing
 * buildings in a city-builder game. A placed object, when tapped, opens here to change its size and look;
 * dragging its green handle or tapping the map moves it.
 */
const BAR_CSS = `
    .obj-bar { display: flex; flex-direction: column; gap: 8px; flex: 1 1 100%; min-width: 0; }
    .obj-bar .seg { width: 100%; }
    .obj-bar-actions { display: flex; gap: 8px; }
    .obj-bar-actions > .ui-btn { flex: 1 1 0; min-width: 0; min-height: 44px; padding: 0 8px; font-size: 13px; }
`;

export default function ObjectPalette({
    count, placeKind, onPlaceKind, selected, onChange, onSave, onDelete, onDeselect, onDone, saving = false, note = null, campus = null,
    // Placed since the tool opened: Undo takes the last one off, Cancel all of them (and closes the tool).
    placedCount = 0, onUndo = null, onCancel = null, parkingCarType = null, onSelectParkingCar = null,
    // A pond is drawn point by point: how many so far, take the last one back, save it.
    pondPointCount = 0, onUndoPondPoint = null, onFinishPond = null,
}) {
    if (!selected) {
        return (
            <ActionBar
                title={`Place objects (${count} on the map)`}
                hint={note || (placeKind === 'pond'
                    ? `Tap round the water's edge, point by point (${pondPointCount} so far, at least 3). Finish pond saves it; routes go round it.`
                    : `Tap the map to place a ${kindLabel(placeKind).toLowerCase()}${placeKind === 'gate' ? ' on a wall (it snaps onto the nearest one and opens it)' : ''}. Tap a placed one to change it.`)}
            >
                <style>{BAR_CSS}</style>
                <div className="obj-bar">
                    <Segmented label="What to place" value={placeKind} onChange={onPlaceKind} options={OBJECT_KINDS.map((k) => ({ value: k.value, label: k.label }))} />
                    {placeKind === 'pond' && (
                        <div className="obj-bar-actions">
                            <button className="ui-btn ui-btn-secondary" onClick={onUndoPondPoint} disabled={!pondPointCount}>Undo point</button>
                            <button className="ui-btn ui-btn-primary" onClick={onFinishPond} disabled={pondPointCount < 3}>Finish pond</button>
                        </div>
                    )}
                    <div className="obj-bar-actions">
                        <button className="ui-btn ui-btn-secondary" onClick={onUndo} disabled={!placedCount} title="Take the last one you placed off the map">Undo</button>
                        <button className="ui-btn ui-btn-secondary" onClick={onCancel} title="Take everything you placed off the map and close">
                            {placedCount ? `Cancel (${placedCount})` : 'Cancel'}
                        </button>
                        <button className="ui-btn ui-btn-primary" onClick={onDone}>Done</button>
                    </div>
                </div>
            </ActionBar>
        );
    }
    const set = (field) => (v) => onChange({ [field]: v });
    const kind = selected.kind;
    const cars = Array.isArray(selected.parking_cars) ? selected.parking_cars : [];
    const removeCar = (index) => onChange({ parking_cars: cars.filter((_, i) => i !== index) });
    return (
        <Sheet
            title={kindLabel(kind)}
            subtitle={note || (kind === 'gate'
                ? 'Drag a pillar to where the opening starts or ends: it snaps onto a wall, or onto the end of one, so a gate can join two walls. The round handle moves the whole gate. Save keeps it.'
                : kind === 'tree'
                    ? 'On the map: drag the middle to move it, a corner or edge to widen the crown, the round arrow to turn it, the up-down handle for its height. Save keeps it.'
                : kind === 'parking'
                    ? 'Choose a car model, then tap an empty marked stall on the map. Save keeps it.'
                : kind === 'pond'
                    ? 'On the map: drag a corner to reshape the water, the round handle to move the whole pond. Routes go round it. Save keeps it.'
                    : 'On the map: drag the middle to move it, a corner or edge to resize, the round arrow to rotate. Save keeps it.')}
            onClose={onDeselect}
            footer={(
                <div className="mt-sheet-foot">
                    <button className="ui-btn ui-btn-primary" onClick={onSave} disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>
                    <button className="ui-btn ui-btn-secondary" onClick={onDeselect} disabled={saving}>Cancel</button>
                    <button className="ui-btn ui-btn-danger" onClick={onDelete} disabled={saving}>Remove</button>
                </div>
            )}
        >
            {campus && (
                <ObjectPreview3D
                    object={selected} objects={campus.objects} buildings={campus.buildings}
                    pathways={campus.pathways} bridges={campus.bridges} height={230}
                />
            )}
            {kind === 'tree' && (
                <>
                    <div className="ui-field">
                        <label className="ui-label" htmlFor="obj-form">Shape</label>
                        <select id="obj-form" className="ui-input" value={selected.form || 'round'} onChange={(e) => onChange({ form: e.target.value })}>
                            {TREE_FORMS.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}
                        </select>
                    </div>
                    <NumberField id="obj-h" label="Height" value={selected.height_m} onChange={set('height_m')} step={0.5} />
                    <NumberField id="obj-w" label="Crown width" value={selected.width_m} onChange={set('width_m')} step={0.5} />
                    <button className="ui-btn ui-btn-secondary" onClick={() => onChange({ seed: newSeed() })}>New look (same size)</button>
                    <p className="ui-hint" style={{ margin: 0 }}>Each look is kept: the tree stays the same on every phone. Its shade counts for routes on hot days.</p>
                </>
            )}
            {kind === 'bench' && (
                <>
                    <NumberField id="obj-l" label="Length" value={selected.length_m} onChange={set('length_m')} />
                    <NumberField id="obj-r" label="Facing" value={selected.rotation_deg} onChange={set('rotation_deg')} step={5} min={0} max={360} unit="°" />
                </>
            )}
            {kind === 'shed' && (
                <>
                    <NumberField id="obj-w" label="Width" value={selected.width_m} onChange={set('width_m')} />
                    <NumberField id="obj-l" label="Length" value={selected.length_m} onChange={set('length_m')} />
                    <NumberField id="obj-h" label="Roof height" value={selected.height_m} onChange={set('height_m')} />
                    <NumberField id="obj-r" label="Facing" value={selected.rotation_deg} onChange={set('rotation_deg')} step={5} min={0} max={360} unit="°" />
                </>
            )}
            {kind === 'parking' && (
                <>
                    <NumberField id="obj-w" label="Width" value={selected.width_m} onChange={set('width_m')} step={0.5} max={100} hint="16 m or wider: two rows of stalls facing a driveway." />
                    <NumberField id="obj-l" label="Length" value={selected.length_m} onChange={set('length_m')} step={0.5} max={100} />
                    <NumberField id="obj-r" label="Facing (along the stall rows)" value={selected.rotation_deg} onChange={set('rotation_deg')} step={5} min={0} max={360} unit="°" />
                    <div className="ui-field">
                        <span className="ui-label">Cars in marked stalls</span>
                        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                            {PARKING_CAR_TYPES.map((car) => (
                                <button
                                    key={car.value} type="button"
                                    className={`ui-btn ${parkingCarType === car.value ? 'ui-btn-primary' : 'ui-btn-secondary'}`}
                                    onClick={() => onSelectParkingCar?.(car.value)}
                                    disabled={cars.length >= parkingLayout(selected).stalls}
                                >
                                    {parkingCarType === car.value ? 'Selected · ' : '+ '}{car.label}
                                </button>
                            ))}
                        </div>
                        {cars.length > 0 && (
                            <div style={{ display: 'grid', gap: 6, marginTop: 8 }}>
                                {cars.map((car, index) => (
                                    <div key={`${car.stall}-${index}`} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                                        <span className="ui-hint" style={{ margin: 0 }}>Stall {Number(car.stall) + 1} · {parkingCarLabel(car.type)}</span>
                                        <button type="button" className="ui-btn ui-btn-danger" onClick={() => removeCar(index)}>Remove</button>
                                    </div>
                                ))}
                            </div>
                        )}
                        <span className="ui-hint">
                            {parkingCarType
                                ? 'Car selected. Tap an empty marked stall on the map to place it.'
                                : 'Choose a model first, then tap the exact marked stall where it should go.'}
                        </span>
                    </div>
                    <p className="ui-hint" style={{ margin: 0 }}>Stalls are 2.5 m wide and 5 m deep. Shown with a P sign on the map; routes cross it like open ground.</p>
                </>
            )}
            {kind === 'gate' && (
                <>
                    {/* A gate is a campus entrance: named, searchable, with hours that close it to routing. */}
                    <div className="ui-field">
                        <label className="ui-label" htmlFor="obj-name">Name</label>
                        <input
                            id="obj-name" className="ui-input" maxLength={80} placeholder="e.g. Main Gate"
                            value={selected.name || ''} onChange={(e) => onChange({ name: e.target.value })}
                        />
                        <span className="ui-hint">Shown on the map and in search. Leave empty for an unnamed opening.</span>
                    </div>
                    <div className="ui-field">
                        <span className="ui-label">Style</span>
                        <Segmented
                            label="Gate style"
                            value={selected.style || 'plain'}
                            onChange={(v) => onChange({ style: v })}
                            options={GATE_STYLES.map((st) => ({ value: st.value, label: st.label }))}
                        />
                        <span className="ui-hint">{GATE_STYLES.find((st) => st.value === (selected.style || 'plain'))?.hint}</span>
                    </div>
                    {selected.style === 'arch' && (
                        <div className="ui-field">
                            <label className="ui-label" htmlFor="obj-sign">Words on the sign</label>
                            <input
                                id="obj-sign" className="ui-input" maxLength={60} placeholder="e.g. WESTERN MINDANAO STATE UNIVERSITY"
                                value={selected.sign_text || ''} onChange={(e) => onChange({ sign_text: e.target.value })}
                            />
                            <span className="ui-hint">Leave empty to show the gate's name.</span>
                        </div>
                    )}
                    <div className="ui-field">
                        <label className="ui-label" htmlFor="obj-access">Who it is for</label>
                        <select id="obj-access" className="ui-input" value={selected.access || 'everyone'} onChange={(e) => onChange({ access: e.target.value })}>
                            {GATE_ACCESS.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}
                        </select>
                        <span className="ui-hint">Routes on foot use only gates for everyone.</span>
                    </div>
                    <div className="ui-field">
                        <span className="ui-label">Opening hours</span>
                        <HoursEditor
                            idPrefix="gate-hours" value={selected.opening_hours ?? null}
                            onChange={(h) => onChange({ opening_hours: h })}
                            offHint="Leave off if the gate never closes. Outside its hours, routes use another gate."
                        />
                    </div>
                    <label className="ui-check" style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 44 }}>
                        <input type="checkbox" checked={Boolean(selected.guardhouse)} onChange={(e) => onChange({ guardhouse: e.target.checked })} />
                        <span>Guard house beside it</span>
                    </label>
                    <NumberField id="obj-w" label="Opening width" value={selected.width_m} onChange={set('width_m')} />
                    <NumberField id="obj-h" label="Pillar height" value={selected.height_m} onChange={set('height_m')} />
                    <NumberField id="obj-r" label="Facing (along the wall)" value={selected.rotation_deg} onChange={set('rotation_deg')} step={5} min={0} max={360} unit="°" />
                    <p className="ui-hint" style={{ margin: 0 }}>Routes pass through the wall here while it is open. Moving it snaps it onto the nearest wall. Turn it 180° to put the guard house on the other side.</p>
                </>
            )}
        </Sheet>
    );
}
