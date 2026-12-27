// Turns a Track (plain data) into meshes: road, land, sea, sky and everything
// that stands beside the road. What it is all made of lives in materials.js,
// foliage.js, props.js and sky.js.

import * as THREE from '../vendor/three.module.min.js';
import { clamp, lerp, smoothstep, makeRng, makeNoise } from './util.js';
import { SPACING, CELL, CHUNK } from './track.js';
import { cyl, box, merge, crease, textTexture } from './shapes.js';
import { eye, time, inject, NOISE } from './gfx.js';
import { Sky, makeMountains } from './sky.js';
import { paintGround, landMaterial, roadMaterial, rockMaterial } from './materials.js';
import { Plants, Grass, GRASSES } from './foliage.js';
import { makeProps } from './props.js';

const mixColor = (a, b, t) => a.clone().lerp(b, t);
const FAR_CELL = 32; // grid of the land beyond the land, metres
const FAR_REACH = 1300;
// How wet the ground is, by stage. Only for looks: grip is set in track.js.
const WET = { 'forest-3': 0.85, 'coast-2': 0.45, 'peaks-2': 0.35 };

export class World {
  /** sun: { color, dir, sky } light already in linear units. detail: texture sizes. */
  constructor(track, renderer, light, detail) {
    this.track = track;
    this.renderer = renderer;
    this.light = light;
    this.detail = detail;
    this.group = new THREE.Group();
    this.garbage = [];
    this.cullable = []; // { mesh, x, z, r, range } hidden outside its range
    this.wet = WET[track.stage.id] ?? 0;
    const p = (this.colors = {});
    for (const [k, v] of Object.entries(track.palette)) if (typeof v === 'string' && v[0] === '#') p[k] = new THREE.Color(v);
    this.settle(p);
    this.ground = paintGround(renderer, track.stage.region, detail.tile);
    this.plants = new Plants(renderer, track.stage.region, p, { size: detail.leaf });
    this.garbage.push(this.ground, this.plants);

    this.buildSky();
    this.buildLand();
    this.buildFarLand();
    this.buildRoad();
    if (track.sea) this.buildSea();
    this.buildScenery();
    this.buildGates();
    this.buildArch('START', track.start, false);
    this.buildArch('FINISH', track.finish, true);
    this.buildBarriers();
  }

  /** The palette was picked for flat colour; real ground is duller and darker. */
  settle(p) {
    const hsl = {};
    const calm = (c, s, l) => c.getHSL(hsl) && c.setHSL(hsl.h, clamp(hsl.s * s, 0, 1), hsl.l * l);
    const snowy = this.track.stage.region === 'snow';
    for (const k of ['groundA', 'groundB']) calm(p[k], snowy ? 0.7 : 0.82, snowy ? 0.97 : 0.8);
    for (const k of ['verge', 'road', 'rut']) calm(p[k], snowy ? 0.75 : 0.85, snowy ? 0.98 : 0.84);
    calm(p.rock, 0.85, 0.92);
    for (const k of ['leafA', 'leafB']) calm(p[k], this.track.stage.region === 'coast' ? 0.72 : 0.92, 1.02);
    if (p.sand) calm(p.sand, 0.85, 0.88);
    // What lies under the trees.
    p.floor = { forest: new THREE.Color('#8a6a44'), snow: p.groundB.clone(), coast: p.sand?.clone(), desert: p.groundB.clone(), peaks: p.verge.clone() }[this.track.stage.region];
  }

  keep(...things) {
    this.garbage.push(...things);
    return things[0];
  }

  add(geo, mat, { cull = false, cast = false, receive = false } = {}) {
    this.keep(geo);
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = cast;
    m.receiveShadow = receive;
    this.group.add(m);
    if (cull) {
      geo.computeBoundingSphere();
      const s = geo.boundingSphere;
      this.cullable.push({ mesh: m, x: s.center.x, z: s.center.z, r: s.radius, range: 'land' });
    }
    return m;
  }

  // ----------------------------------------------------------------- land

