// Everything that grows. Leaves and needles are drawn on a canvas, then hung on
// trees as cards; far trees are photographs of the near ones; grass is grown on
// the graphics chip in a square that follows the camera.

import * as THREE from '../vendor/three.module.min.js';
import { NOISE, eye, time, inject, offstage } from './gfx.js';
import { TAU, clamp, lerp, makeRng } from './util.js';

// ------------------------------------------------------------ leaf pictures

// Corners of the leaf sheet: what is drawn in each.
const BRANCH = [0, 0];
const LEAVES = [0.5, 0];
const BARK = [0, 0.5];
const FROND = [0.5, 0.5];

function drawBranch(g, s, rng, region, colors) {
  // Snowy branches carry two colours, so theirs are painted in here.
  const own = region === 'snow' ? colors.leafB.clone().multiplyScalar(1.5).convertLinearToSRGB() : { r: 0.96, g: 1, b: 0.86 };
  const tone = () => {
    const v = rng.range(120, 235);
    return `rgb(${v * own.r},${v * own.g},${v * own.b})`;
  };
  const needles = (x0, y0, x1, y1, len) => {
    const n = Math.hypot(x1 - x0, y1 - y0) / (s * 0.0052);
    const a = Math.atan2(y1 - y0, x1 - x0);
    for (let i = 0; i < n; i++) {
      const t = i / n;
      const l = len * (1.05 - t * 0.55) * rng.range(0.75, 1.15);
      for (const side of [-1, 1]) {
        const b = a + side * rng.range(0.42, 0.85);
        const [x, y] = [lerp(x0, x1, t), lerp(y0, y1, t)];
        g.strokeStyle = tone();
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(x + Math.cos(b) * l, y + Math.sin(b) * l);
        g.stroke();
      }
    }
  };
  g.lineCap = 'round';
  const base = s * 0.985;
  for (let pass = 0; pass < 2; pass++)
    for (let i = 0; i < 17; i++) {
      const t = i / 17;
      const y = lerp(base - s * 0.03, s * 0.12, t);
      for (const side of [-1, 1]) {
        const l = s * (0.4 * (1 - t) ** 0.75 + 0.05) * rng.range(0.82, 1.08);
        const a = -Math.PI / 2 + side * lerp(1.02, 0.6, t) * rng.range(0.9, 1.1);
        g.lineWidth = s * 0.006;
        needles(s / 2, y, s / 2 + Math.cos(a) * l, y + Math.sin(a) * l, s * 0.062);
        if (region === 'snow' && pass)
          for (let k = 0; k < 9; k++) {
            const [q, v] = [rng() ** 0.8, rng.range(168, 196)];
            g.fillStyle = `rgb(${v * 0.95},${v * 0.98},${v * 1.03})`;
            g.beginPath();
            g.ellipse(s / 2 + Math.cos(a) * l * q, y + Math.sin(a) * l * q, s * rng.range(0.014, 0.034), s * rng.range(0.009, 0.018), a, 0, TAU);
            g.fill();
          }
      }
    }
  g.lineWidth = s * 0.006;
  needles(s / 2, base, s / 2, s * 0.05, s * 0.05);
  g.strokeStyle = '#8d7a63';
  g.lineWidth = s * 0.012;
  g.beginPath();
  g.moveTo(s / 2, s);
  g.lineTo(s / 2, s * 0.2);
  g.stroke();
}

function leaf(g, x, y, a, l, w, fill, rib) {
  g.save();
  g.translate(x, y);
  g.rotate(a);
  g.fillStyle = fill;
  g.beginPath();
  g.moveTo(0, 0);
  g.bezierCurveTo(l * 0.3, -w, l * 0.75, -w * 0.8, l, 0);
  g.bezierCurveTo(l * 0.75, w * 0.8, l * 0.3, w, 0, 0);
  g.fill();
  g.strokeStyle = rib;
  g.lineWidth = Math.max(0.6, l * 0.03);
  g.beginPath();
  g.moveTo(0, 0);
  g.lineTo(l * 0.9, 0);
  g.stroke();
  g.restore();
}

function drawLeaves(g, s, rng) {
  g.strokeStyle = '#6d6250';
  for (let i = 0; i < 9; i++) {
    const a = rng() * TAU;
    g.lineWidth = s * 0.008;
    g.beginPath();
    g.moveTo(s / 2, s / 2);
    g.lineTo(s / 2 + Math.cos(a) * s * 0.36, s / 2 + Math.sin(a) * s * 0.36);
    g.stroke();
  }
  const n = 250;
  for (let i = 0; i < n; i++) {
    const a = rng() * TAU;
    // Clumped, so there are gaps to see the sky through.
    const lobe = 0.8 + 0.2 * Math.sin(a * 5 + 1) + 0.1 * Math.sin(a * 9);
    const r = Math.sqrt(rng()) * s * 0.41 * lobe;
    const v = lerp(105, 240, (i / n) ** 1.2) * rng.range(0.85, 1.05);
    const warm = rng.range(0.94, 1.06);
    leaf(g, s / 2 + Math.cos(a) * r, s / 2 + Math.sin(a) * r, a + rng.range(-1.1, 1.1), s * rng.range(0.062, 0.1), s * rng.range(0.018, 0.03), `rgb(${clamp(v * warm, 0, 255)},${v},${v * 0.8})`, `rgba(255,255,230,.35)`);
  }
}

