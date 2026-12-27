// Things that stand beside the road and do not grow: rocks, cliffs, huts,
// signs and the people watching.

import * as THREE from '../vendor/three.module.min.js';
import { makeRng, makeNoise, smoothstep, lerp, TAU } from './util.js';
import { box, cyl, cone, merge, paint, crease } from './shapes.js';

const mix = (a, b, t) => a.clone().lerp(b, t);
const shade = (c, f) => c.clone().multiplyScalar(f);
const white = new THREE.Color('#ffffff');

/** A boulder: a ball with flat faces split off it. */
function boulder(seed, color, { cuts = 13, squash = 0.8, detail = 6 } = {}) {
  const rng = makeRng(seed);
  const noise = makeNoise(seed);
  const planes = Array.from({ length: cuts }, () => {
    const u = rng.range(-1, 1);
    const a = rng() * TAU;
    const q = Math.sqrt(1 - u * u);
    return [Math.sin(a) * q, u, Math.cos(a) * q, rng.range(0.62, 0.92)];
  });
  const g = new THREE.IcosahedronGeometry(1, detail);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)];
    let r = 1;
    for (const [a, b, c, h] of planes) {
      const d = x * a + y * b + z * c;
      if (d > 0.01) r = Math.min(r, h / d);
    }
    r *= 1 + 0.05 * noise(x * 3 + z, y * 3 - z * 2);
    p.setXYZ(i, x * r, y * r * squash, z * r);
  }
  return paint(g, typeof color === 'function' ? color : () => color);
}

/** Layered cliffs: rings whose width changes with height, cut by gullies. */
function mesa(seed, colors) {
  const rng = makeRng(seed);
  const noise = makeNoise(seed);
  const cols = 84;
  const tall = rng.range(20, 27);
  const steps = [];
  for (let i = 0; i <= 30; i++) {
    const t = i / 30;
    const y = -4 + t * (tall + 4);
    // A skirt of fallen rock, then cliffs broken by ledges.
    const foot = lerp(15, 9.4, smoothstep(-0.02, 0.42, t));
    const ledge = 0.9 * smoothstep(0.55, 0.57, t) + 0.8 * smoothstep(0.78, 0.8, t);
    steps.push([y, (t < 0.42 ? foot : 9.4 - ledge - (t - 0.42) * 0.8), smoothstep(0.3, 0.5, t)]);
  }
  steps.push([tall + 0.35, 5, 0.6], [tall + 0.4, 0.01, 0]);
  const pos = [];
  const idx = [];
  steps.forEach(([y, r, cut]) => {
    for (let i = 0; i < cols; i++) {
      const a = (i / cols) * TAU;
      const [cx, cz] = [Math.sin(a), Math.cos(a)];
      const wide = 1 + 0.26 * noise(cx * 1.1 + seed, cz * 1.1);
      const gully = 1 - cut * 0.13 * Math.abs(noise(cx * 5 + 3, cz * 5 + y * 0.02)) * 1.7 - 0.05 * noise(cx * 9, cz * 9 + y * 0.25);
      pos.push(cx * r * wide * gully, y + 0.5 * noise(cx * 3, cz * 3 + 5) * cut, cz * r * wide * gully);
    }
  });
  for (let j = 0; j < steps.length - 1; j++)
    for (let i = 0; i < cols; i++) {
      const k = (i + 1) % cols;
      const [a, b, c, d] = [j * cols + i, j * cols + k, (j + 1) * cols + i, (j + 1) * cols + k];
      idx.push(a, b, c, b, d, c);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  paint(g, (x, y, z) => {
    const s = y * 0.36 + 0.5 * noise(x * 0.06, z * 0.06);
    const k = ((Math.floor(s) % colors.length) + colors.length) % colors.length;
    return mix(colors[k], colors[(k + 1) % colors.length], smoothstep(0.7, 1, s - Math.floor(s)));
  });
  return crease(g, 44);
}

/** A rock tube along a curve, lumpy, for arches. */
function lumpTube(points, radius, color, seed) {
  const noise = makeNoise(seed);
  const g = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p))), 44, 1, 22);
  const p = g.attributes.position;
  const n = g.attributes.normal;
  for (let i = 0; i < p.count; i++) {
    const t = Math.floor(i / 23) / 44;
    const [nx, ny, nz] = [n.getX(i), n.getY(i), n.getZ(i)];
    const r = radius(t) * (1 + 0.24 * noise(nx * 1.3 + t * 7, nz * 1.3 + ny * 1.1) + 0.08 * noise(nx * 4 + t * 20, ny * 4)) - 1;
    p.setXYZ(i, p.getX(i) + nx * r, p.getY(i) + ny * r, p.getZ(i) + nz * r);
  }
  return crease(paint(g, color), 50);
}