  buildLand() {
    const { track, colors: c } = this;
    const g = track.grid;
    const { region } = track.stage;
    const mat = this.keep(landMaterial(this.ground, c, { sea: track.sea, snowy: region === 'snow', wet: this.wet, sward: GRASSES[region] }));
    const noise = makeNoise(track.stage.seed + 31);
    const hAt = (a, b) => g.height[clamp(b, 0, g.nz - 1) * g.nx + clamp(a, 0, g.nx - 1)];
    const isLive = (ca, cb) => ca >= 0 && cb >= 0 && ca < g.cx && cb < g.cz && g.live[cb * g.cx + ca];
    this.isLive = isLive;
    // How much each point lies in the shade of trees.
    const canopy = new Float32Array(g.nx * g.nz);
    for (const o of track.objects) {
      if (o.type !== 'pine' && o.type !== 'tree') continue;
      const [i, j] = [(o.x - g.x0) / CELL, (o.z - g.z0) / CELL];
      for (let b = Math.ceil(j - 1.7); b <= j + 1.7; b++) for (let a = Math.ceil(i - 1.7); a <= i + 1.7; a++) canopy[b * g.nx + a] += 0.75 * Math.max(0, 1 - Math.hypot(a - i, b - j) / 1.7);
    }
    // The same facts, as a picture for the grass and the sea to read.
    const facts = new Float32Array(g.nx * g.nz * 4);
    for (let i = 0; i < g.height.length; i++) facts[i * 4] = -9;
    const rockAt = region === 'peaks' ? 0.42 : region === 'snow' ? 0.62 : 0.55;
    for (let cb = 0; cb < g.cz; cb++) {
      for (let ca = 0; ca < g.cx; ca++) {
        if (!isLive(ca, cb)) continue;
        const side = CHUNK + 1;
        const pos = new Float32Array(side * side * 3);
        const nor = new Float32Array(side * side * 3);
        const blend = new Uint8Array(side * side * 4);
        let o = 0;
        for (let b = 0; b < side; b++) {
          for (let a = 0; a < side; a++, o++) {
            const gi = ca * CHUNK + a;
            const gj = cb * CHUNK + b;
            const at = gj * g.nx + gi;
            const x = g.x0 + gi * CELL;
            const z = g.z0 + gj * CELL;
            const y = hAt(gi, gj);
            pos.set([x, y, z], o * 3);
            // Neighbouring chunks that were never built have no heights to read.
            const l = isLive(Math.floor((gi - 1) / CHUNK), cb) ? hAt(gi - 1, gj) : y;
            const r = isLive(Math.floor((gi + 1) / CHUNK), cb) ? hAt(gi + 1, gj) : y;
            const d = isLive(ca, Math.floor((gj - 1) / CHUNK)) ? hAt(gi, gj - 1) : y;
            const u = isLive(ca, Math.floor((gj + 1) / CHUNK)) ? hAt(gi, gj + 1) : y;
            const len = Math.hypot(l - r, 2 * CELL, d - u);
            nor.set([(l - r) / len, (2 * CELL) / len, (d - u) / len], o * 3);
            const steep = Math.hypot(r - l, u - d) / (2 * CELL);
            const patch = noise.fbm(x / 60, z / 60, 3) + 0.35 * noise(x / 9, z / 9);
            const dist = g.dist[at];
            const mix = smoothstep(-0.45, 0.5, patch);
            const rock = smoothstep(rockAt - 0.05, rockAt + 0.3, steep + patch * 0.12) * smoothstep(track.hw + 1, track.hw + 5, dist);
            const verge = 1 - smoothstep(track.hw + 0.6, track.hw + 5.5, dist + patch * 3.5);
            const shade = Math.min(1, canopy[at]) * (region === 'forest' ? 1 : 0.4) * smoothstep(track.hw + 1, track.hw + 5, dist);
            blend.set([mix * 255, rock * 255, verge * 255, shade * 255], o * 4);
            const wade = track.sea ? smoothstep(2.4, 4, y + patch) : 1;
            facts.set([y, dist, mix, (1 - rock) ** 2 * (1 - shade * 0.72) * wade], at * 4);
          }
        }
        const idx = new Uint16Array(CHUNK * CHUNK * 6);
        let q = 0;
        for (let b = 0; b < CHUNK; b++) {
          for (let a = 0; a < CHUNK; a++) {
            const i = b * side + a;
            // Alternate the diagonal so slopes do not show a grain.
            if ((a + b) & 1) idx.set([i, i + side, i + 1, i + 1, i + side, i + side + 1], q);
            else idx.set([i, i + side + 1, i + 1, i, i + side, i + side + 1], q);
            q += 6;
          }
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
        geo.setAttribute('blend', new THREE.BufferAttribute(blend, 4, true));
        geo.setIndex(new THREE.BufferAttribute(idx, 1));
        this.add(geo, mat, { cull: true, receive: true, cast: region !== 'desert' });
      }
    }
    this.facts = this.keep(new THREE.DataTexture(facts, g.nx, g.nz, THREE.RGBAFormat, THREE.FloatType));
    this.facts.needsUpdate = true;
    this.factsBox = new THREE.Vector4(g.x0, g.z0, 1 / CELL, 0);
    this.grass = new Grass(region, c, this.facts, this.factsBox, track.hw, this.wet);
    this.group.add(this.grass.group);
  }

  /** The hills carry on past the part you can drive on, in much bigger pieces. */
  buildFarLand() {
    const { track, colors: c } = this;
    const g = track.grid;
    const { region, seed } = track.stage;
    const noise = makeNoise(seed + 31);
    const x0 = g.x0 - Math.ceil(FAR_REACH / FAR_CELL) * FAR_CELL;
    const z0 = g.z0 - Math.ceil(FAR_REACH / FAR_CELL) * FAR_CELL;
    const nx = Math.ceil((g.cx * CHUNK * CELL + 2 * FAR_REACH) / FAR_CELL) + 2;
    const nz = Math.ceil((g.cz * CHUNK * CELL + 2 * FAR_REACH) / FAR_CELL) + 2;
    const size = CELL * CHUNK;
    const liveAt = (x, z) => this.isLive(Math.floor((x - g.x0) / size), Math.floor((z - g.z0) / size));
    const y = new Float32Array(nx * nz);
    const pos = new Float32Array(nx * nz * 3);
    const blend = new Uint8Array(nx * nz * 4);
    for (let j = 0; j < nz; j++)
      for (let i = 0; i < nx; i++) {
        const [x, z] = [x0 + i * FAR_CELL, z0 + j * FAR_CELL];
        y[j * nx + i] = track.natural(x, z);
      }
    const at = (i, j) => y[clamp(j, 0, nz - 1) * nx + clamp(i, 0, nx - 1)];
    const inside = (i, j) => [-1, 1].every((a) => [-1, 1].every((b) => liveAt(x0 + i * FAR_CELL + a, z0 + j * FAR_CELL + b)));
    const buried = new Uint8Array(nx * nz);
    for (let j = 0; j < nz; j++)
      for (let i = 0; i < nx; i++) {
        const o = j * nx + i;
        const [x, z] = [x0 + i * FAR_CELL, z0 + j * FAR_CELL];
        buried[o] = inside(i, j) ? 1 : 0;
        // Tuck the edge under the near land, so there is never a crack.
        pos.set([x, y[o] - (buried[o] ? 4 : 0), z], o * 3);
        const steep = Math.hypot(at(i + 1, j) - at(i - 1, j), at(i, j + 1) - at(i, j - 1)) / (2 * FAR_CELL);
        const patch = noise.fbm(x / 60, z / 60, 3);
        blend.set([smoothstep(-0.45, 0.5, patch) * 255, smoothstep(0.5, 0.9, steep) * 255, 0, region === 'forest' ? 150 : 0], o * 4);
      }
    const idx = [];
    for (let j = 0; j < nz - 1; j++)
      for (let i = 0; i < nx - 1; i++) {
        const a = j * nx + i;
        if (buried[a] + buried[a + 1] + buried[a + nx] + buried[a + nx + 1] === 4) continue;
        idx.push(a, a + nx, a + 1, a + 1, a + nx, a + nx + 1);
      }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('blend', new THREE.BufferAttribute(blend, 4, true));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    this.add(geo, this.keep(landMaterial(this.ground, c, { sea: track.sea, far: true, wet: this.wet, sward: GRASSES[region] })), {});
    this.farHeight = (x, z) => {
      const [fx, fz] = [clamp((x - x0) / FAR_CELL, 0, nx - 1.01), clamp((z - z0) / FAR_CELL, 0, nz - 1.01)];
      const [i, j] = [Math.floor(fx), Math.floor(fz)];
      return lerp(lerp(at(i, j), at(i + 1, j), fx - i), lerp(at(i, j + 1), at(i + 1, j + 1), fx - i), fz - j);
    };
    this.liveAt = liveAt;
  }

  // ----------------------------------------------------------------- road

  /** A strip that follows the road. rows: [lateral, lift, colour?]. */
  strip(i0, i1, rows, mat, opts) {
    const { track } = this;
    const w = rows.length;
    const count = i1 - i0 + 1;
    const pos = new Float32Array(count * w * 3);
    const lane = new Float32Array(count * w * 2);
    const col = rows[0][2] ? new Float32Array(count * w * 3) : null;
    const idx = [];
    let o = 0;
    for (let i = i0; i <= i1; i++) {
      const rx = -Math.cos(track.h[i]);
      const rz = Math.sin(track.h[i]);
      for (let r = 0; r < w; r++, o++) {
        const [lat, lift, color] = rows[r];
        pos.set([track.x[i] + rx * lat, typeof lift === 'function' ? lift(i) : track.y[i] + lift, track.z[i] + rz * lat], o * 3);
        lane.set([lat, i * SPACING], o * 2);
        if (col) col.set([color.r, color.g, color.b], o * 3);
      }
      if (i < i1)
        for (let r = 0; r < w - 1; r++) {
          const a = (i - i0) * w + r;
          // Lateral goes right as rows go on, so wind them to face up.
          idx.push(a, a + 1, a + w, a + 1, a + w + 1, a + w);
        }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('lane', new THREE.BufferAttribute(lane, 2));
    if (col) geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    return this.add(geo, mat, { cull: true, receive: true, ...opts });
  }

  buildRoad() {
    const { track, colors: c } = this;
    const { hw, n } = track;
    const mat = this.keep(roadMaterial(this.ground, c, { hw, tarmac: track.sea, seaLines: track.sea, snowy: track.stage.region === 'snow', wet: this.wet }));
    const foot = (i) => Math.min(track.y[i], track.baseY[i]) - 0.85;
    const rows = [
      [-hw - 1.9, foot], [-hw - 0.25, -0.05], [-hw * 0.82, 0], [-hw * 0.6, -0.01], [-hw * 0.4, -0.03], [-hw * 0.2, -0.01], [0, 0.02],
      [hw * 0.2, -0.01], [hw * 0.4, -0.03], [hw * 0.6, -0.01], [hw * 0.82, 0], [hw + 0.25, -0.05], [hw + 1.9, foot],
    ];
    const step = 60;
    for (let i = 0; i < n - 1; i += step) this.strip(i, Math.min(n - 1, i + step), rows, mat);
    // A bright band on every lip so a jump can be read from a distance.
    const accent = new THREE.Color('#dedbd0');
    this.paintMat = this.keep(this.worn(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, envMapIntensity: 0.4, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, transparent: true, depthWrite: false })));
    for (const j of track.jumps) this.strip(j.idx - 1, j.idx, [[-hw * 0.95, 0.05, accent], [0, 0.07, accent], [hw * 0.95, 0.05, accent]], this.paintMat);
  }