function drawBark(g, s, rng) {
  g.fillStyle = '#8f8a84';
  g.fillRect(0, 0, s, s);
  for (let i = 0; i < 620; i++) {
    const x = rng() * s;
    const y = rng() * s;
    const v = rng.range(50, 215);
    g.strokeStyle = `rgba(${v},${v * 0.96},${v * 0.92},.5)`;
    g.lineWidth = rng.range(1, s * 0.016);
    const l = rng.range(0.04, 0.2) * s;
    for (const o of [0, -s, s]) {
      g.beginPath();
      g.moveTo(x, y + o);
      g.quadraticCurveTo(x + rng.range(-1, 1) * s * 0.01, y + l / 2 + o, x, y + l + o);
      g.stroke();
    }
  }
}

function drawFrond(g, s, rng, region) {
  if (region === 'coast') {
    // Palm: a rib with long thin fingers.
    for (let i = 0; i < 34; i++) {
      const t = i / 33;
      const y = lerp(s * 0.97, s * 0.06, t);
      const l = s * (0.14 + 0.36 * Math.sin(Math.PI * (0.18 + t * 0.78))) * rng.range(0.78, 1.1);
      for (const side of [-1, 1]) {
        const v = rng.range(110, 240);
        leaf(g, s / 2, y, -Math.PI / 2 + side * lerp(1.15, 0.45, t) + rng.range(-0.1, 0.1), l, s * 0.0125, `rgb(${v},${v},${v * 0.8})`, 'rgba(255,255,220,.3)');
      }
    }
    g.strokeStyle = '#c9bf92';
    g.lineWidth = s * 0.014;
    g.beginPath();
    g.moveTo(s / 2, s);
    g.lineTo(s / 2, s * 0.05);
    g.stroke();
  } else if (region === 'forest') {
    // Fern: a frond of little fronds.
    for (let i = 0; i < 24; i++) {
      const t = i / 23;
      const y = lerp(s * 0.95, s * 0.05, t);
      const l = s * (0.4 * Math.sin(Math.PI * (0.22 + t * 0.76)) + 0.02);
      for (const side of [-1, 1])
        for (let k = 1; k <= 11; k++) {
          const v = rng.range(150, 240);
          const x = s / 2 + (side * l * k) / 11;
          const up = y - l * 0.32 * (k / 11);
          for (const q of [-1, 1]) leaf(g, x, up, -Math.PI / 2 + side * 0.6 + q * 0.9, s * 0.034 * (1.15 - k / 13), s * 0.01, `rgb(${v * 0.95},${v},${v * 0.75})`, 'rgba(255,255,220,.2)');
        }
    }
  } else {
    // A clump of long grass.
    for (let i = 0; i < 90; i++) {
      const x = s / 2 + rng.range(-0.09, 0.09) * s;
      const lean = rng.range(-1, 1);
      const h = s * rng.range(0.45, 0.95);
      const v = rng.range(120, 245);
      g.fillStyle = `rgb(${v},${v * 0.98},${v * 0.86})`;
      const w = s * rng.range(0.004, 0.009);
      const [tx, ty] = [x + lean * s * 0.42, s - h * (1 - Math.abs(lean) * 0.25)];
      const [mx, my] = [x + lean * s * 0.1, s - h * 0.6];
      g.beginPath();
      g.moveTo(x - w, s);
      g.quadraticCurveTo(mx - w, my, tx, ty);
      g.quadraticCurveTo(mx + w, my, x + w, s);
      g.fill();
    }
  }
}

function leafSheet(region, colors, size, anisotropy) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d', { willReadFrequently: true });
  const half = size / 2;
  const rng = makeRng(41);
  for (const [[u, v], draw] of [[BRANCH, drawBranch], [LEAVES, drawLeaves], [BARK, drawBark], [FROND, drawFrond]]) {
    g.save();
    g.beginPath();
    g.rect(u * size, v * size, half, half);
    g.clip();
    g.translate(u * size, v * size);
    draw(g, half, rng, region, colors);
    g.restore();
  }
  const { data } = g.getImageData(0, 0, size, size);
  // Give clear pixels the colour of leaves, or every edge gets a dark outline.
  for (let i = 0; i < data.length; i += 4) if (data[i + 3] < 8) data.set([176, 180, 150, 0], i);
  const t = new THREE.DataTexture(new Uint8Array(data.buffer), size, size);
  t.colorSpace = THREE.SRGBColorSpace;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.anisotropy = anisotropy;
  t.needsUpdate = true;
  return t;
}

// ------------------------------------------------------------------ models

