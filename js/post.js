// What happens to the picture between being drawn and being shown: shade in
// the corners of things, glow, sun shafts, motion blur and film colour.
// Everything is drawn in linear light with room above white, so the sun, lamps
// and glints can be far brighter than paper.

import * as THREE from '../vendor/three.module.min.js';
import { pass, paintPass, NOISE } from './gfx.js';

const DEPTH = /* glsl */ `
  uniform sampler2D depth; uniform vec4 proj; uniform vec2 clip;
  float viewZ(vec2 uv){ float d=texture2D(depth,uv).x; return clip.x*clip.y/(clip.y-d*(clip.y-clip.x)); }
  vec3 viewAt(vec2 uv,float z){ return vec3((uv*2.-1.+proj.zw)*z/proj.xy,-z); }
  // The middle of the pixel that a depth is read from. These passes are half
  // size, so they land on the join between pixels, where rounding can go either
  // way: a place and its depth must come from the same one, or flat ground
  // seems to tilt and a dark line runs right across the picture.
  vec2 whole(vec2 uv){ vec2 n=vec2(textureSize(depth,0)); return (floor(uv*n)+.5)/n; }`;

const DOWN = /* glsl */ `
  uniform sampler2D src; uniform vec2 px; uniform float knee;
  vec3 tap(vec2 o){ return texture2D(src,vUv+o*px).rgb; }
  float lum(vec3 c){ return dot(c,vec3(.25,.65,.1)); }
  void main(){
    vec3 a=tap(vec2(-1.)),b=tap(vec2(1.,-1.)),c=tap(vec2(-1.,1.)),d=tap(vec2(1.)),m=tap(vec2(0.));
    vec3 s;
    if(knee>0.){
      // Weigh down single hot pixels, or they flicker as they cross the grid.
      vec4 w=1./(1.+vec4(lum(a),lum(b),lum(c),lum(d))); float wm=1./(1.+lum(m));
      s=(a*w.x+b*w.y+c*w.z+d*w.w+m*wm*2.)/(dot(w,vec4(1.))+wm*2.);
      float l=lum(s); s*=smoothstep(knee*.7,knee*2.2,l);
      s=min(s,vec3(24.));
    } else s=(a+b+c+d)*.17+m*.32;
    gl_FragColor=vec4(s,1.);
  }`;

const UP = /* glsl */ `
  uniform sampler2D src; uniform vec2 px; uniform float gain;
  void main(){ vec3 s=vec3(0.);
    for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++){ float w=(x==0?2.:1.)*(y==0?2.:1.); s+=texture2D(src,vUv+vec2(x,y)*px).rgb*w; }
    gl_FragColor=vec4(s/16.*gain,1.); }`;

const SHADE = /* glsl */ `
  ${DEPTH}
  uniform vec2 px;
  void main(){
    vec2 at=whole(vUv);
    float z=viewZ(at);
    if(z>140.){ gl_FragColor=vec4(1.); return; }
    vec3 p=viewAt(at,z);
    // The nearer neighbour each way gives a clean edge.
    vec2 l=whole(at-vec2(px.x,0.)),r=whole(at+vec2(px.x,0.)),b=whole(at-vec2(0.,px.y)),t=whole(at+vec2(0.,px.y));
    float zl=viewZ(l),zr=viewZ(r),zb=viewZ(b),zt=viewZ(t);
    vec3 dx=abs(zl-z)<abs(zr-z)?p-viewAt(l,zl):viewAt(r,zr)-p;
    vec3 dy=abs(zb-z)<abs(zt-z)?p-viewAt(b,zb):viewAt(t,zt)-p;
    vec3 n=normalize(cross(dx,dy));
    float reach=min(.75*proj.y/z*.5,.12);
    vec2 cell=mod(gl_FragCoord.xy,4.);
    float turn=fract(dot(floor(cell),vec2(.25,.0625))+.03)*6.2832, sum=0.;
    for(int i=0;i<TAPS;i++){
      float f=(float(i)+.6)/float(TAPS), a=turn+float(i)*2.39996;
      vec2 uv=whole(at+vec2(cos(a),sin(a))*f*reach*vec2(proj.x/proj.y,1.));
      vec3 v=viewAt(uv,viewZ(uv))-p;
      float vv=dot(v,v);
      sum+=max(0.,dot(v,n)-.012*z*.1-.015)/(vv+.03)*smoothstep(1.7,.2,vv);
    }
    float ao=clamp(1.-sum*.95/float(TAPS)*1.6,0.,1.);
    gl_FragColor=vec4(mix(ao,1.,smoothstep(60.,140.,z)),0.,0.,1.);
  }`;

