// Shared, actual polygonal vehicle meshes. Coordinates: x = across, y = up, z = forward (metres).
// The Leaflet maps project these same faces; the orbit/follow scenes build Three.js meshes from them.
export const VEHICLE_SPECS = {
    sedan: { length: 4.35, width: 1.78, height: 1.43, wheel: 0.31, axle: 1.34, front: 0.85, rear: -1.02, roofFront: 0.35, roofRear: -0.64 },
    suv: { length: 4.55, width: 1.88, height: 1.78, wheel: 0.36, axle: 1.43, front: 1.06, rear: -1.85, roofFront: 0.54, roofRear: -1.56 },
    pickup: { length: 4.7, width: 1.87, height: 1.74, wheel: 0.35, axle: 1.48, front: 1.05, rear: -0.72, roofFront: 0.62, roofRear: -0.56 },
    van: { length: 4.6, width: 1.89, height: 1.98, wheel: 0.34, axle: 1.43, front: 1.52, rear: -2.02, roofFront: 1.09, roofRear: -1.83 },
    hatchback: { length: 3.85, width: 1.73, height: 1.49, wheel: 0.3, axle: 1.18, front: 0.8, rear: -1.53, roofFront: 0.29, roofRear: -1.13 },
};

const PAINT = { sedan: '#326dd1', suv: '#b94048', pickup: '#d68b36', van: '#dedfd9', hatchback: '#42916a' };
const cache = new Map();