/** Gathers cards and tubes into one geometry. move = how far the wind takes it. */
class Growth {
  constructor() {
    this.pos = [];
    this.nor = [];
    this.col = [];
    this.uv = [];
    this.move = [];
    this.idx = [];
  }
  vert(p, n, c, shade, u, v, move) {
    const l = Math.hypot(...n) || 1;
    this.pos.push(...p);
    this.nor.push(n[0] / l, n[1] / l, n[2] / l);
    this.col.push(c.r * shade, c.g * shade, c.b * shade);
    this.uv.push(u, v);
    this.move.push(move);
    return this.move.length - 1;
  }
  /** A tapering tube along a path. */
  tube(path, radii, sides, c, move = 0, stretch = 0.5) {
    const from = this.move.length;
    let along = 0;
    path.forEach((p, i) => {
      if (i) along += Math.hypot(...p.map((a, k) => a - path[i - 1][k]));
      for (let s = 0; s <= sides; s++) {
        const a = (s / sides) * TAU;
        const n = [Math.sin(a), 0.1, Math.cos(a)];
        const v = Math.abs(((along * stretch) % 2) - 1); // up and down the sheet, so it never wraps
        this.vert([p[0] + n[0] * radii[i], p[1], p[2] + n[2] * radii[i]], n, c, i ? 1 : 0.6, BARK[0] + 0.01 + (s / sides) * 0.48, BARK[1] + 0.01 + v * 0.48, (move * i) / path.length);
      }
    });
    const w = sides + 1;
    for (let i = 0; i < path.length - 1; i++)
      for (let s = 0; s < sides; s++) {
        const a = from + i * w + s;
        this.idx.push(a, a + 1, a + w, a + 1, a + w + 1, a + w);
      }
  }
  /** Half or whole strips of the sheet, following a spine, folded like a roof. */
  frond(spine, side, width, drop, cell, c, { shade = [1, 1], normal, move = [0, 1], fold = true }) {
    const n = spine.length;
    for (const s of fold ? [-1, 1] : [0]) {
      const from = this.move.length;
      spine.forEach((p, i) => {
        const t = i / (n - 1);
        const v = cell[1] + 0.495 - t * 0.49;
        const sh = lerp(shade[0], shade[1], t);
        const m = lerp(move[0], move[1], t * t);
        const edges = fold ? [[0, 0.25], [s, 0.25 + s * 0.245]] : [[-1, 0.005], [1, 0.495]];
        for (const [e, u] of edges) {
          const q = [p[0] + side[0] * width * e, p[1] - Math.abs(e) * drop * (fold ? 1 : 0), p[2] + side[2] * width * e];
          this.vert(q, normal(q, e), c, sh, cell[0] + u, v, m);
        }
      });
      for (let i = 0; i < n - 1; i++) {
        const a = from + i * 2;
        this.idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
  }
  /** One square card facing a given way. */
  card(p, n, size, spin, cell, c, shade, normal, move) {
    const l = Math.hypot(...n) || 1;
    const f = n.map((a) => a / l);
    const ref = Math.abs(f[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
    let x = [ref[1] * f[2] - ref[2] * f[1], ref[2] * f[0] - ref[0] * f[2], ref[0] * f[1] - ref[1] * f[0]];
    const m = Math.hypot(...x);
    x = x.map((a) => a / m);
    const y = [f[1] * x[2] - f[2] * x[1], f[2] * x[0] - f[0] * x[2], f[0] * x[1] - f[1] * x[0]];
    const [cs, sn] = [Math.cos(spin) * size, Math.sin(spin) * size];
    const at = [];
    for (const [u, v] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const [a, b] = [u * cs - v * sn, u * sn + v * cs];
      const q = p.map((o, k) => o + x[k] * a + y[k] * b);
      at.push(this.vert(q, normal(q), c, shade(q), cell[0] + 0.25 + u * 0.245, cell[1] + 0.25 - v * 0.245, move));
    }
    this.idx.push(at[0], at[1], at[2], at[1], at[3], at[2]);
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('move', new THREE.Float32BufferAttribute(this.move, 1));
    g.setIndex(this.idx);
    g.computeBoundingBox();
    return g;
  }
}

const mix = (a, b, t) => a.clone().lerp(b, t);

/** level 0 is for close by, 1 for further off. The shape must match. */
function pine(c, seed, h, w, level, snowy) {
  const rng = makeRng(seed);
  const g = new Growth();
  const bare = h * 0.15;
  const lean = rng.range(-0.02, 0.02) * h;
  g.tube([[0, -0.4, 0], [lean * 0.3, h * 0.45, 0], [lean, h * 0.97, 0]], [h * 0.021, h * 0.014, 0.02], level ? 4 : 8, mix(c.bark, new THREE.Color('#7a6a5c'), 0.3), 0.3);
  const whorls = level ? 11 : 21;
  for (let i = 0; i < whorls; i++) {
    const f = i / (whorls - 1);
    const y = lerp(bare, h * 0.965, f ** 0.92);
    const reach = w * ((1 - f) ** 0.82 + 0.05) * (i === 0 ? 0.8 : 1);
    const n = Math.round(lerp(level ? 7 : 9, level ? 4 : 5, f));
    for (let b = 0; b < n; b++) {
      const a = (b / n) * TAU + i * 2.4 + rng.range(-0.25, 0.25);
      const l = reach * rng.range(0.8, 1.16);
      const [s, k] = [Math.sin(a), Math.cos(a)];
      const rise = lerp(-0.1, 0.55, f);
      const at = (t, dy) => [lean * (y / h) + s * l * t, y + dy * l + rng.range(-0.02, 0.02) * l, k * l * t];
      const spine = level ? [at(0.02, 0), at(1, rise * 0.7 - 0.36)] : [at(0.02, 0), at(0.55, rise * 0.55 - 0.08), at(1.02, rise * 0.7 - 0.36)];
      const col = snowy ? new THREE.Color(1, 1, 1).multiplyScalar(rng.range(0.82, 1.02)) : mix(c.leafA, c.leafB, clamp(f * 0.6 + rng.range(-0.15, 0.35), 0, 1));
      g.frond(spine, [k, 0, -s], l * (level ? 0.66 : 0.56), l * 0.34, BRANCH, col, {
        shade: [0.34 + f * 0.25, 0.95 + f * 0.25], move: [0.1 + f * 0.3, 0.5 + f * 0.5],
        normal: (q) => [q[0] * 1.1, reach * 0.55 + (snowy ? reach * 0.4 : 0), q[2] * 1.1],
      });
    }
  }
  return g.build();
}

function broadleaf(c, seed, h, w, level) {
  const rng = makeRng(seed);
  const g = new Growth();
  const pale = seed % 2;
  const bark = pale ? new THREE.Color('#b9b2a4') : mix(c.bark, new THREE.Color('#7c7063'), 0.35);
  const fork = h * (pale ? 0.42 : 0.3);
  g.tube([[0, -0.4, 0], [0.06 * h * rng.range(-1, 1) * 0.4, fork * 0.6, 0], [0, fork, 0], [0, h * 0.75, 0]], [h * 0.03, h * 0.021, h * 0.018, h * 0.006], level ? 4 : 8, bark, 0.3);
  const mid = [0, h * 0.66, 0];
  const lumps = [[0, h * 0.86, 0, 0.62]];
  const around = 6;
  for (let i = 0; i < around; i++) {
    const a = (i / around) * TAU + rng.range(-0.3, 0.3);
    const low = i % 2;
    lumps.push([Math.sin(a) * w * (low ? 0.6 : 0.5), h * (low ? rng.range(0.46, 0.54) : rng.range(0.66, 0.74)), Math.cos(a) * w * (low ? 0.6 : 0.5), rng.range(0.52, 0.66)]);
  }
  lumps.push([0, h * 0.62, 0, 0.75]);
  for (const [x, y, z, r0] of lumps) {
    const r = r0 * w;
    if (!level) g.tube([[0, fork * 0.9, 0], [x * 0.5, lerp(fork, y, 0.6), z * 0.5], [x, y, z]], [h * 0.012, h * 0.008, 0.02], 4, bark, 0.5);
    const n = level ? 6 : 17;
    const tone = mix(c.leafA, c.leafB, rng.range(0.15, 1));
    for (let i = 0; i < n; i++) {
      // Even spread over a ball.
      const u = 1 - (2 * (i + 0.5)) / n;
      const a = i * 2.39996 + rng() * 0.6;
      const q = Math.sqrt(1 - u * u);
      const d = [Math.sin(a) * q, u, Math.cos(a) * q];
      const p = [x + d[0] * r * 0.72, y + d[1] * r * 0.62, z + d[2] * r * 0.72];
      const col = mix(tone, c.leafB, rng.range(0, 0.4));
      g.card(p, [d[0] + rng.range(-0.5, 0.5), d[1] * 0.7 + rng.range(-0.3, 0.5), d[2] + rng.range(-0.5, 0.5)], r * (level ? 0.98 : 0.66), rng() * TAU, LEAVES, col,
        (v) => clamp(0.42 + 0.62 * ((v[1] - h * 0.34) / (h * 0.62)) + 0.22 * (Math.hypot(v[0], v[2]) / w - 0.5), 0.28, 1.12),
        (v) => [v[0] - mid[0] + (v[0] - x) * 0.7, v[1] - mid[1] + (v[1] - y) * 0.7 + w * 0.25, v[2] - mid[2] + (v[2] - z) * 0.7], 0.75);
    }
  }
  return g.build();
}

function palm(c, seed, h, bend, level) {
  const rng = makeRng(seed);
  const g = new Growth();
  const path = [];
  const seg = level ? 4 : 9;
  for (let i = 0; i <= seg; i++) {
    const t = i / seg;
    path.push([bend * t * t * 1.4, h * t - 0.3 * (i === 0), bend * 0.2 * Math.sin(t * 3)]);
  }
  g.tube(path, path.map((_, i) => 0.13 + 0.12 * (1 - i / seg) ** 3 + (i === seg ? 0.04 : 0)), level ? 5 : 9, mix(c.bark, new THREE.Color('#a89a86'), 0.5), 0.6, 1.1);
  const top = path[seg];
  const n = level ? 15 : 26;
  for (let i = 0; i < n; i++) {
    const a = i * 2.39996;
    const old = i / n; // the lowest fronds are the oldest
    const l = rng.range(2.5, 3.2) * (0.72 + 0.34 * Math.sin(Math.PI * (0.15 + old * 0.65)));
    const lift = lerp(1.35, -0.75, old ** 0.9);
    const [s, k] = [Math.sin(a), Math.cos(a)];
    const spine = [];
    const steps = level ? 3 : 6;
    for (let q = 0; q <= steps; q++) {
      const t = q / steps;
      spine.push([top[0] + s * l * t * (1 - 0.12 * t), top[1] + l * (lift * t * 0.72 - t * t * (0.62 + lift * 0.3)), top[2] + k * l * t * (1 - 0.12 * t)]);
    }
    const col = mix(c.leafA, c.leafB, rng.range(0.1, 0.95));
    if (old > 0.85) col.lerp(new THREE.Color('#a98a4c'), 0.6);
    const dim = lerp(1.05, 0.7, old);
    g.frond(spine, [k, 0, -s], l * 0.36, l * 0.16, FROND, col, { shade: [0.42 * dim, 1.08 * dim], move: [0.6, 1.5], normal: (p, e) => [(p[0] - top[0]) * 0.42 + k * e * 0.75, 0.75 + lift * 0.4, (p[2] - top[2]) * 0.42 - s * e * 0.75] });
  }
  return g.build();
}

function bush(c, seed, dry) {
  const rng = makeRng(seed);
  const g = new Growth();
  const n = 15;
  for (let i = 0; i < n; i++) {
    const a = i * 2.39996;
    const u = (i + 0.5) / n;
    const r = 0.62 * Math.sqrt(1 - u * u * 0.8);
    const p = [Math.sin(a) * r, 0.12 + u * 0.62, Math.cos(a) * r];
    const col = mix(c.leafA, c.leafB, rng.range(0.1, 0.9));
    if (dry) col.lerp(new THREE.Color('#a08a58'), 0.55);
    g.card(p, [p[0], 0.3 + u * 0.5, p[2]], rng.range(0.36, 0.5), rng() * TAU, LEAVES, col, (q) => clamp(0.35 + q[1] * 0.85, 0.3, 1.1), (q) => [q[0], q[1] * 0.8 + 0.35, q[2]], 0.35);
  }
  return g.build();
}

/** Ferns in the woods, clumps of long grass elsewhere. */
function clump(c, seed, region) {
  const rng = makeRng(seed);
  const g = new Growth();
  if (region === 'forest') {
    const n = 9;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU + rng.range(-0.3, 0.3);
      const l = rng.range(0.7, 1.05);
      const [s, k] = [Math.sin(a), Math.cos(a)];
      const at = (t, y) => [s * l * t, y * l, k * l * t];
      g.frond([at(0.03, 0), at(0.35, 0.5), at(0.72, 0.62), at(1, 0.42)], [k, 0, -s], l * 0.26, l * 0.05, FROND, mix(c.leafB, new THREE.Color('#7fa03c'), rng.range(0, 0.5)), { shade: [0.35, 1.1], move: [0, 0.5], normal: () => [s * 0.4, 1, k * 0.4] });
    }
  } else {
    const col = mix(mix(c.groundB, c.leafB, 0.35), new THREE.Color('#c0a868'), region === 'coast' ? 0.35 : 0.6);
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI + rng.range(-0.2, 0.2);
      const [s, k] = [Math.sin(a), Math.cos(a)];
      const h = rng.range(0.7, 0.95);
      g.frond([[0, -0.03, 0], [s * 0.03, h, k * 0.03]], [k, 0, -s], 0.5, 0, FROND, col, { shade: [0.4, 1.15], move: [0, 0.5], normal: () => [0, 1, 0], fold: false });
    }
  }
  return g.build();
}

function bareTree(c, seed, h, snowy) {
  const rng = makeRng(seed);
  const g = new Growth();
  const bark = snowy ? mix(c.bark, new THREE.Color('#8d857c'), 0.35) : c.bark;
  const grow = (p, dir, l, r, depth) => {
    const q = p.map((v, i) => v + dir[i] * l);
    const m = p.map((v, i) => v + dir[i] * l * 0.5 + rng.range(-0.05, 0.05) * l);
    g.tube([p, m, q], [r, r * 0.82, r * 0.62], depth > 1 ? 7 : 4, bark, 0.2 + (3 - depth) * 0.15);
    if (!depth) return;
    const n = depth === 3 ? 4 : 3;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU + rng() * 1.5;
      const spread = rng.range(0.45, 0.95);
      const d = [dir[0] + Math.sin(a) * spread, dir[1] * 0.9 + rng.range(0, 0.35), dir[2] + Math.cos(a) * spread];
      const k = Math.hypot(...d);
      grow(i % 2 && depth === 3 ? m : q, d.map((v) => v / k), l * rng.range(0.52, 0.72), r * 0.55, depth - 1);
    }
  };
  grow([0, -0.3, 0], [0.03, 1, 0.02], h * 0.42, h * 0.026, 3);
  return g.build();
}

// --------------------------------------------------------------- materials

// The pictures are drawn darker than the palette; this makes up for it.
const BRIGHT = new THREE.Color().setScalar(1.95);

const WIND = /* glsl */ `
  uniform vec3 eye; uniform vec4 span; uniform float t; varying float vFade;`;
/** Fade in and out by distance, and sway: gusts roll over the land. */
const SWAY = /* glsl */ `
  {
    vec3 home = instanceMatrix[ 3 ].xyz;
    float off = distance( eye.xz, home.xz );
    vFade = smoothstep( span.x, span.y, off + .001 ) * ( 1. - smoothstep( span.z, span.w, off ) );
    if ( vFade <= 0. ) transformed = vec3( 0. );
    #ifdef HAS_MOVE
    float gust = sin( t * .9 + dot( home.xz, vec2( .035, .05 ) ) ) * .5 + .5;
    float ph = dot( home.xz, vec2( 1.7, 2.3 ) );
    transformed.x += move * ( .05 + .11 * gust ) * sin( t * 1.6 + ph + position.y * .5 );
    transformed.z += move * ( .04 + .08 * gust ) * sin( t * 1.27 + ph * 1.3 + position.x * .7 );
    transformed.y += move * .03 * sin( t * 4.1 + position.x * 3. + position.z * 2.6 + ph );
    #endif
  }`;
const CUT = /* glsl */ `
  #ifdef USE_MAP
  { // Small copies of a leaf lose their edges; push them back out.
    vec2 q = vMapUv * vec2( textureSize( map, 0 ) ); vec2 a = dFdx( q ), b = dFdy( q );
    float lod = max( 0., .5 * log2( max( dot( a, a ), dot( b, b ) ) ) );
    diffuseColor.a *= ( 1. + lod * .24 ) * vFade; }
  #endif`;

function leafMaterial(map, span, snowy) {
  const mat = new THREE.MeshLambertMaterial({ map, color: BRIGHT, vertexColors: true, side: THREE.DoubleSide, alphaTest: 0.42, alphaToCoverage: true });
  inject(mat, 'leaf', {
    defines: { FOLIAGE: 1, HAS_MOVE: 1, ...(snowy && { SNOWY: 1 }) }, uniforms: { eye, t: time, span: { value: span } },
    vertPars: `attribute float move;\n${WIND}`, vert: [['begin_vertex', SWAY]],
    fragPars: 'varying float vFade;', frag: [['map_fragment', CUT]],
  });
  return mat;
}
function leafShadow(map, span) {
  const mat = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map, alphaTest: 0.42, side: THREE.DoubleSide });
  return inject(mat, 'leafshadow', { uniforms: { eye, t: time, span: { value: span } }, defines: { HAS_MOVE: 1 }, vertPars: `attribute float move;\n${WIND}`, vert: [['begin_vertex', SWAY]], fragPars: 'varying float vFade;', frag: [['map_fragment', CUT]] });
}

