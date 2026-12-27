// The Rook: a short, wide-hipped rally hatchback. The body is lofted from
// cross-sections, the livery is painted on a canvas, and the paint reflects
// the sky of whichever stage it is on. Paint and parts come from economy.js.

import * as THREE from '../vendor/three.module.min.js';
import { lerp, clamp, clamp01, smoothstep } from './util.js';
import { box, rbox, tube, cyl, paint, merge, crease } from './shapes.js';
import { inject, NOISE } from './gfx.js';

const WHEEL_R = 0.33;
const AXLE = 1.28;
const HALF_TRACK = 0.735;
const ARCH = 0.392;
const DARK = '#16181b';
const RUBBER = '#1b1c1e';
const NUMBER = '64';

// ------------------------------------------------------------------- body

/** A smooth line through [position, value] pairs that never overshoots them. */
const curve = (keys) => {
  const n = keys.length;
  const d = keys.slice(1).map((k, i) => (k[1] - keys[i][1]) / (k[0] - keys[i][0]));
  const m = keys.map((_, i) => (i === 0 ? d[0] : i === n - 1 ? d[n - 2] : d[i - 1] * d[i] <= 0 ? 0 : (2 * d[i - 1] * d[i]) / (d[i - 1] + d[i])));
  return (v) => {
    if (v <= keys[0][0]) return keys[0][1];
    for (let i = 1; i < n; i++) {
      if (v > keys[i][0]) continue;
      const [[x0, y0], [x1, y1]] = [keys[i - 1], keys[i]];
      const h = x1 - x0;
      const t = (v - x0) / h;
      const u = 1 - t;
      return u * u * (1 + 2 * t) * y0 + t * u * u * h * m[i - 1] + t * t * (3 - 2 * t) * y1 - t * t * u * h * m[i];
    }
    return keys[n - 1][1];
  };
};
const topLine = curve([[-1.96, 0.8], [-1.92, 0.865], [-1.84, 0.91], [-1.5, 0.935], [0.7, 0.925], [0.95, 0.91], [1.5, 0.845], [1.78, 0.79], [1.88, 0.755], [1.94, 0.7]]);
const floorLine = curve([[-1.96, 0.4], [-1.8, 0.29], [-1.45, 0.21], [1.5, 0.19], [1.85, 0.2], [1.94, 0.25]]);
const planLine = curve([[-1.96, 0.68], [-1.92, 0.745], [-1.8, 0.79], [-1.4, 0.81], [-0.7, 0.79], [0.6, 0.79], [1.2, 0.8], [1.6, 0.785], [1.8, 0.75], [1.9, 0.705], [1.94, 0.65]]);
const band = (v, a, b, c, d) => smoothstep(a, b, v) * smoothstep(d, c, v);

/**
 * Bend something at either end of the car the way the body is bent: bowed
 * across, with the bumpers standing out and the bonnet edge leaning back.
 */
function bend([x, y, z]) {
  const nose = smoothstep(1.5, 1.95, z);
  const tail = smoothstep(-1.5, -1.95, z);
  if (!nose && !tail) return z;
  const bow = Math.min(1.3, Math.abs(x) / 0.75) ** 2.4;
  const bumper = band(y, 0.2, 0.27, 0.44, 0.5);
  return z + nose * (0.055 * bumper - 0.05 * smoothstep(0.66, 0.8, y) - 0.12 * bow) - tail * (0.05 * bumper - 0.075 * bow);
}
const bent = (geo) => {
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) p.setZ(i, bend([p.getX(i), p.getY(i), p.getZ(i)]));
  return geo;
};

/** One half of the body's outline at z, from under the middle up to the crown. */
function section(z) {
  const w = planLine(z);
  const top = topLine(z);
  const low = floorLine(z);
  const pts = [[0, low], [w * 0.5, low], [w - 0.13, low], [w - 0.06, low + 0.012], [w - 0.022, low + 0.045]];
  const y0 = low + 0.09;
  const y1 = top - 0.1;
  const rows = 20;
  for (let i = 0; i <= rows; i++) {
    const t = i / rows;
    const y = lerp(y0, y1, t);
    // The sides swell to a crease above the handles and tuck in over the sill.
    const swell = 0.02 * Math.sin(Math.PI * Math.min(1, t * 1.25)) - 0.024 * smoothstep(0.78, 1, t) - 0.014 * band(y, 0.3, 0.38, 0.42, 0.56);
    pts.push([w + swell, y]);
  }
  // A quarter turn over the shoulder.
  const r = 0.095;
  for (let i = 1; i <= 6; i++) {
    const a = (i / 6) * (Math.PI / 2);
    pts.push([w - 0.004 - r + Math.cos(a) * r, y1 + Math.sin(a) * (top - 0.004 - y1)]);
  }
  const edge = w - 0.004 - r;
  // The bonnet has a raised middle, to clear the engine.
  const raised = band(z, 0.86, 1.06, 1.45, 1.74);
  for (let i = 1; i <= 10; i++) {
    const x = edge * (1 - i / 10);
    pts.push([x, top - 0.004 + 0.03 * (1 - (x / edge) ** 2) + 0.02 * raised * smoothstep(0.36, 0.27, x)]);
  }
  return pts;
}

/** Where the roof and glass stand, so the body is open underneath them. */
const HOLE = { x: 0.6, front: 0.64, rear: -1.52 };

function hull() {
  const zs = [];
  for (let z = 1.94; z > 1.72; z -= 0.022) zs.push(z);
  for (let z = 1.72; z > -1.76; z -= 0.04) zs.push(z);
  for (let z = -1.76; z >= -1.961; z -= 0.025) zs.push(z);
  const rings = zs.map((z) =>
    section(z).map(([x, y]) => {
      const axle = z > 0 ? AXLE : -AXLE;
      const dz = z - axle;
      const dy = y - WHEEL_R;
      const d = Math.hypot(dz, dy);
      // Boxed arches: the skin stands out round each wheel and ends in a lip.
      const out = x > 0.5 ? (0.09 * smoothstep(ARCH + 0.27, ARCH + 0.05, d) + 0.01 * smoothstep(ARCH + 0.045, ARCH + 0.02, d)) * smoothstep(0.2, 0.4, y) * smoothstep(topLine(z) + 0.04, topLine(z) - 0.17, y) : 0;
      const cut = x > 0.45 && d < ARCH;
      const k = cut ? ARCH / Math.max(0.001, d) : 1;
      const v = { x: x + out, y: cut ? Math.max(0.12, WHEEL_R + dy * k) : y, z: cut ? axle + dz * k : z, cut };
      v.open = y > 0.9 && x < HOLE.x && z < HOLE.front && z > HOLE.rear;
      return v;
    }),
  );
  const pos = [];
  const tri = (a, b, c) => {
    if (a.cut && b.cut && c.cut) return; // inside the wheel opening
    if (a.open && b.open && c.open) return; // inside the cabin
    pos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z, -a.x, a.y, a.z, -c.x, c.y, c.z, -b.x, b.y, b.z);
  };
  for (let i = 0; i < rings.length - 1; i++) {
    const [f, r] = [rings[i], rings[i + 1]]; // front, rear
    for (let j = 0; j < f.length - 1; j++) {
      tri(f[j], r[j], f[j + 1]);
      tri(f[j + 1], r[j], r[j + 1]);
    }
  }
  // Close the nose and the tail, with a slot in the nose for the lamps.
  const across = 7;
  for (const [ring, z, flip] of [[rings[0], 1.955, false], [rings[rings.length - 1], -1.97, true]]) {
    const cap = ring.map((v) =>
      Array.from({ length: across + 1 }, (_, k) => {
        const x = v.x * (1 - k / across);
        const slot = flip ? 0 : 0.05 * band(v.y, 0.482, 0.505, 0.668, 0.69) * smoothstep(0.66, 0.62, x);
        return { x, y: v.y, z: k ? z - slot : v.z };
      }),
    );
    for (let j = 0; j < cap.length - 1; j++)
      for (let k = 0; k < across; k++) {
        const [a, b, c, d] = [cap[j][k], cap[j][k + 1], cap[j + 1][k], cap[j + 1][k + 1]];
        if (flip) {
          tri(a, b, c);
          tri(c, b, d);
        } else {
          tri(a, c, b);
          tri(c, d, b);
        }
      }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  return bent(g);
}