const SMOOTH = /* glsl */ `
  ${DEPTH}
  uniform sampler2D src; uniform vec2 px;
  void main(){ float z=viewZ(vUv),s=0.,w=0.;
    for(int y=0;y<4;y++) for(int x=0;x<4;x++){ vec2 uv=vUv+(vec2(x,y)-1.5)*px;
      float k=1./(.02+abs(viewZ(uv)-z)/z*8.); s+=texture2D(src,uv).r*k; w+=k; }
    gl_FragColor=vec4(s/w,0.,0.,1.); }`;

const SHAFT_MASK = /* glsl */ `
  uniform sampler2D src,depth;
  void main(){ float d=texture2D(depth,vUv).x; vec3 c=min(texture2D(src,vUv).rgb,vec3(6.));
    gl_FragColor=vec4(d>.99999?c*smoothstep(.75,2.4,dot(c,vec3(.33))):vec3(0.),1.); }`;
const SHAFTS = /* glsl */ `
  uniform sampler2D src; uniform vec2 sun; uniform float step_;
  void main(){ vec2 d=(sun-vUv)*step_; vec3 s=vec3(0.); float w=1.,t=0.; vec2 uv=vUv;
    for(int i=0;i<10;i++){ s+=texture2D(src,uv).rgb*w; t+=w; w*=.94; uv+=d; }
    gl_FragColor=vec4(s/t,1.); }`;

const FINISH = /* glsl */ `
  uniform sampler2D src,glow,shade,shafts,depth;
  uniform mat4 back; uniform float blur,ao,rays,bloom,exposure,seed,sat,contrast; uniform vec3 warm,cool,white,rayColor; uniform vec2 px;
  ${NOISE}
  vec3 film(vec3 c){
    c=vec3(dot(c,vec3(.59719,.35458,.04823)),dot(c,vec3(.07600,.90834,.01566)),dot(c,vec3(.02840,.13383,.83777)));
    vec3 a=c*(c+.0245786)-.000090537,b=c*(.983729*c+.4329510)+.238081; c=a/b;
    return clamp(vec3(dot(c,vec3(1.60475,-.53108,-.07367)),dot(c,vec3(-.10208,1.10813,-.00605)),dot(c,vec3(-.00327,-.07276,1.07602))),0.,1.);
  }
  void main(){
    vec4 here=texture2D(src,vUv);
    vec3 c=here.rgb;
    float grain=hash1(gl_FragCoord.xy+seed*61.);
    if(blur>0.&&here.a>.5){
      // Where was this bit of the world one frame ago? The car keeps up with
      // the camera, so it is marked in alpha and left sharp.
      float d=texture2D(depth,vUv).x;
      vec4 was=back*vec4(vec3(vUv,d)*2.-1.,1.);
      vec2 v=(vUv-(was.xy/was.w*.5+.5))*blur;
      float l=length(v); v*=min(1.,.045/max(l,1e-5));
      if(l>.0012){
        float w=1.;
        for(int i=1;i<TAPS;i++){ vec2 uv=vUv-v*(float(i)+grain-.5)/float(TAPS); vec4 s=texture2D(src,uv); float k=step(.5,s.a); c+=min(s.rgb,vec3(12.))*k; w+=k; }
        c/=w;
      }
    }
    if(ao>0.) c*=mix(1.,texture2D(shade,vUv).r,ao);
    c+=texture2D(glow,vUv).rgb*bloom;
    if(rays>0.) c+=texture2D(shafts,vUv).rgb*rayColor*rays;
    c*=exposure*white;
    float l=dot(c,vec3(.2126,.7152,.0722));
    c=max(mix(vec3(l),c,sat),0.);
    c=film(c);
    // Cool the shadows and warm the lights, as a colourist would.
    l=dot(c,vec3(.2126,.7152,.0722));
    c*=mix(cool,warm,smoothstep(.0,.75,l));
    c=clamp(c,0.,1.);
    c=mix(c,c*c*(3.-2.*c),contrast);
    vec2 q=vUv-.5; c*=1.-dot(q,q)*.2;
    c=mix(c*12.92,1.055*pow(max(c,vec3(1e-5)),vec3(1./2.4))-.055,step(.0031308,c));
    c+=(grain-.5)*.014;
    gl_FragColor=vec4(c,1.);
  }`;