// ------------------------------------------------------------- photographs

/** Photograph each tree from the side, for use far away. */
function photograph(renderer, map, models) {
  const [w, h] = [192, 384];
  const target = new THREE.WebGLRenderTarget(w * models.length, h, { generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, samples: 4 });
  const mat = new THREE.MeshBasicMaterial({ map, vertexColors: true, side: THREE.DoubleSide, alphaTest: 0.35 });
  const scene = new THREE.Scene();
  const cells = models.map((g) => {
    const b = g.boundingBox;
    const wide = Math.max(b.max.x, -b.min.x, b.max.z, -b.min.z) * 1.02;
    return { wide, tall: b.max.y * 1.01 };
  });
  const colour = renderer.getClearColor(new THREE.Color());
  const alpha = renderer.getClearAlpha();
  offstage(renderer, () => {
    renderer.setRenderTarget(target);
    renderer.setClearColor(new THREE.Color(0.07, 0.1, 0.05), 0);
    renderer.clear();
    target.scissorTest = true;
    models.forEach((g, i) => {
      const { wide, tall } = cells[i];
      const cam = new THREE.OrthographicCamera(-wide, wide, tall, 0, 0.1, 100);
      cam.position.set(0, 0, 50);
      const m = new THREE.Mesh(g, mat);
      scene.add(m);
      target.viewport.set(i * w, 0, w, h);
      target.scissor.set(i * w, 0, w, h);
      renderer.setRenderTarget(target);
      renderer.render(scene, cam);
      scene.remove(m);
    });
  });
  renderer.setClearColor(colour, alpha);
  mat.dispose();
  return { target, cells };
}