  /** Road paint that tyres have been wearing away. */
  worn(mat) {
    return inject(mat, 'worn', {
      vertPars: 'varying vec3 vAt;', vert: [['begin_vertex', 'vAt = position;']], fragPars: `varying vec3 vAt; ${NOISE}`,
      frag: [['color_fragment', 'diffuseColor.a *= smoothstep( .22, .5, vnoise( vAt.xz * 2.1 ) * .6 + vnoise( vAt.xz * 9. ) * .4 + .08 ) * .94;']],
    });
  }

  // ------------------------------------------------------------------ sky

  buildSky() {
    const { track, colors: c, light, renderer } = this;
    const p = track.palette;
    this.sunDir = light.sky;
    // Film washes a sky out, so start from a deeper one.
    const top = c.skyTop.clone().offsetHSL(0, p.night ? 0 : 0.08, 0).multiplyScalar(p.night ? 0.32 : 0.95);
    const low = c.skyLow.clone().multiplyScalar(p.night ? 0.4 : 1.12);
    this.fogColor = low;
    this.sky = new Sky(renderer, { palette: p, top, low, light: light.color, dir: this.sunDir, size: this.detail.sky, seed: track.stage.seed });
    this.group.add(this.sky.mesh);
    this.mountains = makeMountains({ track, near: c.hillA.clone().multiplyScalar(0.75), far: c.hillB.clone().multiplyScalar(0.7), low, light: light.color, ambient: light.ambient, dir: light.dir });
    this.group.add(this.mountains);
    this.garbage.push(this.sky, this.mountains.geometry, this.mountains.material);
  }