// The cabin at each height: where its front and rear are, how wide it is to
// either side and how round its corners are.
const CABIN = [
  [0.88, 0.97, -1.79, 0.735, 0.16], [0.95, 0.87, -1.765, 0.728, 0.16], [1.05, 0.7, -1.71, 0.708, 0.17], [1.15, 0.535, -1.655, 0.685, 0.18], [1.25, 0.375, -1.6, 0.66, 0.19],
  [1.34, 0.235, -1.55, 0.63, 0.2], [1.385, 0.15, -1.505, 0.6, 0.215], [1.412, 0.04, -1.43, 0.555, 0.23], [1.43, -0.12, -1.3, 0.48, 0.24], [1.44, -0.35, -1.05, 0.3, 0.2],
];
const [cabF, cabR, cabW, cabC] = [1, 2, 3, 4].map((k) => curve(CABIN.map((l) => [l[0], l[k]])));
const SCREEN_BOW = { front: 0.04, rear: 0.025 };
/** Points on the cabin's skin: out to the side at (y, z), or on a screen at (x, y). */
const sideX = (y, z) => {
  const [w, c] = [cabW(y), cabC(y)];
  const over = Math.max(0, z - (cabF(y) - c), cabR(y) + c - z);
  return w - c + Math.sqrt(Math.max(0, c * c - over * over));
};
const screenZ = (x, y, front) => {
  const [w, c] = [cabW(y), cabC(y)];
  const over = Math.max(0, Math.abs(x) - (w - c));
  const round = c - Math.sqrt(Math.max(0, c * c - over * over));
  const bow = 1 - (x / w) ** 2;
  return front ? cabF(y) - round + SCREEN_BOW.front * bow : cabR(y) + round - SCREEN_BOW.rear * bow;
};

/** The cabin: rounded rings stacked from the waist up to the roof. */
function cabin(inset = 0) {
  const ys = [0.88, 0.92, 0.95];
  for (let y = 0.98; y < 1.345; y += 0.03) ys.push(y);
  ys.push(1.355, 1.37, 1.385, 1.398, 1.41, 1.42, 1.43, 1.436, 1.44);
  const per = 8;
  const rings = ys.map((y) => {
    const [w, c] = [cabW(y), cabC(y)];
    const pts = [];
    const put = (x, z) => pts.push([x * (1 - inset), y - inset * 0.5, z]);
    // Right round: front, along the +x side, across the back and home again.
    const xs = [];
    for (let i = 0; i <= 8; i++) xs.push(lerp(0, w - c, i / 8));
    for (let i = 1; i < per; i++) xs.push(w - c + Math.sin((i / per) * (Math.PI / 2)) * c);
    const sides = Array.from({ length: 13 }, (_, i) => lerp(cabF(y) - c, cabR(y) + c, i / 12));
    for (const x of xs) put(x, screenZ(x, y, true) - inset);
    for (const z of sides) put(w, z);
    for (const x of [...xs].reverse()) put(x, screenZ(x, y, false) + inset);
    for (const x of xs.slice(1)) put(-x, screenZ(x, y, false) + inset);
    for (const z of [...sides].reverse()) put(-w, z);
    for (const x of xs.slice(1).reverse()) put(-x, screenZ(x, y, true) - inset);
    return pts;
  });
  const pos = [];
  for (let i = 0; i < rings.length - 1; i++) {
    const [a, b] = [rings[i], rings[i + 1]];
    for (let j = 0; j < a.length; j++) {
      const k = (j + 1) % a.length;
      pos.push(...a[j], ...a[k], ...b[j], ...a[k], ...b[k], ...b[j]);
    }
  }
  const last = rings[rings.length - 1];
  for (let j = 0; j < last.length; j++) pos.push(...last[j], ...last[(j + 1) % last.length], 0, 1.442, -0.7);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  return g;
}

/** Take the points off a shape's corners. */
function rounded(pts, r) {
  const out = [];
  pts.forEach((p, i) => {
    const near = (q) => {
      const l = Math.hypot(q[0] - p[0], q[1] - p[1]);
      const t = Math.min(0.45, r / l);
      return [lerp(p[0], q[0], t), lerp(p[1], q[1], t)];
    };
    const [a, b] = [near(pts[(i + pts.length - 1) % pts.length]), near(pts[(i + 1) % pts.length])];
    for (const t of [0, 0.33, 0.67, 1]) out.push([0, 1].map((k) => (1 - t) ** 2 * a[k] + 2 * t * (1 - t) * p[k] + t * t * b[k]));
  });
  return out;
}
// Windows: [forwards, up] on the sides, [across, up] on the screens.
const GLASS = {
  door: rounded([[0.7, 0.97], [0.62, 1.045], [0.2, 1.315], [0.08, 1.34], [-0.47, 1.345], [-0.47, 0.97]], 0.04),
  rearSide: rounded([[-0.55, 0.97], [-0.55, 1.345], [-1.05, 1.33], [-1.2, 1.295], [-1.42, 1.01], [-1.38, 0.97]], 0.045),
  front: rounded([[-0.605, 0.955], [0.605, 0.955], [0.535, 1.345], [-0.535, 1.345]], 0.05),
  rear: rounded([[-0.575, 1.005], [0.575, 1.005], [0.5, 1.325], [-0.5, 1.325]], 0.06),
};
/** The rubber round every window. */
function seals() {
  const line = (pts) => tube(pts, 0.0095, '#0c0d0f', { closed: true, sides: 5, steps: pts.length });
  const parts = [line(GLASS.front.map(([x, y]) => [x, y, screenZ(x, y, true) + 0.002])), line(GLASS.rear.map(([x, y]) => [x, y, screenZ(x, y, false) - 0.002]))];
  for (const s of [1, -1]) for (const w of [GLASS.door, GLASS.rearSide]) parts.push(line(w.map(([z, y]) => [s * (sideX(y, z) + 0.002), y, z])));
  return parts;
}