/** A stem with ribs, domed at the end, along a path. */
function ribbed(path, r, ribs, dark, lit) {
  const cols = ribs * 4;
  const curve = new THREE.CatmullRomCurve3(path.map((p) => new THREE.Vector3(...p)));
  const rows = 14;
  const pos = [];
  const col = [];
  const idx = [];
  const side = new THREE.Vector3();
  const fwd = new THREE.Vector3();
  for (let j = 0; j <= rows; j++) {
    const t = j / rows;
    const at = curve.getPointAt(t);
    const dir = curve.getTangentAt(t);
    side.set(0, 0, 1);
    fwd.crossVectors(dir, side).normalize();
    side.crossVectors(fwd, dir).normalize();
    const dome = Math.sqrt(Math.max(0, 1 - Math.max(0, (t - 0.86) / 0.14) ** 2));
    for (let i = 0; i < cols; i++) {
      const a = (i / cols) * TAU;
      const rib = 0.5 + 0.5 * Math.cos(a * ribs);
      const q = r * (0.86 + 0.16 * rib) * dome;
      const v = at.clone().addScaledVector(fwd, Math.sin(a) * q).addScaledVector(side, Math.cos(a) * q);
      pos.push(v.x, v.y, v.z);
      const c = mix(dark, lit, rib);
      col.push(c.r, c.g, c.b);
    }
  }
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols; i++) {
      const k = (i + 1) % cols;
      const [a, b, c, d] = [j * cols + i, j * cols + k, (j + 1) * cols + i, (j + 1) * cols + k];
      idx.push(a, c, b, b, c, d);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  return g;
}

/** Someone by the road. The coat is white, so each one's own colour shows. */
function spectator(skin, legs, hair, pose) {
  const limb = (r0, r1, h, c, at) => cyl(r0, r1, h, 9, c, at);
  const ball = (r, c, at, sy = 1) => {
    const g = paint(new THREE.SphereGeometry(r, 12, 9), c);
    return g.scale(1, sy, 1).translate(at.x ?? 0, at.y ?? 0, at.z ?? 0);
  };
  const parts = [];
  for (const s of [-1, 1]) {
    parts.push(limb(0.085, 0.062, 0.8, legs, { x: s * 0.1, y: 0.44, rz: s * 0.03 }), box(0.11, 0.09, 0.26, '#2a2523', { x: s * 0.115, y: 0.045, z: 0.04 }));
    // Arms: up and waving, or one up with a phone.
    const up = pose === 0 || (pose === 1 && s > 0);
    if (up) parts.push(limb(0.045, 0.06, 0.34, '#ffffff', { x: s * 0.27, y: 1.52, rz: -s * 0.5 }), limb(0.036, 0.045, 0.3, '#ffffff', { x: s * 0.38, y: 1.8, rz: -s * 0.16 }), ball(0.05, skin, { x: s * 0.41, y: 1.98 }));
    else parts.push(limb(0.045, 0.06, 0.34, '#ffffff', { x: s * 0.25, y: 1.24, rz: s * 0.32 }), limb(0.036, 0.045, 0.28, '#ffffff', { x: s * 0.2, y: 1.12, z: 0.13, rx: -1.15, rz: s * 0.2 }), ball(0.05, skin, { x: s * 0.13, y: 1.17, z: 0.27 }));
  }
  parts.push(
    paint(new THREE.CapsuleGeometry(0.17, 0.36, 5, 14), '#ffffff').scale(1.12, 1, 0.76).translate(0, 1.14, 0),
    limb(0.055, 0.06, 0.12, skin, { y: 1.5 }), ball(0.115, skin, { y: 1.64 }, 1.18), ball(0.122, hair, { y: 1.675, z: -0.02 }, 1.05),
  );
  return crease(merge(parts), 60);
}