  buildSea() {
    const { colors: c, light } = this;
    const mat = this.keep(
      new THREE.ShaderMaterial({
        uniforms: {
          near: { value: c.sea }, deep: { value: c.seaDeep }, sand: { value: c.sand }, low: { value: this.fogColor }, sunLight: { value: light.color }, ambient: { value: light.ambient },
          dir: { value: this.sunDir }, t: time, heaven: { value: this.sky.map.texture }, land: { value: this.facts }, box: { value: this.factsBox }, haze: { value: 0.0016 },
        },
        vertexShader: 'varying vec3 w; void main(){ vec4 p=modelMatrix*vec4(position,1.); w=p.xyz; gl_Position=projectionMatrix*viewMatrix*p; }',
        fragmentShader: /* glsl */ `
          uniform sampler2D heaven,land; uniform vec4 box; uniform vec3 near,deep,sand,low,sunLight,ambient,dir; uniform float t,haze; varying vec3 w;
          ${NOISE}
          float bed(vec2 p){ vec2 f=(p-box.xy)*box.z; vec2 n=vec2(textureSize(land,0)); if(any(lessThan(f,vec2(0.)))||any(greaterThan(f,n-1.01))) return -9.;
            ivec2 i=ivec2(f); vec2 k=f-vec2(i);
            return mix(mix(texelFetch(land,i,0).x,texelFetch(land,i+ivec2(1,0),0).x,k.x),mix(texelFetch(land,i+ivec2(0,1),0).x,texelFetch(land,i+ivec2(1,1),0).x,k.x),k.y); }
          // Height and slope of a few long swells and a lot of chop.
          vec3 sea(vec2 p,float fine){ vec3 s=vec3(0.); float a=.17,f=.16,sp=1.1; vec2 d=vec2(.8,.6);
            for(int i=0;i<5;i++){ float ph=dot(p,d)*f+t*sp+float(i)*1.7; float q=exp(sin(ph)-1.); s+=vec3(q*a,q*cos(ph)*a*f*d); f*=1.62; a*=.62; sp*=1.24; d=mat2(.47,.88,-.88,.47)*d; }
            float e=.09; vec2 q=p*1.35+t*vec2(.35,.22),r=p*3.1-t*vec2(.3,.5);
            float n0=vnoise(q)+.45*vnoise(r); s.yz+=vec2(vnoise(q+vec2(e,0.))+.45*vnoise(r+vec2(e,0.))-n0,vnoise(q+vec2(0.,e))+.45*vnoise(r+vec2(0.,e))-n0)/e*.06*fine; s.x+=n0*.03; return s; }
          void main(){
            vec3 v=cameraPosition-w; float d=length(v); v/=d;
            float calm=exp(-d*.0065);
            vec3 s=sea(w.xz,.35+.65*calm);
            vec3 n=normalize(vec3(-s.y*2.1,1.,-s.z*2.1)); n=normalize(mix(vec3(0.,1.,0.),n,.25+.75*calm));
            float depth=max(.02,-bed(w.xz)+s.x*.6);
            // Red goes first, then green: shallow water is bright over its sand.
            vec3 k=exp(-depth*vec3(.95,.27,.2)*(1.+.6/max(v.y,.25)));
            vec3 light=(sunLight*max(dir.y,.15)*.8+ambient)/3.14159;
            float net=vnoise(w.xz*1.5+s.yz*3.+t*.5); net=pow(1.-abs(net*2.-1.),4.)*exp(-depth*.7);
            vec3 body=mix(mix(near,deep,smoothstep(.6,9.,depth)*.8)*.95,sand*(.72+net*.9),k)*light;
            // Light shining through the tops of the waves.
            body+=near*light*max(0.,s.x-.22)*1.6*calm;
            float fr=.02+.98*pow(1.-max(dot(n,v),0.),5.); fr*=mix(.5,1.,calm);
            vec3 r=reflect(-v,n); r.y=abs(r.y)+.015; r=normalize(r);
            vec3 up=texture2D(heaven,vec2(atan(r.x,r.z)/6.2831853+.5,sqrt(asin(clamp(r.y,0.,1.))/1.5707963))).rgb;
            vec3 c=mix(body,up,fr);
            float glint=pow(max(dot(normalize(v+dir),n),0.),mix(90.,420.,calm));
            c+=sunLight*glint*mix(.5,3.2,calm)*smoothstep(0.,.1,dir.y);
            // Foam: lines running in to the shore, and a few white caps.
            float lace=vnoise(w.xz*1.9+t*.25)*.55+vnoise(w.xz*4.6-t*.3)*.45;
            float run=sin(depth*3.4+t*1.15+vnoise(w.xz*.16)*7.);
            float foam=smoothstep(.72,.98,run)*smoothstep(2.4,.25,depth)*smoothstep(.34,.6,lace)+smoothstep(.42,.04,depth)*smoothstep(.22,.5,lace);
            foam+=smoothstep(.56,.68,s.x+lace*.12)*smoothstep(.45,.7,lace)*calm*.55;
            c=mix(c,vec3(.93,.96,.97)*light*1.25,clamp(foam,0.,1.)*.9);
            float f=1.-exp(-pow(d*haze*1.15,1.45)); f=max(f,smoothstep(1100.,2600.,d));
            float g=max(dot(normalize(-v.xz),normalize(dir.xz)),0.)*.96;
            c=mix(c,low+sunLight*(pow(g,7.)*.075+pow(g,40.)*.06),f);
            gl_FragColor=vec4(c,1.);
            #include <colorspace_fragment>
          }`,
      }),
    );
    this.sea = this.add(new THREE.PlaneGeometry(6600, 6600).rotateX(-Math.PI / 2), mat);
    this.sea.frustumCulled = false;
  }