/** Seats, roll cage, spare wheel and the crew, seen through the glass. */
function cockpit(look) {
  const { accent, body } = look.paint;
  const CAGE = '#c9ccd0';
  const bar = (pts) => tube(pts, 0.019, CAGE, { sides: 7, steps: pts.length * 3, tension: 0.2 });
  const parts = [
    rbox(1.3, 0.62, 2.5, '#15161a', { y: 0.6, z: -0.42 }, { r: 0.02 }), // turned inside out below
  ];
  const tub = parts[0].index.array;
  for (let i = 0; i < tub.length; i += 3) [tub[i], tub[i + 1]] = [tub[i + 1], tub[i]];
  parts.push(
    rbox(1.24, 0.13, 0.42, '#1b1d21', { y: 0.925, z: 0.56, rx: 0.12 }, { r: 0.05, n: 2 }), rbox(0.3, 0.07, 0.12, '#101114', { x: 0.32, y: 1.0, z: 0.42 }, { r: 0.03, n: 2 }),
    paint(new THREE.TorusGeometry(0.165, 0.017, 8, 28), '#0d0e10').rotateX(-0.45).translate(0.32, 0.99, 0.2), cyl(0.012, 0.012, 0.3, 6, '#33363b', { rx: Math.PI / 2 - 0.45, x: 0.32, y: 0.95, z: 0.32 }),
    // The cage: a hoop behind the seats, rails along the roof, stays behind.
    bar([[-0.6, 0.4, -0.62], [-0.61, 0.9, -0.62], [-0.555, 1.3, -0.62], [-0.45, 1.375, -0.62], [0.45, 1.375, -0.62], [0.555, 1.3, -0.62], [0.61, 0.9, -0.62], [0.6, 0.4, -0.62]]),
    bar([[-0.5, 1.355, 0.03], [0.5, 1.355, 0.03]]), bar([[-0.58, 0.5, -0.63], [0.54, 1.31, -0.63]]),
  );
  for (const s of [1, -1]) {
    parts.push(
      bar([[s * 0.61, 0.9, 0.66], [s * 0.565, 1.13, 0.42], [s * 0.525, 1.33, 0.1], [s * 0.5, 1.37, -0.1], [s * 0.5, 1.375, -0.62]]), bar([[s * 0.5, 1.36, -0.62], [s * 0.52, 0.85, -1.42]]),
      // A racing seat with wings, its harness, and whoever is in it.
      rbox(0.44, 0.66, 0.1, accent, { x: s * 0.32, y: 0.88, z: -0.42, rx: -0.16 }, { r: 0.045, n: 2 }),
      ...[-1, 1].flatMap((q) => [rbox(0.05, 0.2, 0.2, '#1a1b1f', { x: s * 0.32 + q * 0.18, y: 1.16, z: -0.37 }, { r: 0.022, n: 2 }), rbox(0.05, 0.3, 0.012, '#d8322a', { x: s * 0.32 + q * 0.085, y: 0.93, z: -0.143, rx: -0.12 }, { r: 0.005 })]),
      paint(new THREE.CapsuleGeometry(0.15, 0.26, 5, 14), '#e8e6df').scale(1.2, 1, 0.78).rotateX(-0.12).translate(s * 0.32, 0.87, -0.26),
      paint(new THREE.SphereGeometry(0.128, 22, 16), (x, y, z) => (z > 0.03 && Math.abs(y + 0.005) < 0.042 ? '#0b0c10' : Math.abs(x) < 0.028 ? accent : y < -0.07 ? '#17181b' : s > 0 ? body : '#f3f1ea')).scale(1, 1.06, 1.12).translate(s * 0.32, 1.185, -0.25),
    );
  }
  for (const s of [1, -1]) parts.push(tube([[0.32 + s * 0.17, 0.99, -0.24], [0.32 + s * 0.24, 0.86, -0.06], [0.32 + s * 0.15, 0.99, 0.17]], 0.042, '#e8e6df', { sides: 9 }), paint(new THREE.SphereGeometry(0.04, 9, 7), '#17181b').translate(0.32 + s * 0.15, 1.0, 0.19));
  parts.push(rbox(0.28, 0.2, 0.02, '#f1eee4', { x: -0.32, y: 0.95, z: -0.05, rx: -0.9 }, { r: 0.008 })); // the co-driver's notes
  parts.push(paint(new THREE.TorusGeometry(0.225, 0.095, 12, 30).rotateX(Math.PI / 2), RUBBER).translate(0, 0.9, -1.15), cyl(0.17, 0.17, 0.09, 20, look.wheels, { y: 0.93, z: -1.15 }));
  return parts;
}

// ---------------------------------------------------------------- livery

// Where each view of the car lives on the livery sheet, as fractions of it:
// x, y, width, height, and the span of the car it covers in metres.
const SPAN = 4.2;
const SHEET = {
  left: { x: 0, y: 0, w: 1, h: 0.27 }, right: { x: 0, y: 0.27, w: 1, h: 0.27 },
  top: { x: 0, y: 0.54, w: 0.6, h: 0.46 }, front: { x: 0.6, y: 0.54, w: 0.4, h: 0.23 }, rear: { x: 0.6, y: 0.77, w: 0.4, h: 0.23 },
};
const TALL = 1.6;
const WIDE = 1.9;

/** Lay the livery on from the side, the top, the front or the back. */
function project(geo, isCabin) {
  const p = geo.attributes.position;
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i += 3) {
    const v = [0, 1, 2].map((k) => [p.getX(i + k), p.getY(i + k), p.getZ(i + k)]);
    const e = [0, 1, 2].map((a) => v[1][a] - v[0][a]);
    const f = [0, 1, 2].map((a) => v[2][a] - v[0][a]);
    const n = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]];
    const l = Math.hypot(...n) || 1;
    const [nx, ny, nz] = n.map((a) => a / l);
    let view;
    if (Math.abs(nx) > (isCabin ? 0.62 : 0.5)) view = nx > 0 ? 'left' : 'right';
    else if (isCabin && ny < 0.93 && Math.abs(nz) > 0.3) view = nz > 0 ? 'front' : 'rear';
    else if (Math.abs(ny) >= Math.abs(nz) && (isCabin || v[0][1] > 0.68)) view = 'top';
    else if (!isCabin && Math.abs(v[0][2]) < 1.6) view = 'top';
    else view = nz > 0 ? 'front' : 'rear';
    const s = SHEET[view];
    v.forEach(([x, y, z], k) => {
      let a;
      let b = 1 - y / TALL;
      if (view === 'left') a = 0.5 - z / SPAN;
      else if (view === 'right') a = 0.5 + z / SPAN;
      else if (view === 'front') a = 0.5 + x / WIDE;
      else if (view === 'rear') a = 0.5 - x / WIDE;
      else {
        a = 0.5 + z / SPAN;
        b = 0.5 - x / WIDE;
      }
      uv[(i + k) * 2] = s.x + clamp(a, 0.004, 0.996) * s.w;
      uv[(i + k) * 2 + 1] = 1 - (s.y + clamp(b, 0.004, 0.996) * s.h);
    });
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return geo;
}

function rookPath(g, x, y, s) {
  const pts = [[-7, 10], [-7, 7], [-5, 5], [-4, -2], [-6.5, -4.5], [-6.5, -10], [-3.6, -10], [-3.6, -7.4], [-1.5, -7.4], [-1.5, -10], [1.5, -10], [1.5, -7.4], [3.6, -7.4], [3.6, -10], [6.5, -10], [6.5, -4.5], [4, -2], [5, 5], [7, 7], [7, 10]];
  g.beginPath();
  pts.forEach(([a, b], i) => (i ? g.lineTo(x + a * s, y + b * s) : g.moveTo(x + a * s, y + b * s)));
  g.closePath();
  g.fill();
}

// The same drawing done again in "paint" that says how each part is made
// rather than what colour it is: red is height (door gaps are cut in), green
// is roughness, blue is metal.
const MADE_OF = { paint: '#d04800', matte: '#d09000', glass: '#a00600', sticker: '#dc6c00', seam: '#205000', metal: '#e050c0' };