const CARD = /* glsl */ `
  uniform vec3 eye; uniform vec4 span; uniform vec2 sizes[8]; attribute vec4 at; attribute vec4 how; varying vec2 vCard; varying float vFade; varying vec3 vTint;`;
/** Upright cards that turn to face the camera. how = [picture, width, tint, mirrored]. */
function photoMaterial(photos, span, snowy) {
  const n = photos.cells.length;
  const sizes = Array.from({ length: 8 }, (_, i) => new THREE.Vector2(photos.cells[i % n].wide, photos.cells[i % n].tall));
  const mat = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide, alphaTest: 0.4, alphaToCoverage: true });
  return inject(mat, 'photo', {
    defines: { FOLIAGE: 1, ...(snowy && { SNOWY: 1 }) }, uniforms: { eye, span: { value: span }, sizes: { value: sizes }, photo: { value: photos.target.texture }, count: { value: n } },
    vertPars: `uniform float count;\n${CARD}`,
    vert: [
      ['beginnormal_vertex', `
        vec2 toEye = normalize( eye.xz - at.xz + 1e-4 ); vec3 across = vec3( toEye.y, 0., -toEye.x );
        vec3 objectNormal = normalize( across * position.x * 1.25 + vec3( toEye.x, 0., toEye.y ) * .55 + vec3( 0., .3 + position.y * .45, 0. ) );`, 'replace'],
      ['begin_vertex', `
        vec2 sz = sizes[ int( how.x + .5 ) ];
        float off = distance( eye.xz, at.xz );
        vFade = smoothstep( span.x, span.y, off ) * ( 1. - smoothstep( span.z, span.w, off ) );
        vec3 transformed = at.xyz + ( across * position.x * sz.x * how.y + vec3( 0., position.y * sz.y, 0. ) ) * at.w * step( .001, vFade );
        vCard = vec2( ( how.x + ( position.x * how.w * .5 + .5 ) * .98 + .01 ) / count, position.y );
        vTint = vec3( how.z );`, 'replace'],
    ],
    fragPars: 'uniform sampler2D photo; varying vec2 vCard; varying float vFade; varying vec3 vTint;',
    frag: [['map_fragment', /* glsl */ `
      { vec4 s = texture2D( photo, vCard ); vec2 q = vCard * vec2( textureSize( photo, 0 ) ); vec2 a = dFdx( q ), b = dFdy( q );
        float lod = max( 0., .5 * log2( max( dot( a, a ), dot( b, b ) ) ) );
        diffuseColor.rgb = s.rgb * vTint * 2.; diffuseColor.a = s.a * ( 1. + lod * .3 ) * vFade; }`]],
  });
}