  // -------------------------------------------------------------- scenery

  buildScenery() {
    const { track, colors: c, plants } = this;
    const { region, seed } = track.stage;
    const props = makeProps(c, region);
    const snowy = region === 'snow';
    const solid = this.keep(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, envMapIntensity: 0.4 }));
    const mats = {
      solid,
      rock: this.keep(rockMaterial(this.ground, { snowy, moss: region === 'forest' || region === 'coast' ? c.groundA.clone().multiplyScalar(0.8) : null })),
      snow: this.keep(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, envMapIntensity: 0.4 })),
      sign: this.keep(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.38, envMapIntensity: 0.9 })),
      crowd: this.keep(inject(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, envMapIntensity: 0.3 }), 'crowd', {
        // With the sun behind them people turn to black shapes, so their own
        // colours always show a little.
        uniforms: { t: time, fill: { value: this.light.ambient.clone().multiplyScalar(0.16) } }, vertPars: 'uniform float t;', fragPars: 'uniform vec3 fill;',
        frag: [['color_fragment', 'totalEmissiveRadiance += diffuseColor.rgb * fill;']],
        vert: [['begin_vertex', `
          { float ph = instanceMatrix[3].x*3.1+instanceMatrix[3].z*1.7;
            float hop = max(0., sin(t*(4.+fract(ph)*3.)+ph)); transformed.y += hop*hop*.16;
            if (position.y > 1.3 && abs(position.x) > .2) { transformed.x += sin(t*9.+ph)*.09*(position.y-1.3); transformed.y += hop*.06; } }`]],
      })),
    };
    const rng = makeRng(seed + 900);
    const objects = [...track.objects, ...this.undergrowth(rng)];
    const M = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const pos = new THREE.Vector3();
    const scale = new THREE.Vector3();
    const tint = new THREE.Color();
    const coats = ['#a8382c', '#2c4f86', '#c79a34', '#d8d5cc', '#33684e', '#463a5c', '#c4622f', '#2b2e33'];

    // Group by type and by patch of land, so far-off patches can be skipped.
    const buckets = new Map();
    const photos = new Map();
    for (const o of objects) {
      const list = plants.models[o.type] ?? props[o.type];
      if (!list) continue;
      const size = plants.pictures[o.type] ? 64 : 110;
      const variant = o.type === 'chevron' ? +!!o.flip : Math.floor(o.v * list.length) % list.length;
      const key = `${o.type}|${Math.floor(o.x / size)}|${Math.floor(o.z / size)}|${variant}`;
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(o);
      const pic = plants.pictures[o.type]?.[variant];
      if (pic !== undefined) {
        const k = `${Math.floor(o.x / 160)}|${Math.floor(o.z / 160)}`;
        if (!photos.has(k)) photos.set(k, []);
        photos.get(k).push([o.x, o.y - 0.06, o.z, o.s, pic, this.wide(o), this.shadeOf(o)]);
      }
    }
    const place = (geo, mat, list, { type, cast, range, depth, receive }) => {
      const mesh = new THREE.InstancedMesh(geo, mat, list.length);
      let [cx, cz] = [0, 0];
      list.forEach((o, i) => {
        q.setFromAxisAngle(up, o.r);
        const w = o.s * this.wide(o);
        M.compose(pos.set(o.x, o.y - 0.06, o.z), q, scale.set(w, o.s, w));
        mesh.setMatrixAt(i, M);
        if (type === 'fan') tint.set(coats[Math.floor(o.v * 97) % coats.length]);
        else if (type === 'chevron' || type === 'lighthouse' || type === 'hut') tint.set('#fff');
        else {
          tint.setScalar(this.shadeOf(o));
          if (type === 'tree' || type === 'pine') tint.offsetHSL(((o.v * 31) % 1) * 0.05 - 0.02, 0, 0);
        }
        mesh.setColorAt(i, tint);
        cx += o.x / list.length;
        cz += o.z / list.length;
      });
      mesh.castShadow = cast;
      mesh.receiveShadow = receive;
      if (depth) mesh.customDepthMaterial = depth;
      mesh.computeBoundingSphere();
      this.group.add(mesh);
      this.garbage.push(mesh);
      this.cullable.push({ mesh, x: cx, z: cz, r: 78, range });
    };
    for (const [key, list] of buckets) {
      const [type, , , v] = key.split('|');
      const plant = plants.models[type]?.[+v];
      if (plant && plants.pictures[type]) {
        ['near', 'mid'].forEach((range, l) => {
          const { mat, depth } = plants.leaves(range);
          place(plant[l], mat, list, { type, cast: true, receive: true, range, depth });
        });
      } else if (plant) {
        const { mat, depth } = plants.leaves('low');
        place(plant[0], mat, list, { type, cast: type === 'bush', receive: true, range: 'low', depth });
      } else {
        const { geo, kind } = props[type][+v];
        place(geo, mats[kind], list, { type, cast: true, receive: true, range: type === 'fan' || type === 'chevron' || type === 'log' ? 'mid' : 'far' });
      }
    }
    for (const list of Object.values(props)) for (const { geo } of list) this.keep(geo);
    const far = (list, range) => {
      const mesh = plants.farTrees(list, range);
      if (!mesh) return;
      const s = mesh.geometry.boundingSphere;
      this.group.add(mesh);
      this.keep(mesh.geometry);
      this.cullable.push({ mesh, x: s.center.x, z: s.center.z, r: s.radius, range: 'far' });
    };
    for (const list of photos.values()) far(list, 'far');
    for (const list of this.wildwood(rng).values()) far(list, 'wild');
    this.vents = track.objects.filter((o) => o.type === 'vent');
  }
  wide(o) {
    return 0.92 + 0.16 * ((o.v * 7) % 1);
  }
  shadeOf(o) {
    return 0.82 + 0.34 * ((o.v * 13) % 1);
  }

  /** More ferns and clumps close to the road than the track needs to know of. */
  undergrowth(rng) {
    const { track } = this;
    const per100 = { forest: 46, desert: 10, snow: 0, coast: 26, peaks: 8 }[track.stage.region];
    const list = [];
    for (let k = 0; k < (track.n * SPACING * per100) / 100; k++) {
      const i = rng.int(0, track.n - 1);
      const side = rng.chance(0.5) ? 1 : -1;
      const d = track.hw + 1.6 + 30 * rng() ** 1.6;
      const x = track.x[i] - Math.cos(track.h[i]) * d * side;
      const z = track.z[i] + Math.sin(track.h[i]) * d * side;
      if (track.roadDistance(x, z) < track.hw + 1.4) continue;
      const y = track.terrain(x, z);
      if (track.sea && y < 3) continue;
      list.push({ type: 'tuft', x, y, z, s: rng.range(0.55, 1.15), r: rng() * 6.283, v: rng() });
    }
    return list;
  }

  /** Woods on the far hills. They are all photographs. */
  wildwood(rng) {
    const { track, plants } = this;
    const { region, seed } = track.stage;
    const count = Math.round(({ forest: 9000, snow: 4200, coast: 900 }[region] ?? 0) * this.detail.woods);
    const noise = makeNoise(seed + 77);
    const types = Object.keys(plants.pictures);
    const out = new Map();
    for (let k = 0; k < count; k++) {
      const i = rng.int(0, track.n - 1);
      const side = rng.chance(0.5) ? 1 : -1;
      const d = 84 + 900 * rng() ** 1.7;
      const x = track.x[i] - Math.cos(track.h[i]) * d * side + rng.range(-30, 30);
      const z = track.z[i] + Math.sin(track.h[i]) * d * side + rng.range(-30, 30);
      if (noise.fbm(x / 170, z / 170, 2) < (region === 'forest' ? -0.16 : 0.02) || track.roadDistance(x, z) < 78) continue;
      const y = this.liveAt(x, z) ? track.terrain(x, z) - 0.1 : this.farHeight(x, z) - 0.4;
      if (track.sea && y < 3.5) continue;
      const type = types[rng() < 0.74 ? 0 : types.length - 1];
      const pic = rng.pick(plants.pictures[type]);
      const key = `${Math.floor(x / 256)}|${Math.floor(z / 256)}`;
      if (!out.has(key)) out.set(key, []);
      out.get(key).push([x, y, z, rng.range(0.85, 1.7), pic, rng.range(0.9, 1.15), rng.range(0.8, 1.12)]);
    }
    return out;
  }

  // ---------------------------------------------------------------- gates

  buildGates() {
    const { track } = this;
    const n = track.gates.length;
    const poleGeo = this.keep(crease(merge([
      ...Array.from({ length: 6 }, (_, k) => cyl(0.056 - k * 0.003, 0.059 - k * 0.003, 0.56, 14, k % 2 ? '#ece9df' : '#c0281e', { y: 0.28 + k * 0.56 })),
      cyl(0.27, 0.36, 0.16, 18, '#1d1d1f', { y: 0.06 }), cyl(0.07, 0.07, 0.07, 14, '#d8d8d6', { y: 3.4 }),
    ]), 40));
    const flagGeo = this.keep(new THREE.PlaneGeometry(1.3, 0.8, 18, 4).translate(0.68, 2.86, 0));
    const poleMat = this.keep(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45 }));
    // Cloth, but lit a little from within: a gate has to be seen from far off.
    const flagMat = this.keep(inject(new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 0.75, envMapIntensity: 0.4 }), 'flag', {
      uniforms: { t: time }, vertPars: 'uniform float t; varying float vFold;',
      vert: [['begin_vertex', `
        { float a = position.x*4.4 - t*7.5 + instanceMatrix[3].x + position.y*1.2;
          transformed.z += (sin(a)*.12 + sin(a*1.9+1.)*.035)*position.x; transformed.y -= position.x*position.x*.07; vFold = cos(a)*min(1.,position.x*1.4); }`]],
      fragPars: 'varying float vFold;',
      frag: [['color_fragment', 'diffuseColor.rgb *= .84 + .26*vFold; totalEmissiveRadiance += diffuseColor.rgb*.42;']],
    }));
    this.poles = new THREE.InstancedMesh(poleGeo, poleMat, Math.max(1, n * 2));
    this.flags = new THREE.InstancedMesh(flagGeo, flagMat, Math.max(1, n * 2));
    this.poles.castShadow = true;
    const o = new THREE.Object3D();
    this.gateColors = ['#ff4d12', '#23b063', '#7d7d84'].map((x) => new THREE.Color(x));
    track.gates.forEach((g, i) => {
      [1, -1].forEach((side, j) => {
        o.position.set(g.x - Math.cos(g.h) * g.half * side, 0, g.z + Math.sin(g.h) * g.half * side);
        o.position.y = track.sample(o.position.x, o.position.z, {}).y;
        // Flags fly outwards, away from the road.
        o.rotation.set(0, side > 0 ? g.h + Math.PI : g.h, 0);
        o.updateMatrix();
        this.poles.setMatrixAt(i * 2 + j, o.matrix);
        this.flags.setMatrixAt(i * 2 + j, o.matrix);
        this.flags.setColorAt(i * 2 + j, this.gateColors[0]);
      });
    });
    this.poles.frustumCulled = this.flags.frustumCulled = false;
    this.group.add(this.poles, this.flags);
    this.garbage.push(this.poles, this.flags);
  }

  /** state: 0 ahead, 1 passed, 2 missed */
  setGate(i, state) {
    this.flags.setColorAt(i * 2, this.gateColors[state]);
    this.flags.setColorAt(i * 2 + 1, this.gateColors[state]);
    this.flags.instanceColor.needsUpdate = true;
  }
  resetGates() {
    for (let i = 0; i < this.track.gates.length; i++) this.setGate(i, 0);
  }

  buildArch(text, line, checks) {
    const { track } = this;
    const accent = track.region.accent;
    const g = new THREE.Group();
    const half = track.hw + 1.7;
    const tube = new THREE.CatmullRomCurve3(
      [[-half, -0.6], [-half, 3.6], [-half + 0.5, 5.1], [-half + 2, 5.75], [0, 5.9], [half - 2, 5.75], [half - 0.5, 5.1], [half, 3.6], [half, -0.6]]
        .map(([x, y]) => new THREE.Vector3(x, y, 0)),
    );
    // Blown up with air: smooth, a little shiny, pinched where it is sewn.
    const archMat = this.keep(new THREE.MeshStandardMaterial({ color: accent, roughness: 0.42, envMapIntensity: 0.9 }));
    const skin = this.keep(new THREE.TubeGeometry(tube, 120, 0.56, 26));
    const sp = skin.attributes.position;
    const sn = skin.attributes.normal;
    for (let i = 0; i < sp.count; i++) {
      const ring = Math.floor(i / 27);
      const pinch = 0.075 * Math.exp(-((((ring + 5) % 10) - 5) ** 2) * 1.4);
      sp.setXYZ(i, sp.getX(i) - sn.getX(i) * pinch, sp.getY(i) - sn.getY(i) * pinch, sp.getZ(i) - sn.getZ(i) * pinch);
    }
    skin.computeVertexNormals();
    const arch = new THREE.Mesh(skin, archMat);
    arch.castShadow = arch.receiveShadow = true;
    const feet = new THREE.Mesh(this.keep(merge([-half, half].map((x) => box(1.5, 0.3, 1.5, '#2a2c30', { x, y: 0.05 })))), this.keep(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 })));
    feet.castShadow = true;
    g.add(feet);
    const tex = this.keep(textTexture(text, { bg: '#f6f4ee', fg: '#151515', checks }));
    const face = this.keep(new THREE.MeshStandardMaterial({ map: tex, roughness: 0.6, envMapIntensity: 0.4, emissive: '#ffffff', emissiveMap: tex, emissiveIntensity: 0.22 }));
    const board = this.keep(new THREE.PlaneGeometry(track.hw * 1.7, track.hw * 0.2125));
    // The sign reads correctly to a driver coming up the road, who faces +heading.
    const front = new THREE.Mesh(board, face);
    front.position.set(0, 5.05, -0.62);
    front.rotation.y = Math.PI;
    const back = new THREE.Mesh(board, face);
    back.position.set(0, 5.05, 0.62);
    g.add(arch, front, back);
    g.position.set(line.x, line.y, line.z);
    g.rotation.y = line.h;
    this.group.add(g);
    // A painted line across the road.
    const a = new THREE.Color('#f4f2ea');
    const b = new THREE.Color('#1b1b1d');
    const cells = 10;
    const w = (track.hw * 1.9) / cells;
    for (let i = 0; i < cells; i++) {
      const l = -track.hw * 0.95 + i * w;
      const cc = i % 2 ? a : b;
      if (checks || i % 2) this.strip(line.idx, line.idx + 1, [[l, 0.04, cc], [l + w, 0.04, cc]], this.paintMat);
    }
  }

  /** Printed boards along the start and the finish, in front of the crowd. */
  buildBarriers() {
    const { track } = this;
    const tex = this.keep(textTexture('ROOK RALLY', { w: 1024, h: 192, bg: track.region.accent, fg: '#f6f4ee', size: 0.62 }));
    const face = this.keep(new THREE.MeshStandardMaterial({ map: tex, roughness: 0.5, side: THREE.DoubleSide, envMapIntensity: 0.6 }));
    const M = new THREE.Matrix4();
    const spots = [];
    for (const [from, to] of [[track.startIdx - 6, track.startIdx + 14], [track.finishIdx - 16, track.finishIdx + 10]])
      for (let i = from; i < to; i += 2)
        for (const side of [1, -1]) {
          const d = (track.hw + 3.5) * side;
          const [x, z] = [track.x[i] - Math.cos(track.h[i]) * d, track.z[i] + Math.sin(track.h[i]) * d];
          if (track.roadDistance(x, z) < track.hw + 3) continue;
          spots.push(M.clone().makeRotationY(track.h[i] - (side * Math.PI) / 2).setPosition(x, track.terrain(x, z) + 0.52, z));
        }
    if (!spots.length) return;
    const geo = this.keep(new THREE.BoxGeometry(3.7, 0.95, 0.05));
    const mesh = new THREE.InstancedMesh(geo, face, spots.length);
    spots.forEach((m, i) => mesh.setMatrixAt(i, m));
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    this.group.add(mesh);
    this.garbage.push(mesh);
  }

  // ---------------------------------------------------------------- frame

  /** view: metres each kind of thing is drawn to. rings: how the grass is laid out. */
  setDetail({ view, rings }) {
    this.view = { ...view, land: 1e5 };
    this.plants.setRanges(view);
    this.grass.set(rings);
  }

  /** Call before drawing from a camera: hides what is out of range. */
  prepare(camera, haze) {
    const { x, y, z } = camera.position;
    eye.value.copy(camera.position);
    this.sky.mesh.position.set(x, y, z);
    this.mountains.position.set(x, this.track.sea ? 0 : y - 20, z);
    this.grass.follow(camera);
    if (this.sea) {
      this.sea.position.set(x, 0, z);
      this.sea.material.uniforms.haze.value = haze;
    }
    const { view } = this;
    for (const c of this.cullable) {
      const d = Math.hypot(c.x - x, c.z - z) - c.r;
      c.mesh.visible = d < view[c.range] && (c.range !== 'mid' || d + c.r * 2 > 0);
    }
  }

  dispose() {
    this.group.parent?.remove(this.group);
    this.grass.dispose();
    for (const g of this.garbage) g.dispose();
    this.garbage.length = 0;
  }
}