/** Faces have outward winding and semantic materials, usable by either renderer without WebGL. */
export function vehicleModel(type = 'sedan') {
    if (!VEHICLE_SPECS[type]) type = 'sedan';
    if (cache.has(type)) return cache.get(type);
    const s = VEHICLE_SPECS[type];
    const faces = [];
    const palette = { paint: PAINT[type], glass: '#273f52', rubber: '#191c22', alloy: '#aeb9c5', chrome: '#d6dce0', headlight: '#fff3ce', taillight: '#d62135', bed: '#363b41' };
    const face = (vertices, material) => faces.push({ vertices, material, color: palette[material] });
    const quad = (a, b, c, d, material) => face([a, b, c, d], material);
    const box = (x0, x1, y0, y1, z0, z1, material) => {
        quad([x0,y1,z0], [x0,y1,z1], [x1,y1,z1], [x1,y1,z0], material);
        quad([x0,y0,z0], [x1,y0,z0], [x1,y0,z1], [x0,y0,z1], material);
        quad([x1,y0,z0], [x1,y1,z0], [x1,y1,z1], [x1,y0,z1], material);
        quad([x0,y0,z1], [x0,y1,z1], [x0,y1,z0], [x0,y0,z0], material);
        quad([x0,y0,z1], [x1,y0,z1], [x1,y1,z1], [x0,y1,z1], material);
        quad([x1,y0,z0], [x0,y0,z0], [x0,y1,z0], [x1,y1,z0], material);
    };
    // Chamfered cross sections along the coachwork: rounded nose/tail, shoulder and rocker panels.
    const belt = type === 'van' ? 1.02 : type === 'suv' || type === 'pickup' ? 0.99 : 0.85;
    const half = s.width / 2;
    const end = s.length / 2;
    const sections = [
        [-end, half * 0.87, 0.37, belt - 0.15],
        [-end + 0.2, half, 0.28, belt - 0.03],
        [s.rear, half, 0.27, belt],
        [s.front, half, 0.27, belt],
        [end - 0.2, half * 0.97, 0.3, belt - 0.07],
        [end, half * 0.82, 0.4, belt - 0.2],
    ];
    const rings = sections.map(([z, w, lo, hi]) => [
        [-w * 0.86,lo,z], [w * 0.86,lo,z], [w,lo + 0.12,z], [w,hi - 0.1,z],
        [w * 0.88,hi,z], [-w * 0.88,hi,z], [-w,hi - 0.1,z], [-w,lo + 0.12,z],
    ]);
    for (let i = 1; i < rings.length; i += 1) {
        for (let j = 0; j < 8; j += 1) quad(rings[i-1][j], rings[i-1][(j+1)%8], rings[i][(j+1)%8], rings[i][j], 'paint');
    }
    face([...rings[0]].reverse(), 'paint');
    face(rings.at(-1), 'paint');

    // Tapered roof and sloped A/C pillars (not a cabin box), with inset glass on the actual surfaces.
    const roofHalf = half * 0.77;
    const baseHalf = half * 0.9;
    const baseY = belt - 0.005;
    const roofY = s.height;
    const leftRear = [-baseHalf,baseY,s.rear];
    const rightRear = [baseHalf,baseY,s.rear];
    const leftFront = [-baseHalf,baseY,s.front];
    const rightFront = [baseHalf,baseY,s.front];
    const tlr = [-roofHalf,roofY,s.roofRear];
    const trr = [roofHalf,roofY,s.roofRear];
    const tlf = [-roofHalf,roofY,s.roofFront];
    const trf = [roofHalf,roofY,s.roofFront];
    quad(tlr,tlf,trf,trr,'paint');
    quad(leftFront,rightFront,trf,tlf,'paint');
    quad(rightRear,leftRear,tlr,trr,'paint');
    quad(rightFront,rightRear,trr,trf,'paint');
    quad(leftRear,leftFront,tlf,tlr,'paint');
    const mix = (a,b,t) => a.map((v,i) => v+(b[i]-v)*t);
    const insetGlass = (a,b,c,d) => {
        const center = a.map((v,i) => (v+b[i]+c[i]+d[i])/4);
        const ab = b.map((v,i) => v-a[i]);
        const ac = c.map((v,i) => v-a[i]);
        const n = [ab[1]*ac[2]-ab[2]*ac[1], ab[2]*ac[0]-ab[0]*ac[2], ab[0]*ac[1]-ab[1]*ac[0]];
        const len = Math.hypot(...n);
        face([a,b,c,d].map((p) => mix(center,p,0.84).map((v,i) => v+n[i]/len*0.008)), 'glass');
    };
    insetGlass(leftFront,rightFront,trf,tlf);
    insetGlass(rightRear,leftRear,tlr,trr);
    // Separate side windows leave real painted B pillars and window frames.
    const windowCount = type === 'van' ? 3 : 2;
    for (let i = 0; i < windowCount; i += 1) {
        const a = i/windowCount;
        const b = (i+1)/windowCount;
        insetGlass(mix(rightFront,rightRear,a),mix(rightFront,rightRear,b),mix(trf,trr,b),mix(trf,trr,a));
        insetGlass(mix(leftRear,leftFront,a),mix(leftRear,leftFront,b),mix(tlr,tlf,b),mix(tlr,tlf,a));
    }

    if (type === 'pickup') {
        // Recessed cargo bed, side rails and tailgate, not another solid cabin.
        box(-half*0.8,half*0.8,0.73,0.76,-end+0.16,s.rear-0.08,'bed');
        for (const sign of [-1,1]) box(sign*half-0.065,sign*half+0.065,0.76,1.03,-end+0.13,s.rear-0.06,'paint');
        box(-half,half,0.75,1.02,-end+0.05,-end+0.15,'paint');
    }
    // Wheels, wheel-arch surrounds, alloy rim barrels and five visible spokes on each outer face.
    const tireWidth = 0.22;
    for (const sign of [-1,1]) {
        for (const z of [-s.axle,s.axle]) {
            // The wheel center sits in the wheel arch. Only the outer sidewall
            // protrudes past the body; this keeps the tire visually attached.
            const cx = sign * (half - tireWidth / 2 + 0.03);
            const cy = s.wheel;
            const outerX = sign * (half + 0.1);
            for (let i = 0; i < 16; i += 1) {
                const a = i*Math.PI/8;
                const b = (i+1)*Math.PI/8;
                const at = (x,r,t) => [x,cy+Math.cos(t)*r,z+Math.sin(t)*r];
                const tread = [at(cx-tireWidth/2,s.wheel,a),at(cx+tireWidth/2,s.wheel,a),at(cx+tireWidth/2,s.wheel,b),at(cx-tireWidth/2,s.wheel,b)];
                face(tread,'rubber');
                const side = [at(outerX,s.wheel,a),at(outerX,s.wheel,b),at(outerX,s.wheel*0.61,b),at(outerX,s.wheel*0.61,a)];
                face(sign > 0 ? side.reverse() : side,'rubber');
                const hub = [[outerX,cy,z],at(outerX,s.wheel*0.6,a),at(outerX,s.wheel*0.6,b)];
                face(sign > 0 ? hub.reverse() : hub,'alloy');
            }
            for (let i = 0; i < 5; i += 1) {
                const a = i*Math.PI*2/5;
                const r = s.wheel*0.49;
                const x = outerX+sign*0.006;
                face([[x,cy,z],[x,cy+Math.cos(a-0.14)*r,z+Math.sin(a-0.14)*r],[x,cy+Math.cos(a+0.14)*r,z+Math.sin(a+0.14)*r]],'rubber');
            }
        }
        // Wing mirrors, handles and sill trims.
        box(sign*(half+0.09)-0.09,sign*(half+0.09)+0.09,belt+0.14,belt+0.26,s.front-0.28,s.front-0.06,'paint');
        for (const z of [s.front-0.5,s.rear+0.4]) box(sign*half-0.014,sign*half+0.014,belt-0.13,belt-0.08,z,z+0.15,'chrome');
        box(sign*half-0.02,sign*half+0.02,0.29,0.35,-s.axle,s.axle,'rubber');
    }
    // Nose grille, bumper strips, paired headlights, tail lamps and number plates.
    box(-0.35,0.35,0.43,0.61,end+0.004,end+0.02,'rubber');
    box(-half*0.8,half*0.8,0.34,0.41,end,end+0.05,'chrome');
    box(-half*0.8,half*0.8,0.34,0.41,-end-0.05,-end,'rubber');
    for (const sign of [-1,1]) {
        const x = sign*half*0.6;
        box(x-0.16,x+0.16,0.62,0.75,end-0.02,end+0.035,'headlight');
        box(x-0.14,x+0.14,0.61,0.78,-end-0.035,-end+0.01,'taillight');
    }
    box(-0.16,0.16,0.45,0.53,-end-0.04,-end-0.035,'chrome');
    // The 2D maps use this same model's plan view rather than a separate rectangle
    // approximation, so the silhouette, cabin position and wheelbase match 3D.
    const bodyLeft = sections.map(([z, w]) => [-w * 0.86, z]);
    const bodyRight = [...sections].reverse().map(([z, w]) => [w * 0.86, z]);
    const cabin = [[-roofHalf, s.roofRear], [-roofHalf, s.roofFront], [roofHalf, s.roofFront], [roofHalf, s.roofRear]];
    const inset = 0.1;
    const windows = [[
        [-roofHalf + inset, s.roofRear + 0.12], [-roofHalf + inset, s.roofFront - 0.12],
        [roofHalf - inset, s.roofFront - 0.12], [roofHalf - inset, s.roofRear + 0.12],
    ]];
    const topView = {
        body: [...bodyLeft, ...bodyRight],
        cabin,
        windows,
        wheels: [-s.axle, s.axle].flatMap((z) => [-1, 1].map((side) => ({ x: side * (half - tireWidth / 2 + 0.03), z, width: tireWidth, length: Math.max(0.46, s.wheel * 1.65) }))),
        hubs: [-s.axle, s.axle].flatMap((z) => [-1, 1].map((side) => ({ x: side * (half - tireWidth / 2 + 0.03), z, width: 0.1, length: Math.max(0.18, s.wheel * 0.65) }))),
        headlights: [-1, 1].map((side) => ({ x: side * half * 0.6, z: end })),
        taillights: [-1, 1].map((side) => ({ x: side * half * 0.6, z: -end })),
        // A dark grille and pale headlights make the front direction obvious
        // in the 2D map, matching the detailed 3D nose.
        grille: [[-half * 0.42, end + 0.02], [half * 0.42, end + 0.02]],
        rearBumper: [[-half * 0.72, -end - 0.03], [half * 0.72, -end - 0.03]],
    };
    const result = { faces, specs: s, topView, colors: palette };
    cache.set(type,result);
    return result;
}

/** The front points toward the aisle; longitudinal z runs across a row, never along it. */
export function parkedVertex(spot, vertex) {
    const direction = spot.row === 0 ? 1 : -1;
    const [x,y,z] = vertex;
    return { across: spot.x+direction*z, along: spot.y-direction*x, height: y };
}