// ------------------------------------------------------------------ plants

const TREES = {
  forest: { pine: [[11, 11.5, 2.3], [12, 9.4, 2.1]], tree: [[4, 9.2, 2.7], [7, 8.2, 2.2]] },
  snow: { pine: [[11, 11, 2.25], [12, 8.8, 2.05]], bare: [[3, 6.5], [9, 5.4]] },
  coast: { palm: [[5, 7.2, 1.5], [6, 8.6, -1.2]] },
  peaks: { bare: [[3, 4.6], [9, 3.8]] },
  desert: {},
};

export class Plants {
  constructor(renderer, region, colors, { size = 1024 } = {}) {
    this.region = region;
    this.garbage = [];
    const aniso = Math.min(4, renderer.capabilities.getMaxAnisotropy());
    this.sheet = this.keep(leafSheet(region, colors, size, aniso));
    this.models = {};
    this.pictures = {}; // which photograph belongs to which tree
    const all = [];
    const snowy = region === 'snow';
    for (const [type, list] of Object.entries(TREES[region])) {
      this.models[type] = list.map((a, i) => {
        const make = { pine: (l) => pine(colors, a[0], a[1], a[2], l, snowy), tree: (l) => broadleaf(colors, a[0], a[1], a[2], l), palm: (l) => palm(colors, a[0], a[1], a[2], l), bare: () => bareTree(colors, a[0], a[1], snowy) }[type];
        const near = this.keep(make(0));
        const mid = type === 'bare' ? near : this.keep(make(1));
        (this.pictures[type] ??= [])[i] = all.length;
        all.push(near);
        return [near, mid];
      });
    }
    this.models.bush = [3, 8].map((s) => [this.keep(bush(colors, s, region === 'desert'))]);
    this.models.tuft = [5, 6].map((s) => [this.keep(clump(colors, s, region))]);
    this.photos = all.length ? photograph(renderer, this.sheet, all) : null;
    if (this.photos) this.keep(this.photos.target);
    this.mats = new Map();
    this.span = { near: new THREE.Vector4(), mid: new THREE.Vector4(), far: new THREE.Vector4(), wild: new THREE.Vector4(), low: new THREE.Vector4() };
  }
  keep(x) {
    this.garbage.push(x);
    return x;
  }
  /**
   * How far each kind of model is used for, in metres: full trees up to near,
   * plain ones up to mid, photographs up to far. Undergrowth stops at low.
   */
  setRanges({ near, mid, far, low }) {
    // Palms stand far apart, and photograph badly.
    if (this.region === 'coast') [near, mid] = [near * 1.3, Math.min(mid * 1.9, far * 0.7)];
    this.span.near.set(-2, -1, near - 7, near);
    this.span.mid.set(near - 7, near, mid - 14, mid);
    this.span.far.set(mid - 14, mid, far * 0.85, far);
    this.span.wild.set(-2, -1, far * 0.85, far);
    this.span.low.set(-2, -1, low * 0.6, low);
  }
  /** The leaf material for near, mid or low models. */
  leaves(range) {
    if (!this.mats.has(range)) this.mats.set(range, { mat: this.keep(leafMaterial(this.sheet, this.span[range], this.region === 'snow')), depth: this.keep(leafShadow(this.sheet, this.span[range])) });
    return this.mats.get(range);
  }
  /** Many far trees as one mesh. list: [x, y, z, scale, picture, width, tint]. range: far or wild. */
  farTrees(list, range) {
    if (!this.photos || !list.length) return null;
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, -1, 1, 0, 1, 1, 0], 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0], 3));
    g.setIndex([0, 1, 2, 1, 3, 2]);
    const at = new Float32Array(list.length * 4);
    const how = new Float32Array(list.length * 4);
    const box = new THREE.Box3();
    const v = new THREE.Vector3();
    list.forEach(([x, y, z, s, pic, w, tint], i) => {
      at.set([x, y, z, s], i * 4);
      how.set([pic, w, tint, i % 2 ? 1 : -1], i * 4);
      box.expandByPoint(v.set(x, y, z));
    });
    g.setAttribute('at', new THREE.InstancedBufferAttribute(at, 4));
    g.setAttribute('how', new THREE.InstancedBufferAttribute(how, 4));
    g.instanceCount = list.length;
    g.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
    g.boundingSphere.radius += 14;
    if (!this.mats.has(range)) this.mats.set(range, { mat: this.keep(photoMaterial(this.photos, this.span[range], this.region === 'snow')) });
    const m = new THREE.Mesh(g, this.mats.get(range).mat);
    m.receiveShadow = false;
    return m;
  }
  dispose() {
    for (const g of this.garbage) g.dispose();
  }
}