/** Models by type; each entry is { geo, kind } where kind picks its material. */
export function makeProps(c, region) {
  const snowy = region === 'snow';
  const out = {};
  const put = (type, kind, geos) => (out[type] = geos.map((geo) => ({ geo, kind })));
  const rockC = mix(c.rock, white, 0.12);
  put('rock', 'rock', [2, 5, 9].map((s) => crease(merge([boulder(s, rockC, {}).translate(0, 0.3, 0), boulder(s + 3, shade(rockC, 0.92), { detail: 4 }).scale(0.45, 0.45, 0.45).translate(0.95, 0.1, 0.4), boulder(s + 6, rockC, { detail: 3 }).scale(0.22, 0.22, 0.22).translate(-0.8, 0.05, 0.75)]), 26)));
  put('log', 'solid', [crease(merge([
    cyl(0.3, 0.34, 3.6, 16, (x, y) => shade(c.bark, 0.8 + 0.4 * Math.abs(Math.sin(x * 40 + y * 3))), { rz: Math.PI / 2, y: 0.3 }), cyl(0.26, 0.26, 3.64, 16, '#b58d5e', { rz: Math.PI / 2, y: 0.32 }),
    cyl(0.27, 0.3, 3.2, 16, (x) => shade(c.bark, 0.7 + 0.4 * Math.abs(Math.sin(x * 40))), { rz: Math.PI / 2, y: 0.28, z: 0.62 }), cyl(0.23, 0.23, 3.24, 16, '#a87f52', { rz: Math.PI / 2, y: 0.3, z: 0.62 }),
  ]), 40)]);
  put('drift', 'snow', [4, 9].map((s) => crease(paint(boulder(s, white, { cuts: 0, squash: 0.3, detail: 5 }).scale(1.7, 1, 1.25), '#eef3f8'), 80)));

  const lit = mix(c.leafA, c.leafB, 0.75).lerp(white, 0.08);
  const dark = shade(c.leafA, 0.62);
  const cactus = (arms) => crease(merge([
    ribbed([[0, -0.2, 0], [0.02, 1.8, 0], [0, 3.7, 0]], 0.33, 13, dark, lit),
    ...arms.map(([s, y, h]) => ribbed([[s * 0.2, y, 0], [s * 0.72, y + 0.04, 0], [s * 0.92, y + 0.4, 0], [s * 0.94, y + 0.4 + h, 0]], 0.19, 10, dark, lit)),
  ]), 60);
  put('cactus', 'solid', [cactus([[1, 1.3, 1.2], [-1, 1.8, 0.8]]), cactus([[-1, 1.1, 1.5]]), cactus([])]);

  const strata = [shade(c.rock, 0.95), mix(c.rock, c.groundA, 0.3), shade(c.rock, 1.12), mix(c.rock, c.groundA, 0.65), shade(c.rock, 0.82), mix(c.rock, white, 0.16)];
  put('mesa', 'rock', [mesa(3, strata), mesa(12, strata)]);
  put('arch', 'rock', [lumpTube([[-8.5, -3, 0], [-7.6, 4, 0.4], [-5.4, 10, 0], [0, 13.2, -0.4], [5.2, 10.4, 0], [7.4, 4, 0.3], [8.6, -3, 0]], (t) => 3.1 - 1.5 * Math.sin(Math.PI * t), (x, y) => strata[Math.abs(Math.floor(y * 0.5)) % strata.length], 5)]);

  const hut = (wall, roof) => {
    const plank = (x, y) => shade(new THREE.Color(wall), 0.88 + 0.16 * Math.abs(Math.sin(Math.floor((x + y * 0) * 5) * 12.9)));
    const slats = Array.from({ length: 18 }, (_, i) => box(0.19, 2.4, 0.05, plank(i / 5, 0), { x: -1.7 + i * 0.2, y: 1.65, z: 1.5 }));
    const thatch = [0, 1, 2, 3].map((i) => cone(3.25 - i * 0.72, 0.95, 24, (x, y) => shade(new THREE.Color(roof), (y > 0 ? 1.05 : 0.72) * (0.9 + 0.2 * Math.abs(Math.sin(x * 17)))), { y: 3.25 + i * 0.48, ry: i * 0.3 }));
    return crease(merge([
      box(3.6, 2.5, 2.96, wall, { y: 1.6 }), ...slats, box(4.6, 0.16, 4.8, '#b39b78', { y: 0.32, z: 0.7 }), ...[-2.1, 2.1].flatMap((x) => [-1.4, 2.9].map((z) => cyl(0.07, 0.08, 3.1, 8, '#8a7355', { x, y: 1.5, z }))),
      box(1, 1.95, 0.08, '#5b7f83', { y: 1.35, z: 1.55 }), box(0.9, 0.8, 0.08, '#23363d', { x: 1.15, y: 1.9, z: 1.55 }), box(1.02, 0.07, 0.12, '#f1ece0', { x: 1.15, y: 1.46, z: 1.57 }), box(1.02, 0.07, 0.12, '#f1ece0', { x: 1.15, y: 2.33, z: 1.57 }),
      ...thatch,
    ]), 34);
  };
  put('hut', 'solid', [hut('#e9dfc9', '#b2905c'), hut('#8fc1c4', '#a88a5a'), hut('#e8b7a0', '#b59460')]);
  const bands = ['#f1eee6', '#b83227', '#f1eee6', '#b83227', '#f1eee6'];
  put('lighthouse', 'solid', [crease(merge([
    boulder(2, shade(c.rock, 0.8), {}).scale(7, 4, 7).translate(0, -0.6, 0), cyl(3.2, 3.8, 2, 36, '#d8d2c0', { y: 2.2 }),
    ...bands.map((b, i) => cyl(2 - i * 0.2, 2.2 - i * 0.2, 3.4, 40, b, { y: 4.6 + i * 3.4 })), ...[6, 11.5, 16].map((y, i) => box(0.5, 0.9, 0.2, '#1c2a30', { y, z: 1.95 - i * 0.32 })),
    cyl(1.9, 1.7, 0.3, 36, '#2c3034', { y: 20.1 }), ...Array.from({ length: 16 }, (_, i) => cyl(0.03, 0.03, 0.9, 5, '#2c3034', { x: Math.sin((i / 16) * TAU) * 1.75, y: 20.6, z: Math.cos((i / 16) * TAU) * 1.75 })),
    paint(new THREE.TorusGeometry(1.75, 0.04, 6, 40).rotateX(Math.PI / 2), '#2c3034').translate(0, 21.05, 0), cyl(0.95, 0.95, 1.7, 20, new THREE.Color(7, 4.6, 1.9), { y: 21 }), cone(1.35, 1.2, 28, '#a82d23', { y: 22.4 }),
  ]), 36)]);

  const column = (s) => {
    const rng = makeRng(s);
    const parts = [];
    for (let q = -2; q <= 2; q++)
      for (let r = Math.max(-2, -q - 2); r <= Math.min(2, -q + 2); r++) {
        const far = Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r));
        if (far === 2 && rng() < 0.35) continue;
        const h = rng.range(2.2, 6.2) * [1.15, 0.85, 0.38][far];
        const col = shade(rockC, rng.range(0.75, 1.15));
        const [x, z] = [0.62 * 1.5 * q * 0.667, 0.62 * Math.sqrt(3) * (r + q / 2) * 0.667];
        parts.push(cyl(0.385, 0.42, h + 1, 6, col, { x, z, y: h / 2 - 0.5, ry: Math.PI / 6, rz: rng.range(-0.02, 0.02) }), cyl(0.33, 0.385, 0.06, 6, shade(col, 1.2), { x, z, y: h + 0.03, ry: Math.PI / 6 }));
      }
    return merge(parts);
  };
  put('column', 'rock', [column(1), column(4), column(8)]);
  const hot = new THREE.Color(9, 2.1, 0.35);
  put('vent', 'rock', [crease(merge([
    cyl(0.5, 1.7, 1.1, 26, (x, y, z) => shade(c.rock, 0.85 + 0.25 * Math.sin(Math.atan2(x, z) * 9)), { y: 0.45 }), cyl(0.42, 0.46, 0.08, 20, hot, { y: 0.98 }),
    ...[0.4, 2.2, 4.1].map((a) => box(0.07, 0.9, 0.05, new THREE.Color(5, 0.9, 0.12), { x: Math.sin(a) * 0.98, y: 0.62, z: Math.cos(a) * 0.98, rx: -0.75 * Math.cos(a), rz: 0.75 * Math.sin(a) })),
    boulder(3, shade(c.rock, 1.2), { detail: 3 }).scale(0.4, 0.4, 0.4).translate(1.6, 0.1, 0),
  ]), 40)]);

  put('fan', 'crowd', [spectator('#dba383', '#2f3a4e', '#3a2618', 0), spectator('#7d5138', '#4a4238', '#17110d', 1), spectator('#c48c66', '#23272d', '#6b4a2a', 2), spectator('#e6b79a', '#5a6270', '#b98d4e', 0)]);

  const chevron = (flip) => {
    const s = flip ? -1 : 1;
    const parts = [...[-0.75, 0.75].map((x) => cyl(0.045, 0.045, 1.7, 10, '#8b9095', { x, y: 0.7, z: -0.04 })), box(2.1, 0.86, 0.045, '#c4261c', { y: 1.15 }), box(2.14, 0.9, 0.03, '#e9e7e0', { y: 1.15, z: -0.012 })];
    // Seen by the driver, who looks at the board's +z face from in front.
    for (const x of [-0.6, 0, 0.6]) for (const v of [1, -1]) parts.push(box(0.46, 0.16, 0.02, '#f7f5ee', { x, y: 1.15 + v * 0.15, z: 0.03, rz: -v * s * 0.75 }));
    return merge(parts);
  };
  put('chevron', 'sign', [chevron(false), chevron(true)]);
  if (snowy) out.rock.forEach((r) => (r.kind = 'rock'));
  return out;
}