/** Paint the whole car on one canvas, working in metres. */
function drawLivery(look, size, made = false) {
  const { body, trim, accent } = made ? { body: MADE_OF.paint, trim: MADE_OF.matte, accent: MADE_OF.paint } : look.paint;
  const DARK = made ? MADE_OF.matte : '#16181b';
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  g.fillStyle = body;
  g.fillRect(0, 0, size, size);
  const font = (h) => `800 ${h}px "Saira Condensed", "Arial Narrow", sans-serif`;
  const poly = (pts, fill) => {
    g.fillStyle = fill;
    g.beginPath();
    pts.forEach(([a, b], i) => (i ? g.lineTo(a, b) : g.moveTo(a, b)));
    g.closePath();
    g.fill();
  };
  const glass = made ? MADE_OF.glass : '#07090c';
  const seam = made ? MADE_OF.seam : 'rgba(10,10,12,.7)';
  const ink = made ? MADE_OF.sticker : '#121316';
  const board = made ? MADE_OF.sticker : '#f7f5ee';
  // Windows are holes in the paint: the glass is a shell of its own inside.
  const window_ = (pts) => {
    if (!made) g.globalCompositeOperation = 'destination-out';
    poly(pts, glass);
    g.globalCompositeOperation = 'source-over';
  };
  /** Work inside one view; metres across `wide`, y up from the ground. */
  const inside = (name, wide, tall, fn) => {
    const s = SHEET[name];
    g.save();
    g.beginPath();
    g.rect(s.x * size, s.y * size, s.w * size, s.h * size);
    g.clip();
    g.translate(s.x * size, s.y * size);
    g.scale((s.w * size) / wide, (s.h * size) / tall);
    fn();
    g.restore();
  };
  const text = (str, x, y, h, fill, squash = 1) => {
    g.save();
    g.translate(x, y);
    g.scale(squash / 100, 1 / 100);
    g.font = font(h * 100);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = fill;
    g.fillText(str, 0, 0);
    g.restore();
  };
  const plate = (x, y, w, h) => {
    g.fillStyle = board;
    g.beginPath();
    g.roundRect(x - w / 2, y - h / 2, w, h, 0.05);
    g.fill();
    g.lineWidth = 0.012;
    g.strokeStyle = DARK;
    g.stroke();
  };

  for (const name of ['left', 'right']) {
    inside(name, SPAN, TALL, () => {
      // d: which way along the canvas the nose points, so text always reads.
      const d = name === 'right' ? 1 : -1;
      const P = (pts) => pts.map(([z, y]) => [SPAN / 2 + z * d, TALL - y]);
      // Slashes that climb from the sill over the rear haunch.
      poly(P([[-2.1, 0.94], [-0.909, 0.94], [0.02, 0.16], [-2.1, 0.16]]), accent);
      poly(P([[-2.1, 0.72], [-1.62, 0.72], [-1.08, 0.16], [-2.1, 0.16]]), trim);
      poly(P([[-0.86, 1], [-0.76, 1], [0.24, 0.16], [0.14, 0.16]]), accent);
      poly(P([[-0.66, 1], [-0.62, 1], [0.38, 0.16], [0.34, 0.16]]), accent);
      poly(P([[2.1, 0.33], [0.72, 0.33], [0.5, 0.1], [2.1, 0.1]]), trim);
      text('ROOK', SPAN / 2 - 1.5 * d, TALL - 0.845, 0.13, body);
      // Side glass, split by the door pillar.
      window_(P(GLASS.door));
      window_(P(GLASS.rearSide));
      g.lineWidth = 0.02;
      g.strokeStyle = made ? MADE_OF.matte : '#26282c';
      g.beginPath();
      P([[0.74, 0.945], [-1.42, 0.945]]).forEach(([a, b], i) => (i ? g.lineTo(a, b) : g.moveTo(a, b)));
      g.stroke();
      // Door, fuel cap, wing seam and handle.
      g.lineWidth = 0.011;
      g.strokeStyle = seam;
      for (const line of [[[0.66, 0.94], [0.7, 0.7], [0.68, 0.36], [0.62, 0.27], [-0.44, 0.27], [-0.5, 0.36], [-0.51, 0.94]], [[-1.74, 0.92], [-1.76, 0.5]]]) {
        g.beginPath();
        P(line).forEach(([a, b], i) => (i ? g.lineTo(a, b) : g.moveTo(a, b)));
        g.stroke();
      }
      g.beginPath();
      g.arc(...P([[-1.12, 0.86]])[0], 0.045, 0, 7);
      g.stroke();
      g.fillStyle = DARK;
      const [hx, hy] = P([[-0.38, 0.83]])[0];
      g.fillRect(hx - 0.075, hy - 0.016, 0.15, 0.032);
      for (let i = 0; i < 3; i++) poly(P([[0.84 + i * 0.045, 0.74], [0.815 + i * 0.045, 0.74], [0.79 + i * 0.045, 0.6], [0.815 + i * 0.045, 0.6]]), DARK);
      // Door plate: the number, with a rook beside it.
      const [px, py] = P([[0.14, 0.62]])[0];
      plate(px, py, 0.72, 0.42);
      text(NUMBER, px + 0.1, py + 0.02, 0.44, ink, 1);
      g.fillStyle = ink;
      rookPath(g, px - 0.225, py, 0.0135);
    });
  }

  inside('top', SPAN, WIDE, () => {
    const X = (z) => SPAN / 2 + z;
    const m = WIDE / 2;
    // Bonnet and roof stripes, one broad and one fine, off centre.
    g.fillStyle = accent;
    g.fillRect(X(-2.1), m - 0.36, SPAN, 0.2);
    g.fillRect(X(-2.1), m - 0.11, SPAN, 0.045);
    // The white of the haunches carries on over the shoulders.
    for (const y of [m - 0.95, m + 0.7]) g.fillRect(X(-2.1), y, 1.19, 0.25);
    g.lineWidth = 0.011;
    g.strokeStyle = seam;
    g.strokeRect(X(0.98), m - 0.6, 0.78, 1.2);
    plate(X(-0.62), m + 0.2, 0.5, 0.52);
    g.save();
    g.translate(X(-0.62), m + 0.2);
    g.rotate(Math.PI / 2);
    text(NUMBER, 0, 0.02, 0.44, ink);
    g.restore();
    // Bonnet pins.
    g.fillStyle = made ? MADE_OF.metal : '#c9ccd0';
    for (const s of [-0.46, 0.46]) {
      g.beginPath();
      g.arc(X(1.64), m + s, 0.022, 0, 7);
      g.fill();
    }
  });
  inside('front', WIDE, TALL, () => {
    const m = WIDE / 2;
    window_(GLASS.front.map(([x, y]) => [m + x, TALL - y]));
    poly([[m - 0.56, TALL - 1.245], [m + 0.56, TALL - 1.245], [m + 0.535, TALL - 1.35], [m - 0.535, TALL - 1.35]], accent);
    text('ROOK RALLY', m, TALL - 1.292, 0.1, trim, 1.35);
    g.fillStyle = trim;
    g.fillRect(0, TALL - 0.42, WIDE, 0.42);
  });
  inside('rear', WIDE, TALL, () => {
    const m = WIDE / 2;
    window_(GLASS.rear.map(([x, y]) => [m + x, TALL - y]));
    for (const x of [0, m + 0.7]) {
      g.fillStyle = accent;
      g.fillRect(x, TALL - 0.94, 0.25, 0.22);
      g.fillStyle = trim;
      g.fillRect(x, TALL - 0.72, 0.25, 0.72);
    }
    g.fillStyle = trim;
    g.fillRect(0, TALL - 0.5, WIDE, 0.5);
  });
  const t = new THREE.CanvasTexture(c);
  if (!made) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

// --------------------------------------------------------------- fittings

const ring = (r, thick, color, at, arc = Math.PI * 2) => {
  const g = paint(new THREE.TorusGeometry(r, thick, 8, 36, arc), color);
  if (at.arch) g.rotateZ(at.arch).rotateY(Math.PI / 2);
  return g.translate(at.x, at.y, at.z);
};
const QUAD = [0.3, 0.52]; // the four headlamps, metres from the middle

/** Everything on the car that is not painted bodywork or lit glass. */
function trimParts(look) {
  const { body, trim, accent } = look.paint;
  const wide = { nx: 8 };
  const bar = (w, h, d, color, at, r = 0.012) => rbox(w, h, d, color, at, { r, ...wide });
  // Fixed to the nose or the tail, so bent the same way as they are.
  const ends = [
    // Nose: dark panel for the lamps, slats, a mouth below and a thin lip.
    bar(1.27, 0.176, 0.02, '#0b0c0e', { y: 0.586, z: 1.912 }, 0.006),
    ...[0.632, 0.601, 0.57, 0.539].map((y) => bar(0.4, 0.011, 0.022, '#5d6268', { y, z: 1.928 }, 0.005)),
    bar(1.3, 0.012, 0.022, accent, { y: 0.679, z: 1.95 }, 0.005), bar(1.3, 0.012, 0.022, accent, { y: 0.493, z: 1.95 }, 0.005),
    bar(0.74, 0.12, 0.05, '#08090a', { y: 0.35, z: 1.94 }, 0.03), ...[0.38, 0.35, 0.32].map((y) => bar(0.7, 0.01, 0.03, '#2c2f33', { y, z: 1.962 }, 0.004)),
    bar(1.4, 0.022, 0.26, DARK, { y: 0.2, z: 1.88 }, 0.01),
    ...[-1, 1].flatMap((s) => [cyl(0.052, 0.045, 0.05, 20, '#1b1d20', { rx: Math.PI / 2, x: s * 0.5, y: 0.35, z: 1.945 }), rbox(0.07, 0.085, 0.03, '#2a2d31', { x: s * 0.24, y: 0.235, z: 1.965 }, { r: 0.014 })]),
    // Tail: panel, plate, bumper insert, and a finned tray underneath.
    bar(1.4, 0.16, 0.03, '#0d0e10', { y: 0.735, z: -1.962 }, 0.014), bar(0.38, 0.105, 0.014, '#f4c22b', { y: 0.735, z: -1.982 }, 0.005),
    bar(1.44, 0.016, 0.02, accent, { y: 0.823, z: -1.955 }, 0.006), bar(1.2, 0.035, 0.03, '#1a1b1e', { y: 0.46, z: -1.965 }, 0.01),
    bar(1.16, 0.12, 0.1, DARK, { y: 0.35, z: -1.92, rx: 0.35 }, 0.02), ...[-0.24, -0.08, 0.08, 0.24].map((x) => rbox(0.016, 0.11, 0.18, '#0b0c0e', { x, y: 0.315, z: -1.93 }, { r: 0.006 })),
    ...[-1, 1].flatMap((s) => [rbox(0.075, 0.1, 0.03, '#d9822b', { x: s * 0.625, y: 0.735, z: -1.97 }, { r: 0.016, n: 2 }), rbox(0.05, 0.05, 0.02, '#d5d9dc', { x: s * 0.24, y: 0.71, z: -1.976 }, { r: 0.01 })]),
  ];
  for (const s of [1, -1]) for (const x of QUAD) ends.push(ring(0.086, 0.0085, '#b9bdc2', { x: s * x, y: 0.587, z: 1.944 }), cyl(0.09, 0.075, 0.04, 28, '#17181b', { rx: Math.PI / 2, x: s * x, y: 0.587, z: 1.925 }));
  const parts = [
    ...ends.map(bent), ...seals(),
    // Vents let into the bonnet either side of its raised middle.
    ...[-1, 1].flatMap((s) => [0, 1, 2, 3].map((i) => rbox(0.2, 0.012, 0.04, '#0e0f11', { x: s * 0.5, y: topLine(1.16 + i * 0.075) + 0.016, z: 1.16 + i * 0.075, rx: 0.34, rz: -s * 0.06 }, { r: 0.005 }))),
    rbox(1.16, 0.02, 0.09, '#0c0d0f', { y: 0.936, z: 0.955 }, { r: 0.009, nx: 6 }), // wipers' tray
    ...[-0.36, 0.14].flatMap((x) => [tube([[x - 0.16, 0.95, 0.95], [x + 0.02, 0.985, 0.885], [x + 0.17, 1.03, 0.79]], 0.006, '#0b0c0d', { sides: 5 }), tube([[x - 0.04, 0.963, 0.925], [x + 0.34, 1.02, 0.805]], 0.0055, '#0b0c0d', { sides: 5 })]),
    rbox(1.3, 0.05, 2.9, '#0b0b0d', { y: 0.225 }, { r: 0.02 }),
    // Aerial on a rubber foot, and a small hatch in the roof for air.
    cyl(0.0035, 0.006, 0.42, 6, DARK, { rx: -0.45, x: 0.3, y: 1.6, z: -1.2 }), cyl(0.011, 0.02, 0.03, 10, DARK, { x: 0.3, y: 1.425, z: -1.11 }),
    rbox(0.3, 0.02, 0.02, '#26282c', { y: 1.0, z: -1.74, rx: 0.3 }, { r: 0.008 }),
  ];
  for (const s of [1, -1]) {
    parts.push(
      rbox(0.07, 0.085, 1.7, DARK, { x: s * 0.775, y: 0.225 }, { r: 0.028, n: 2 }), // sill
      rbox(0.13, 0.026, 0.026, DARK, { x: s * (planLine(-0.38) + 0.012), y: 0.832, z: -0.38, ry: Math.PI / 2 }, { r: 0.011, n: 2 }), // handle
      // Mirrors: a stalk, a rounded shell in the body colour, and the glass.
      tube([[s * 0.71, 0.975, 0.6], [s * 0.77, 0.985, 0.595], [s * 0.82, 1.0, 0.58]], 0.014, DARK),
      rbox(0.18, 0.115, 0.1, body, { x: s * 0.85, y: 1.02, z: 0.585, ry: s * 0.14 }, { r: 0.042, n: 3 }), rbox(0.15, 0.09, 0.01, '#5d6a74', { x: s * 0.855, y: 1.02, z: 0.533, ry: s * 0.14 }, { r: 0.004 }),
      tube([[s * 0.575, 1.392, 0.02], [s * 0.585, 1.402, -0.3], [s * 0.585, 1.402, -0.9], [s * 0.57, 1.392, -1.3]], 0.011, DARK, { steps: 14 }), // gutter
      // Twin pipes with rolled lips.
      paint(new THREE.CylinderGeometry(0.047, 0.047, 0.2, 20, 1, true).rotateX(Math.PI / 2), '#8f9499').translate(s * 0.44, 0.3, -1.99), ring(0.047, 0.009, '#c3c7cb', { x: s * 0.44, y: 0.3, z: -2.09 }),
      paint(new THREE.CircleGeometry(0.046, 20).rotateY(Math.PI), '#050505').translate(s * 0.44, 0.3, -2.05),
    );
    for (const z of [AXLE, -AXLE]) parts.push(ring(ARCH + 0.004, 0.012, DARK, { arch: -0.12, x: s * 0.892, y: WHEEL_R, z }, Math.PI + 0.24));
    if (look.flaps !== 'none') for (const z of [AXLE, -AXLE]) parts.push(rbox(0.27, 0.33, 0.016, look.flaps === 'red' ? '#cf3529' : '#202226', { x: s * 0.75, y: 0.245, z: z - 0.47, rx: 0.1 }, { r: 0.007 }));
  }
  if (look.wing === 'none') parts.push(rbox(1.12, 0.03, 0.2, body, { y: 1.402, z: -1.52, rx: 0.16 }, { r: 0.014, n: 2, nx: 4 }));
  if (look.wing === 'duck') parts.push(rbox(1.22, 0.045, 0.32, body, { y: 1.425, z: -1.6, rx: 0.2 }, { r: 0.021, n: 2, nx: 4 }), rbox(1.2, 0.05, 0.024, accent, { y: 1.468, z: -1.75 }, { r: 0.011, n: 2 }));
  if (look.wing === 'tall') {
    for (const s of [1, -1]) parts.push(rbox(0.024, 0.26, 0.44, trim, { x: s * 0.66, y: 1.545, z: -1.68 }, { r: 0.011, n: 2 }), rbox(0.03, 0.3, 0.1, DARK, { x: s * 0.34, y: 1.46, z: -1.56, rx: 0.45 }, { r: 0.014, n: 2 }));
    parts.push(rbox(1.32, 0.04, 0.33, body, { y: 1.615, z: -1.68, rx: 0.16 }, { r: 0.019, n: 3 }), rbox(1.32, 0.03, 0.14, accent, { y: 1.545, z: -1.83, rx: 0.45 }, { r: 0.014, n: 2 }));
  }
  if (look.roof === 'scoop') parts.push(rbox(0.4, 0.11, 0.52, body, { y: 1.455, z: -0.24, rx: 0.02 }, { r: 0.04, n: 3 }), rbox(0.33, 0.062, 0.03, '#08090a', { y: 1.462, z: 0.012 }, { r: 0.014 }));
  if (look.roof === 'rack') {
    parts.push(paint(new THREE.TorusGeometry(0.235, 0.095, 12, 32).rotateX(Math.PI / 2), RUBBER).translate(0, 1.565, -0.72), cyl(0.17, 0.17, 0.12, 24, look.wheels, { y: 1.565, z: -0.72 }));
    for (const z of [-0.3, -1.12]) parts.push(tube([[-0.5, 1.42, z], [-0.48, 1.476, z], [0.48, 1.476, z], [0.5, 1.42, z]], 0.013, DARK, { steps: 14, tension: 0.2 }));
    for (const s of [1, -1]) parts.push(tube([[s * 0.44, 1.476, -0.24], [s * 0.44, 1.476, -1.18]], 0.013, DARK));
  }
  const spot = (r, x, y, z) => [paint(new THREE.SphereGeometry(r, 22, 10, 0, Math.PI * 2, 0, Math.PI / 2).rotateX(-Math.PI / 2).scale(1, 1, 0.75), DARK).translate(x, y, z - 0.005), ring(r, 0.011, '#c4c8cc', { x, y, z })];
  if (look.lights === 'pod') {
    parts.push(tube([[-0.6, 0.79, 1.7], [-0.56, 0.815, 1.79], [0.56, 0.815, 1.79], [0.6, 0.79, 1.7]], 0.014, DARK, { steps: 16, tension: 0.2 }));
    for (const x of [-0.42, -0.14, 0.14, 0.42]) parts.push(...spot(0.119, x, 0.93, 1.83), cyl(0.012, 0.012, 0.08, 6, DARK, { x, y: 0.82, z: 1.785 }));
  }
  if (look.lights === 'spots') for (const s of [1, -1]) parts.push(...spot(0.121, s * 0.25, 0.41, 2.1));
  return parts;
}

function lampParts(look) {
  // A shallow dome: bright in the middle, dimmer and fluted towards the rim.
  const pale = new THREE.Color('#fff8e4');
  const lens = (r, tint, x, y, z) => {
    const edge = new THREE.Color(tint).multiplyScalar(0.55);
    const g = new THREE.SphereGeometry(r * 2, 28, 7, 0, Math.PI * 2, 0, Math.asin(0.5)).rotateX(Math.PI / 2).translate(0, 0, -r * Math.sqrt(3));
    return paint(g, (a, b) => {
      const d = Math.hypot(a, b) / r;
      return pale.clone().lerp(edge, smoothstep(0.15, 0.95, d) * (0.8 + 0.2 * Math.cos(Math.atan2(b, a) * 14)));
    }).translate(x, y, z);
  };
  const ends = [];
  for (const s of [1, -1]) {
    for (const x of QUAD) ends.push(lens(0.08, '#fff0cf', s * x, 0.587, 1.944));
    ends.push(rbox(0.13, 0.05, 0.025, '#ff9a2e', { x: s * 0.6, y: 0.43, z: 1.965 }, { r: 0.012, n: 2, nx: 3 }), lens(0.046, '#ffe9b0', s * 0.5, 0.35, 1.97));
  }
  const parts = ends.map(bent);
  if (look.lights === 'pod') for (const x of [-0.42, -0.14, 0.14, 0.42]) parts.push(lens(0.113, '#fff0b8', x, 0.93, 1.832));
  if (look.lights === 'spots') for (const s of [1, -1]) parts.push(lens(0.115, '#ffe38f', s * 0.25, 0.41, 2.102));
  return parts;
}

/** Facing +x. The tyre is turned on a lathe, the rim is dished with spokes. */
function wheelGeometry(color) {
  const lathe = (pts, c, seg = 40) => paint(new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), seg).rotateZ(-Math.PI / 2), c);
  const R = WHEEL_R;
  const dim = new THREE.Color(color).multiplyScalar(0.35);
  const parts = [
    // Bulging walls, a rim guard and round shoulders.
    lathe([[0.2, -0.108], [0.222, -0.119], [0.262, -0.127], [0.298, -0.121], [0.316, -0.107], [0.324, -0.088], [0.327, -0.05], [0.328, 0], [0.327, 0.05], [0.324, 0.088], [0.316, 0.107], [0.298, 0.121], [0.262, 0.127], [0.236, 0.122], [0.228, 0.126], [0.218, 0.123], [0.208, 0.112], [0.2, 0.09]], RUBBER),
    lathe([[0.216, 0.108], [0.219, 0.114], [0.214, 0.117], [0.207, 0.11], [0.199, 0.088], [0.19, 0.07], [0.186, -0.1]], color),
    lathe([[0.186, -0.02], [0.06, -0.03]], dim), // the dark well behind the spokes
    lathe([[0.001, 0.083], [0.026, 0.082], [0.034, 0.074], [0.04, 0.066], [0.062, 0.06], [0.068, 0.045], [0.068, 0]], color, 24),
    lathe([[0.001, 0.088], [0.018, 0.087], [0.022, 0.08]], '#1a1c1f', 16),
  ];
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    // Lean the spokes out towards the rim, for a dished face.
    const spoke = rbox(0.034, 0.155, 0.044, color, {}, { r: 0.011 });
    const p = spoke.attributes.position;
    for (let k = 0; k < p.count; k++) p.setZ(k, p.getZ(k) * (1 + p.getY(k) * 3.2)); // wider at the rim
    parts.push(spoke.rotateZ(-0.2).translate(0.066, 0.125, 0).rotateX(a));
    if (i % 2) parts.push(cyl(0.0075, 0.0075, 0.016, 6, '#3b3e43', { rz: Math.PI / 2, x: 0.066, y: 0.05 }).rotateX(a + 0.39));
  }
  // Tread: slanted blocks each side and staggered ones down the middle.
  for (let i = 0; i < 30; i++) {
    const a = (i / 30) * Math.PI * 2;
    for (const s of [1, -1]) parts.push(box(0.074, 0.02, 0.038, '#141516', { y: R - 0.003, x: s * 0.079, ry: s * 0.3, rz: -s * 0.1 }).rotateX(a + (s > 0 ? 0.105 : 0)));
    parts.push(box(0.062, 0.018, 0.034, '#141516', { y: R, ry: i % 2 ? 0.35 : -0.35 }).rotateX(a + 0.05));
  }
  return crease(merge(parts), 40);
}