// ------------------------------------------------------------------- grass

// tall: metres. thick: share of blades that grow. tips: colour they fade to.
export const GRASSES = {
  forest: { tall: 0.42, thick: 1, tips: '#a9b75a', flowers: 0.012 }, coast: { tall: 0.4, thick: 0.95, tips: '#cfc27a', flowers: 0.02 },
  desert: { tall: 0.3, thick: 0.09, tips: '#d8bd7c', flowers: 0 }, snow: { tall: 0.3, thick: 0.045, tips: '#c9b98c', flowers: 0 }, peaks: { tall: 0.3, thick: 0.16, tips: '#a89a5c', flowers: 0 },
};

/**
 * land: a picture of the ground with, for each grid point, its height, how far
 * the road is, the mix of its two colours and how much grass grows there.
 */
export class Grass {
  constructor(region, colors, land, box, hw, wet = 0) {
    this.look = GRASSES[region];
    const { look } = this;
    this.pusher = { value: new THREE.Vector4(0, 0, 0, 0) };
    this.uniforms = {
      land: { value: land }, box: { value: box }, field: { value: new THREE.Vector4() }, t: time, hw: { value: hw }, pusher: this.pusher,
      groundA: { value: colors.groundA }, groundB: { value: colors.groundB }, tips: { value: new THREE.Color(look.tips) }, look: { value: new THREE.Vector4(look.tall, look.thick, look.flowers, wet) },
    };
    this.mat = inject(new THREE.MeshLambertMaterial({ side: THREE.DoubleSide }), 'grass', {
      defines: { FOLIAGE: 1 }, uniforms: this.uniforms,
      vertPars: /* glsl */ `
        attribute vec4 blade; attribute vec3 seat; varying vec3 vTint;
        uniform sampler2D land; uniform vec4 box, field, pusher, look; uniform float t, hw; uniform vec3 groundA, groundB, tips;
        ${NOISE}
        vec4 cellA, cellB, cellC, cellD; vec2 cellF;
        vec4 landAt( vec2 p ) { vec2 f = clamp( ( p - box.xy ) * box.z, vec2( 0. ), vec2( textureSize( land, 0 ) ) - 1.01 ); ivec2 i = ivec2( f ); cellF = f - vec2( i );
          cellA = texelFetch( land, i, 0 ); cellB = texelFetch( land, i + ivec2( 1, 0 ), 0 ); cellC = texelFetch( land, i + ivec2( 0, 1 ), 0 ); cellD = texelFetch( land, i + ivec2( 1, 1 ), 0 );
          return mix( mix( cellA, cellB, cellF.x ), mix( cellC, cellD, cellF.x ), cellF.y ); }`,
      vert: [
        ['beginnormal_vertex', /* glsl */ `
          vec2 seatAt = field.xy - field.z * .5 + mod( seat.xy * field.z - field.xy + field.z * .5, field.z );
          vec2 root = seatAt + blade.xy;
          vec4 here = landAt( root );
          vec2 slope = vec2( mix( cellB.x - cellA.x, cellD.x - cellC.x, cellF.y ), mix( cellC.x - cellA.x, cellD.x - cellB.x, cellF.x ) ) * box.z;
          vec3 objectNormal = normalize( vec3( -slope.x + sin( blade.z ) * .35, 1., -slope.y + cos( blade.z ) * .35 ) );`, 'replace'],
        ['begin_vertex', /* glsl */ `
          float rnd = fract( blade.w + seat.z * 7.31 );
          float tuft = vnoise( root * .35 ) * .7 + vnoise( root * 1.4 + 9. ) * .5;
          float edge = smoothstep( hw + .1, hw + 2.6, here.y + ( vnoise( root * .8 ) - .5 ) * 1.6 );
          float room = here.w * look.y * edge;
          float away = length( seatAt - field.xy ) / field.z;
          float grow = step( seat.z, room * mix( 1., smoothstep( .35, .75, tuft ), look.y < .5 ? 1. : .35 ) ) * ( 1. - smoothstep( .36, .5, away ) );
          float high = look.x * grow * ( .5 + .75 * rnd ) * ( .55 + .75 * tuft ) * mix( .45, 1., edge ) * field.w;
          float up = position.y;
          vec2 dir = vec2( sin( blade.z ), cos( blade.z ) );
          float gust = vnoise( root * .06 + vec2( t * .55, t * .3 ) );
          vec2 lean = dir * ( .25 + rnd * .55 ) + vec2( .8, .45 ) * ( gust * .9 - .15 + .12 * sin( t * 3.2 + root.x * 1.1 + rnd * 6. ) );
          vec2 shove = root - pusher.xy; float near = length( shove );
          float press = smoothstep( 1.75, .7, near ) * step( abs( here.x - pusher.z ), 1.2 );
          lean = mix( lean, normalize( shove + 1e-3 ) * 2.2, press ); high *= 1. - press * .55;
          float wide = .5 * ( .011 + .007 * rnd ) * ( 1. + away * 5. ) * ( 1. - up * up ) * step( .01, grow );
          vec3 transformed = vec3( root.x, here.x - .04, root.y );
          transformed.xz += vec2( dir.y, -dir.x ) * position.x * wide * 2. + lean * high * up * up * .75;
          transformed.y += high * up * ( 1. - .22 * dot( lean, lean ) * up );
          vec3 soil = mix( groundA, groundB, here.z );
          vTint = mix( soil * .34, mix( soil * 1.25, tips, ( .25 + .5 * rnd ) * up ), smoothstep( 0., .85, up ) ) * ( 1. - look.w * .2 );
          if ( rnd < look.z * 8. && fract( seat.z * 131.7 ) < .1 && up > .75 ) { vTint = mix( vec3( .95, .9, .8 ), vec3( .95, .66, .08 ), step( .5, fract( seat.x * 57. ) ) ); transformed.xz += vec2( dir.y, -dir.x ) * position.x * .05; }`, 'replace'],
      ],
      fragPars: 'varying vec3 vTint;',
      frag: [['color_fragment', 'diffuseColor.rgb = vTint;']],
    });
    this.rings = [];
    this.group = new THREE.Group();
    this.at = new THREE.Vector3();
    this.ahead = new THREE.Vector3();
  }