const target = (w, h, extra) => new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, depthBuffer: false, magFilter: THREE.LinearFilter, minFilter: THREE.LinearFilter, ...extra });
const u = (value) => ({ value });

export class Post {
  constructor(renderer) {
    this.renderer = renderer;
    const gl = renderer.getContext();
    this.hdr = !!(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));
    this.set({ samples: 4, ao: 10, blur: 8, rays: true });
    this.last = new WeakMap(); // each camera's previous view
    this.grade = { exposure: 1, sat: 1, contrast: 0.2, warm: new THREE.Color(1, 1, 1), cool: new THREE.Color(1, 1, 1), white: new THREE.Color(1, 1, 1) };
    this.sun = { dir: new THREE.Vector3(0, 1, 0), color: new THREE.Color(1, 1, 1), power: 1 };
    this.seed = 0;
    const depthy = () => ({ depth: u(null), proj: u(new THREE.Vector4()), clip: u(new THREE.Vector2()), px: u(new THREE.Vector2()) });
    this.down = pass(DOWN, { src: u(null), px: u(new THREE.Vector2()), knee: u(0) });
    this.up = pass(UP, { src: u(null), px: u(new THREE.Vector2()), gain: u(1) }, { blending: THREE.AdditiveBlending, transparent: true });
    this.shadeMat = pass(SHADE, depthy(), { defines: { TAPS: 10 } });
    this.smoothMat = pass(SMOOTH, { ...depthy(), src: u(null) });
    this.maskMat = pass(SHAFT_MASK, { src: u(null), depth: u(null) });
    this.shaftMat = pass(SHAFTS, { src: u(null), sun: u(new THREE.Vector2()), step_: u(0.05) });
    this.finishMat = pass(FINISH, {
      src: u(null), glow: u(null), shade: u(null), shafts: u(null), depth: u(null), back: u(new THREE.Matrix4()), px: u(new THREE.Vector2()),
      blur: u(0), ao: u(0), rays: u(0), bloom: u(0.5), exposure: u(1), seed: u(0), sat: u(1), contrast: u(0.2), warm: u(null), cool: u(null), white: u(null), rayColor: u(new THREE.Color()),
    }, { defines: { TAPS: 8 } });
  }

  /** samples: smoothing. ao, blur: how many taps, 0 for none. rays: sun shafts. */
  set(q) {
    const old = this.q;
    this.q = q;
    if (old && old.samples !== q.samples) this.drop();
    if (this.finishMat && q.blur && this.finishMat.defines.TAPS !== q.blur) {
      this.finishMat.defines.TAPS = q.blur;
      this.finishMat.needsUpdate = true;
    }
    if (this.shadeMat && q.ao && this.shadeMat.defines.TAPS !== q.ao) {
      this.shadeMat.defines.TAPS = q.ao;
      this.shadeMat.needsUpdate = true;
    }
  }

  drop() {
    for (const t of [this.scene, ...(this.chain ?? []), this.shadeA, this.shadeB, this.rayA, this.rayB]) t?.dispose();
    this.scene = null;
  }

  size(w, h) {
    if (this.scene && this.w === w && this.h === h) return;
    this.drop();
    this.w = w;
    this.h = h;
    const type = this.hdr ? THREE.HalfFloatType : THREE.UnsignedByteType;
    this.scene = target(w, h, { type, depthBuffer: true, samples: this.q.samples, depthTexture: new THREE.DepthTexture(w, h, THREE.UnsignedIntType) });
    this.chain = [];
    for (let i = 1; i <= 6; i++) this.chain.push(target(Math.max(2, w >> i), Math.max(2, h >> i), { type }));
    const half = [Math.max(2, w >> 1), Math.max(2, h >> 1)];
    this.shadeA = target(...half, { type: THREE.UnsignedByteType });
    this.shadeB = target(...half, { type: THREE.UnsignedByteType });
    this.rayA = target(Math.max(2, w >> 2), Math.max(2, h >> 2), { type });
    this.rayB = target(Math.max(2, w >> 2), Math.max(2, h >> 2), { type });
  }

  /** Draw the scene and show it in a rectangle of the window (CSS pixels). */
  render(scene, camera, x, y, w, h, speed = 1) {
    const { renderer: r, q } = this;
    const ratio = r.getPixelRatio();
    this.size(Math.max(2, Math.round(w * ratio)), Math.max(2, Math.round(h * ratio)));
    r.setRenderTarget(this.scene);
    r.render(scene, camera);
    const info = { ...r.info.render };

    const clear = r.autoClear;
    r.autoClear = false;
    const src = this.scene.texture;
    const depth = this.scene.depthTexture;
    const e = camera.projectionMatrix.elements;
    const lens = (m) => {
      m.uniforms.depth.value = depth;
      m.uniforms.proj.value.set(e[0], e[5], e[8], e[9]);
      m.uniforms.clip.value.set(camera.near, camera.far);
    };

    // Glow: shrink the bright parts again and again, then add them back up.
    this.chain.forEach((t, i) => {
      const from = i ? this.chain[i - 1] : this.scene;
      this.down.uniforms.src.value = from.texture;
      this.down.uniforms.px.value.set(1 / from.width, 1 / from.height);
      this.down.uniforms.knee.value = i ? 0 : 0.9;
      paintPass(r, this.down, t);
    });
    for (let i = this.chain.length - 1; i > 0; i--) {
      const from = this.chain[i];
      this.up.uniforms.src.value = from.texture;
      this.up.uniforms.px.value.set(1 / from.width, 1 / from.height);
      this.up.uniforms.gain.value = 0.85;
      paintPass(r, this.up, this.chain[i - 1]);
    }

    if (q.ao) {
      lens(this.shadeMat);
      this.shadeMat.uniforms.px.value.set(1 / this.shadeA.width, 1 / this.shadeA.height);
      paintPass(r, this.shadeMat, this.shadeA);
      lens(this.smoothMat);
      this.smoothMat.uniforms.src.value = this.shadeA.texture;
      this.smoothMat.uniforms.px.value.set(1 / this.shadeA.width, 1 / this.shadeA.height);
      paintPass(r, this.smoothMat, this.shadeB);
    }

    // Shafts only when the sun is in front of the camera and near the picture.
    let rays = 0;
    if (q.rays) {
      const at = tmp.copy(this.sun.dir).multiplyScalar(1000).add(camera.position);
      const front = tmp2.copy(this.sun.dir).dot(camera.getWorldDirection(tmp3));
      at.project(camera);
      if (front > 0.15) rays = this.sun.power * Math.max(0, 1 - Math.max(0, Math.max(Math.abs(at.x), Math.abs(at.y)) - 0.9) / 0.9) * Math.min(1, (front - 0.15) * 3);
      if (rays > 0.01) {
        this.maskMat.uniforms.src.value = src;
        this.maskMat.uniforms.depth.value = depth;
        paintPass(r, this.maskMat, this.rayA);
        this.shaftMat.uniforms.sun.value.set(at.x * 0.5 + 0.5, at.y * 0.5 + 0.5);
        for (const [a, b, s] of [[this.rayA, this.rayB, 0.012], [this.rayB, this.rayA, 0.075]]) {
          this.shaftMat.uniforms.src.value = a.texture;
          this.shaftMat.uniforms.step_.value = s;
          paintPass(r, this.shaftMat, b);
        }
      }
    }

    const f = this.finishMat.uniforms;
    f.src.value = src;
    f.depth.value = depth;
    f.glow.value = this.chain[0].texture;
    f.shade.value = this.shadeB.texture;
    f.shafts.value = this.rayA.texture;
    f.px.value.set(1 / this.w, 1 / this.h);
    f.ao.value = q.ao ? 0.7 : 0;
    f.rays.value = rays > 0.01 ? rays : 0;
    f.rayColor.value.copy(this.sun.color);
    f.bloom.value = 0.11;
    f.seed.value = this.seed = (this.seed + 0.37) % 1;
    for (const k of ['exposure', 'sat', 'contrast', 'warm', 'cool', 'white']) f[k].value = this.grade[k];
    const now = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const was = this.last.get(camera);
    // When the camera jumps, do not smear the picture across the gap.
    const follows = was && was.at.distanceTo(camera.position) < 6;
    f.blur.value = q.blur && follows ? speed : 0;
    if (follows) f.back.value.copy(now).invert().premultiply(was.view);
    this.last.set(camera, { view: now, at: camera.position.clone() });

    r.setViewport(x, y, w, h);
    r.setScissor(x, y, w, h);
    paintPass(r, this.finishMat, null);
    r.autoClear = clear;
    this.info = info;
  }
}
const tmp = new THREE.Vector3();
const tmp2 = new THREE.Vector3();
const tmp3 = new THREE.Vector3();