function brakeGeometry() {
  return crease(merge([cyl(0.155, 0.155, 0.02, 32, '#9a9da1', { rz: Math.PI / 2, x: -0.012 }), cyl(0.07, 0.07, 0.04, 16, '#3a3c40', { rz: Math.PI / 2 }), rbox(0.05, 0.14, 0.08, '#d63a2c', { x: -0.005, y: 0.05, z: -0.12, rx: -0.35 }, { r: 0.014, n: 2 })]), 30);
}

/** Open drums that close off the wheel arches, so there is no seeing through. */
function wellGeometry() {
  const parts = [];
  for (const s of [1, -1])
    for (const z of [AXLE, -AXLE]) {
      parts.push(paint(new THREE.CylinderGeometry(ARCH + 0.005, ARCH + 0.005, 0.44, 20, 1, true, 0, Math.PI), '#0a0a0b').rotateZ(Math.PI / 2).translate(s * 0.64, WHEEL_R, z));
      parts.push(paint(new THREE.CircleGeometry(ARCH, 20, -0.1, Math.PI + 0.2), '#0a0a0b').rotateY(Math.PI / 2).translate(s * 0.44, WHEEL_R, z));
    }
  return merge(parts);
}

let blobMap = null;
let glowMap = null;
function spotTexture(stops) {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const r = g.createRadialGradient(32, 32, 2, 32, 32, 32);
  for (const [at, color] of stops) r.addColorStop(at, color);
  g.fillStyle = r;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

// The bodywork is the same whatever the car wears, so build it once.
let shells = null;
function shell() {
  shells ??= { hull: project(crease(hull(), 34), false), cabin: project(crease(cabin(), 40), true), glass: crease(cabin(0.007), 40) };
  return shells;
}

// How dirty a stage's own road makes a car that never leaves it: 0 clean, 1
// caked. Tarmac hardly at all, loose ground a fair bit. The rest is earned.
const ROAD_DIRT = { forest: 0.42, desert: 0.38, snow: 0.34, coast: 0.05, peaks: 0.4 };

/**
 * Dirt thrown up by the wheels, thickest low down and at the back.
 * splash is this run's own luck: where its pattern starts (x, y), which side
 * catches more (z) and how big the splats are (w).
 * Also marks the car in the picture's alpha, so motion blur leaves it sharp.
 */
function grubby(mat, key, grime, own = '', last = 'gl_FragColor.a = 0.;') {
  return inject(mat, key, {
    uniforms: grime, vertPars: 'varying vec3 vBody;', vert: [['begin_vertex', 'vBody = position;']],
    fragPars: `varying vec3 vBody; uniform vec3 mud; uniform vec4 splash; uniform float grimeLevel; float grime; ${NOISE}`,
    frag: [
      ['color_fragment', `
        { // The two sides of the car each get a pattern of their own.
          vec2 q = abs( normalize( cross( dFdx( vBody ), dFdy( vBody ) ) ).x ) > .5 ? vBody.zy + step( 0., vBody.x ) * 13. : vBody.xz + vBody.y * .6 + 29.;
          q += splash.xy;
          float splat = vnoise( q * vec2( 1.3, 1.9 ) * splash.w ) - .5, lean = splash.z * vBody.x;
          float low = smoothstep( .95, .12, vBody.y - splat * .5 - lean * .16 ), back = smoothstep( .6, -2.1, vBody.z - splat * 1.4 );
          float spat = vnoise( q * vec2( 5., 7. ) * splash.w ) * .55 + vnoise( q * 23. ) * .3 + vnoise( q * 61. ) * .15 - splat * .3 - lean * .08;
          // More dirt is both thicker and higher up the car.
          grime = min( 1., grimeLevel * 1.5 ) * smoothstep( .62, .3, spat - ( low * .55 + back * .22 - .18 ) + ( 1. - grimeLevel ) * .2 );
          grime = clamp( grime * ( .35 + .75 * low + .3 * back ), 0., .93 );
          diffuseColor.rgb = mix( diffuseColor.rgb, mud * ( .7 + .6 * vnoise( q * 90. ) ), grime ); }`],
      ['roughnessmap_fragment', 'roughnessFactor = mix( roughnessFactor, .95, grime );'],
      ...(own ? [['lights_physical_fragment', own]] : []),
      ['dithering_fragment', last],
    ],
  });
}
/** Unlit parts need the same mark. */
// three.js shares one shadow material between all plain things, and hands it the
// car's livery; it then holds on to that picture after the car has gone.
const bodyDepth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
const sharp = (mat) => inject(mat, 'sharp', { frag: [['dithering_fragment', 'gl_FragColor.a = 0.;']] });

/** A beam of light in dusty air. */
function beamMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    vertexShader: 'varying vec3 p, n, v; void main(){ p=position; n=normalMatrix*normal; vec4 m=modelViewMatrix*vec4(position,1.); v=-m.xyz; gl_Position=projectionMatrix*m; }',
    fragmentShader: `varying vec3 p, n, v; void main(){ float f=pow(abs(dot(normalize(n),normalize(v))),2.2); float a=exp(-p.z*.2)*smoothstep(0.,.25,p.z)*f; gl_FragColor=vec4(vec3(1.,.86,.62)*a*.34,0.); }`,
  });
}