  /** rings: [clumps, metres across, blades in each, blade height] */
  set(rings) {
    for (const r of this.rings) r.geometry.dispose();
    this.group.clear();
    const rng = makeRng(5);
    this.rings = rings.map(([count, across, blades, tall]) => {
      const g = new THREE.InstancedBufferGeometry();
      const pos = [];
      const nor = [];
      const blade = [];
      const idx = [];
      for (let b = 0; b < blades; b++) {
        const o = b * 5;
        const a = rng() * TAU;
        const r = Math.sqrt(rng()) * (across > 100 ? 0.6 : 0.34);
        const who = [Math.sin(a) * r, Math.cos(a) * r, rng() * TAU, rng()];
        for (const [x, y] of [[-1, 0], [1, 0], [-1, 0.5], [1, 0.5], [0, 1]]) {
          pos.push(x, y, 0);
          nor.push(0, 1, 0);
          blade.push(...who);
        }
        idx.push(o, o + 1, o + 2, o + 1, o + 3, o + 2, o + 2, o + 3, o + 4);
      }
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
      g.setAttribute('blade', new THREE.Float32BufferAttribute(blade, 4));
      g.setIndex(idx);
      const seat = new Float32Array(count * 3);
      for (let i = 0; i < seat.length; i++) seat[i] = rng();
      g.setAttribute('seat', new THREE.InstancedBufferAttribute(seat, 3));
      g.instanceCount = count;
      const m = new THREE.Mesh(g, this.mat);
      m.frustumCulled = false;
      m.receiveShadow = true;
      // Each ring grows round its own middle, a little ahead of the camera.
      m.onBeforeRender = () => {
        this.uniforms.field.value.set(this.at.x + this.ahead.x * across * 0.36, this.at.z + this.ahead.z * across * 0.36, across, tall);
        this.mat.uniformsNeedUpdate = true;
      };
      this.group.add(m);
      return m;
    });
  }
  /** Grow round this camera from now on. */
  follow(camera) {
    this.at = camera.position;
    camera.getWorldDirection(this.ahead).setY(0).normalize();
  }
  dispose() {
    for (const r of this.rings) r.geometry.dispose();
    this.mat.dispose();
    this.uniforms.land.value.dispose();
  }
}