// ------------------------------------------------------------------ model

export class CarModel {
  /** env: reflections of the stage's sky. sheet: livery size in pixels. wet: 0..1 */
  constructor(look, { ghost = false, env = null, sheet = 2048, mud = '#8a7355', night = false, region = 'forest', wet = 0 } = {}) {
    this.ghost = ghost;
    this.night = night;
    // A new car, and so a new pattern of mud, for every run. Only looks depend on it.
    const r = Math.random;
    this.grime = { mud: { value: new THREE.Color(mud).multiplyScalar(0.62) }, grimeLevel: { value: 0.03 }, splash: { value: new THREE.Vector4(r() * 40, r() * 40, r() * 2 - 1, 0.75 + r() * 0.6) } };
    this.roadDirt = ROAD_DIRT[region] * (1 + 0.6 * wet);
    this.sheet = sheet;
    this.root = new THREE.Group();
    this.root.rotation.order = 'YXZ';
    this.chassis = new THREE.Group();
    this.chassis.rotation.order = 'YXZ';
    this.root.add(this.chassis);
    this.owned = [];
    if (ghost) this.mats = { body: new THREE.MeshBasicMaterial({ color: '#d9f1ff', transparent: true, opacity: 0.3 }) };
    else {
      const std = (key, o) => grubby(new THREE.MeshStandardMaterial({ envMap: env, vertexColors: true, ...o }), key, this.grime);
      this.mats = {
        body: grubby(
          new THREE.MeshPhysicalMaterial({ envMap: env, envMapIntensity: 0.65, roughness: 1, metalness: 1, clearcoat: 1, clearcoatRoughness: 0.03, bumpScale: 5, shadowSide: THREE.DoubleSide, alphaTest: 0.5 }),
          'body', this.grime, 'material.clearcoat *= 1. - grime;',
        ),
        // Seen from inside, the body is plain dark metal round the windows.
        lining: sharp(new THREE.MeshBasicMaterial({ color: '#0b0c0e', side: THREE.BackSide, alphaTest: 0.5 })),
        inside: grubby(new THREE.MeshStandardMaterial({ envMap: env, envMapIntensity: 0.7, vertexColors: true, roughness: 0.6 }), 'inside', { ...this.grime, grimeLevel: { value: 0 } }),
        // Tinted glass: only its shine is added; what is behind it is dimmed.
        glass: grubby(new THREE.MeshStandardMaterial({
          envMap: env, envMapIntensity: 1.1, color: '#020304', roughness: 0.04, metalness: 0, transparent: true, opacity: 0.45, depthWrite: false,
          blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
        }), 'glass', this.grime, '', 'gl_FragColor.a = mix( opacity, 1., grime );'),
        trim: std('trim', { roughness: 0.42, metalness: 0.15, envMapIntensity: 0.9 }),
        wheel: std('wheel', { roughness: 0.48, metalness: 0.2, envMapIntensity: 1 }),
        well: sharp(new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide })),
        lamp: sharp(new THREE.MeshBasicMaterial({ vertexColors: true, color: new THREE.Color().setScalar(night ? 7 : 1.9) })),
        tail: sharp(new THREE.MeshBasicMaterial({ color: '#5c0d0b' })),
        glow: new THREE.SpriteMaterial({ map: (glowMap ??= spotTexture([[0, 'rgba(255,90,60,1)'], [0.3, 'rgba(255,40,25,.45)'], [1, 'rgba(255,20,10,0)']])), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }),
        blob: new THREE.MeshBasicMaterial({ map: (blobMap ??= spotTexture([[0, 'rgba(0,0,0,.75)'], [0.45, 'rgba(0,0,0,.55)'], [1, 'rgba(0,0,0,0)']])), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }),
      };
      // Darkens the ground right under the car, which seats it on the road
      // even when real shadows are switched off.
      this.blob = new THREE.Mesh(new THREE.PlaneGeometry(2.5, 4.9).rotateX(-Math.PI / 2).translate(0, 0.035, 0), this.mats.blob);
      this.blob.renderOrder = 3;
      this.root.add(this.blob);
    }
    this.setLook(look);
  }

  setLook(look) {
    for (const g of this.owned) g.dispose();
    this.owned = [];
    this.chassis.clear();
    this.wheels?.forEach((w) => this.root.remove(w));
    const { mats, ghost } = this;
    const mesh = (geo, mat, { cast = true, shared = false } = {}) => {
      if (!shared) this.owned.push(geo);
      const m = new THREE.Mesh(geo, mat);
      m.castShadow = cast && !ghost;
      if (ghost) m.renderOrder = 4;
      return m;
    };
    const shape = shell();
    for (const geo of [shape.hull, shape.cabin]) {
      const m = mesh(geo, mats.body, { shared: true });
      m.customDepthMaterial = bodyDepth;
      this.chassis.add(m);
    }
    this.wheelGeo = wheelGeometry(look.wheels);
    this.owned.push(this.wheelGeo);
    if (!ghost) {
      mats.body.map?.dispose();
      mats.body.roughnessMap?.dispose();
      mats.body.map = drawLivery(look, this.sheet);
      mats.body.roughnessMap = mats.body.metalnessMap = mats.body.bumpMap = drawLivery(look, this.sheet, true);
      mats.lining.map = mats.body.map;
      mats.body.needsUpdate = mats.lining.needsUpdate = true;
      const glass = mesh(shape.glass, mats.glass, { shared: true, cast: false });
      glass.renderOrder = 2;
      this.chassis.add(mesh(shape.cabin, mats.lining, { shared: true, cast: false }), mesh(crease(merge(cockpit(look)), 45), mats.inside, { cast: false }), glass);
      this.chassis.add(mesh(crease(merge(trimParts(look)), 40), mats.trim), mesh(wellGeometry(), mats.well), mesh(merge(lampParts(look)), mats.lamp, { cast: false }));
      const tail = [1, -1].flatMap((s) => [0.345, 0.485].map((x) => bent(rbox(0.128, 0.104, 0.035, '#fff', { x: s * (x + 0.02), y: 0.735, z: -1.974 }, { r: 0.018, n: 2, nx: 2 }))));
      this.chassis.add(mesh(merge(tail), mats.tail, { cast: false }));
      this.glows = [1, -1].map((s) => {
        const g = new THREE.Sprite(mats.glow);
        g.position.set(s * 0.45, 0.735, -2.04);
        g.scale.setScalar(0.95);
        g.renderOrder = 7;
        this.chassis.add(g);
        return g;
      });
      if (this.beam) this.chassis.add(this.beam, this.beam.target, this.rays);
    }
    const brake = ghost ? null : brakeGeometry();
    if (brake) this.owned.push(brake);
    this.wheels = [[1, 1], [-1, 1], [1, -1], [-1, -1]].map(([side, end]) => {
      const pivot = new THREE.Group();
      pivot.position.set(side * HALF_TRACK, WHEEL_R, end * AXLE);
      const spin = new THREE.Group();
      const m = mesh(this.wheelGeo, ghost ? mats.body : mats.wheel, { shared: true });
      if (side < 0) m.rotation.y = Math.PI; // the dished face goes outwards
      spin.add(m);
      pivot.add(spin);
      if (brake) {
        const b = mesh(brake, mats.trim, { shared: true, cast: false });
        if (side < 0) b.rotation.y = Math.PI;
        pivot.add(b);
      }
      pivot.front = end > 0;
      this.root.add(pivot);
      return pivot;
    });
  }

  /** Real light from the headlamps, for the night stage. */
  addHeadlight(shadows = true) {
    if (this.beam) return;
    this.beam = new THREE.SpotLight('#ffe6b8', 150, 170, 0.5, 0.85, 0.78);
    // Set high and aimed far, so the road ahead is lit and not only the bumper's shadow.
    this.beam.position.set(0, 1.35, 2.1);
    this.beam.target.position.set(0, 0.3, 24);
    if (shadows) {
      this.beam.castShadow = true;
      this.beam.shadow.mapSize.set(1024, 1024);
      this.beam.shadow.bias = -0.002;
      this.beam.shadow.camera.near = 1;
    }
    this.rays = new THREE.Group();
    this.raysMat = beamMaterial();
    this.raysGeo = new THREE.CylinderGeometry(1.9, 0.09, 13, 40, 1, true).rotateX(Math.PI / 2).translate(0, 0, 6.5);
    for (const x of [-0.42, 0.42]) {
      const m = new THREE.Mesh(this.raysGeo, this.raysMat);
      m.position.set(x, 0.587, 1.96);
      m.rotation.set(0.012, x * 0.05, 0);
      m.renderOrder = 6;
      this.rays.add(m);
    }
    this.chassis.add(this.beam, this.beam.target, this.rays);
  }

  /** Draw the car between its last two physics steps. */
  pose(car, alpha) {
    const p = car.prev;
    const mix = (k) => lerp(p[k], car[k], alpha);
    let dh = car.h - p.h;
    if (dh > Math.PI) dh -= Math.PI * 2;
    if (dh < -Math.PI) dh += Math.PI * 2;
    const y = mix('y');
    const pitch = mix('pitch');
    const roll = mix('roll');
    const moved = Math.hypot(mix('x') - this.root.position.x, mix('z') - this.root.position.z);
    if (moved < 8 && !car.air) this.getDirty(moved, car);
    this.root.position.set(mix('x'), y, mix('z'));
    this.root.rotation.set(-pitch, p.h + dh * alpha, -roll);
    // The springs move the body for real; this only leans it a touch further
    // against the road, so it still reads from the chase camera.
    const { ground } = car;
    const sh = Math.sin(car.h);
    const ch = Math.cos(car.h);
    const calm = car.air ? 0 : 1;
    this.dive = lerp(this.dive ?? 0, clamp(pitch - Math.atan(ground.sx * sh + ground.sz * ch), -0.09, 0.09) * calm, 0.3);
    this.lean = lerp(this.lean ?? 0, clamp(roll - Math.atan(-ground.sx * ch + ground.sz * sh), -0.1, 0.1) * calm, 0.3);
    this.chassis.position.y = 0.045;
    this.chassis.rotation.set(-this.dive * 0.7, 0, -this.lean * 0.6);
    const gap = y - ground.y;
    // Hands off the wheel, it stays near the middle while the car straightens.
    const turn = Math.abs(car.steer) > 0.05 ? mix('lock') : clamp(mix('lock'), -0.05, 0.05);
    this.wheels.forEach((w, i) => {
      // Every wheel follows the ground under it and hangs down in the air.
      w.position.y = WHEEL_R + lerp(p.wheelY[i], car.wheelY[i], alpha);
      w.rotation.y = w.front ? -turn : 0;
      w.children[0].rotation.x = w.front ? mix('wheelSpin') : mix('rearSpin');
    });
    if (this.ghost) return;
    const on = car.braking > 0.05 || car.hand;
    // Any brighter and the film burns them out to white.
    if (on) this.mats.tail.color.setRGB(this.night ? 1.7 : 2.4, 0.02, 0.015);
    else if (this.night) this.mats.tail.color.setRGB(0.7, 0.02, 0.015);
    else this.mats.tail.color.set('#5c0d0b');
    this.mats.glow.opacity = on ? 0.4 : 0;
    this.blob.visible = gap < 1.2;
    this.blob.position.y = -Math.max(0, gap - 0.02);
    this.mats.blob.opacity = clamp01(1 - gap / 1.2) * 0.8;
  }

  /**
   * Each surface has a level of dirt that the car drifts towards: quickly in
   * the rough beside the road, slowly on it. Back on a cleaner road the loose
   * stuff shakes off, more slowly still.
   */
  getDirty(metres, car) {
    const { grimeLevel } = this.grime;
    const off = car.ground.rough;
    const sliding = Math.min(1, Math.abs(car.slip) * 2);
    const most = lerp(Math.min(0.9, this.roadDirt * (1 + 0.35 * sliding)), 1, off);
    const over = grimeLevel.value > most ? 2600 : lerp(900, 130, off);
    grimeLevel.value += (most - grimeLevel.value) * (1 - Math.exp(-metres / over));
  }

  /** Place the see-through car from a ghost frame. */
  poseGhost(f) {
    this.root.position.set(f.x, f.y, f.z);
    this.root.rotation.set(-f.pitch, f.h, -f.roll);
  }

  dispose() {
    for (const g of this.owned) g.dispose();
    this.blob?.geometry.dispose();
    this.mats.body.map?.dispose();
    this.mats.body.roughnessMap?.dispose();
    this.raysMat?.dispose();
    this.raysGeo?.dispose();
    for (const m of Object.values(this.mats)) m.dispose();
    this.beam?.dispose();
    this.root.parent?.remove(this.root);
  }
}
