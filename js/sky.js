// The sky: painted once per stage, clouds and all, on to a map of the heavens,
// so that drawing it costs one look-up. Also the mountains on the horizon.

import * as THREE from '../vendor/three.module.min.js';
import { NOISE, time, pass, paintPass, offstage } from './gfx.js';
import { lerp, smoothstep, makeNoise } from './util.js';

const HORIZON = /* glsl */ `
  vec3 glowAt(vec3 v){ float s=max(dot(v,dir),0.); return sunLight*(pow(s,7.)*.075+pow(s,40.)*.1); }`;

// Two kinds of tiling 3D noise: billows for the shape of a cloud, and finer
// lumps to eat into its edges.
const BILLOWS = /* glsl */ `
  uniform float z;
  vec3 h3(vec3 p,float n){ p=mod(p,n); vec3 q=fract(p*vec3(.1031,.1030,.0973)); q+=dot(q,q.yxz+33.33); return fract((q.xxy+q.yxx)*q.zyx); }
  float cells(vec3 p,float n){ p*=n; vec3 i=floor(p),f=fract(p); float d=1.;
    for(int a=-1;a<=1;a++)for(int b=-1;b<=1;b++)for(int c=-1;c<=1;c++){ vec3 o=vec3(a,b,c); vec3 q=o+h3(i+o,n)-f; d=min(d,dot(q,q)); }
    return 1.-sqrt(d); }
  float soft(vec3 p,float n){ p*=n; vec3 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); vec2 e=vec2(0,1);
    #define H(o) h3(i+o,n).x
    return mix(mix(mix(H(e.xxx),H(e.yxx),f.x),mix(H(e.xyx),H(e.yyx),f.x),f.y),mix(mix(H(e.xxy),H(e.yxy),f.x),mix(H(e.xyy),H(e.yyy),f.x),f.y),f.z); }
  void main(){ vec3 p=vec3(vUv,z);
    float s=soft(p,4.)*.5+soft(p,8.)*.27+soft(p,16.)*.15+soft(p,32.)*.08;
    float w=cells(p,4.)*.6+cells(p,8.)*.28+cells(p,16.)*.12;
    float d=cells(p,8.)*.55+cells(p,16.)*.3+cells(p,31.)*.15;
    gl_FragColor=vec4(clamp(s*.45+w*.62,0.,1.),d,s,1.); }`;

const PAINT = /* glsl */ `
  precision highp sampler3D;
  uniform sampler3D billows; uniform vec3 top,low,dir,sunLight; uniform float cover,night,seed;
  ${HORIZON}
  float dens(vec3 p,bool fine){
    float h=(p.y-1.)/.62; if(h<0.||h>1.) return 0.;
    vec3 q=p*vec3(.19,.3,.19)+seed;
    float b=texture(billows,q).r, wide=texture(billows,q*.21+.3).b;
    float shape=smoothstep(0.,.14,h)*smoothstep(1.,.35,h);
    float d=b*(.55+.45*shape)*step(.001,shape)-(.86-.46*cover+(.5-wide)*.42)-(1.-shape)*.2;
    if(d<=0.) return 0.;
    if(fine) d-=(1.-texture(billows,q*4.1).g)*.16*(1.-h*.4);
    return max(d,0.)*9.;
  }
  void main(){
    float az=(vUv.x-.5)*6.2831853, el=vUv.y*vUv.y*1.5707963;
    vec3 v=vec3(sin(az)*cos(el),sin(el),cos(az)*cos(el));
    float up=max(v.y,0.);
    vec3 sky=mix(low,top,pow(smoothstep(0.,.72,up),.62));
    sky=mix(sky,low*1.12,exp(-up*11.)*.6);
    vec3 c=sky+glowAt(v)*(1.-night*.7);
    // High thin cloud, combed out by the wind.
    vec2 w=v.xz/(up+.12);
    float ci=texture(billows,vec3(w*vec2(.07,.21)+.2,.4)).b*.6+texture(billows,vec3(w*vec2(.24,.6),.7)).b*.4;
    ci=smoothstep(.46,.86,ci)*smoothstep(.03,.3,up)*(.3+cover*.25);
    vec3 lit=sunLight*.17+low*.45;
    c=mix(c,lit*(1.+2.*pow(max(dot(v,dir),0.),12.)),ci*(1.-night*.6));
    float clear=1.-ci;
    if(up>.012){
      float t0=1./up,t1=1.62/up, dt=(t1-t0)/float(STEPS), mu=dot(v,dir);
      dt=min(dt,.16);
      float jit=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
      float t=t0+dt*jit, T=1.; vec3 S=vec3(0.);
      float ph=.45+.55*pow(max(mu,0.),4.)+1.6*pow(max(mu,0.),28.);
      for(int i=0;i<STEPS;i++){
        vec3 p=v*t; float d=dens(p,true);
        if(d>.001){
          float od=0.,ls=.07; vec3 q=p;
          for(int k=0;k<5;k++){ q+=dir*ls; od+=dens(q,k<2)*ls; ls*=1.55; }
          float h=clamp((p.y-1.)/.62,0.,1.);
          float beer=exp(-od*3.2)*.8+exp(-od*.7)*.2;
          vec3 light=sunLight*.5*beer*ph*(1.-.5*exp(-d*3.))+mix(low*.6,mix(top,low,.6)*1.15,h)*(.6+.5*h);
          float a=1.-exp(-d*dt*7.);
          S+=T*a*light; T*=1.-a;
          if(T<.01) break;
        }
        t+=dt;
      }
      // Far cloud sinks into the haze.
      float fade=smoothstep(.012,.2,up);
      T=mix(1.,T,fade); S*=fade;
      c=c*T+S; clear*=T;
    }
    gl_FragColor=vec4(c,clear);
  }`;

const SHOW = /* glsl */ `
  uniform sampler2D map; uniform vec3 dir,sunLight,low; uniform float night,t,bare; varying vec3 d;
  ${NOISE}
  void main(){
    vec3 v=normalize(d);
    float el=asin(clamp(v.y,0.,1.))/1.5707963;
    vec4 s=texture2D(map,vec2(atan(v.x,v.z)/6.2831853+.5,sqrt(el)));
    vec3 c=s.rgb;
    float m=dot(v,dir);
    if(bare<.5){
      float r=night>.5?.99972:.99972;
      vec3 disc=sunLight*(night>.5?1.6:14.);
      if(night>.5&&m>r){ vec2 q=v.xy*260.; disc*=.7+.3*vnoise(q)-.25*smoothstep(.55,.7,vnoise(q*.4+4.)); }
      c+=disc*smoothstep(r,r+.00006,m)*s.a*smoothstep(-.02,.0,v.y);
    }
    if(night>.5){
      vec2 g=v.xz/(abs(v.y)+.35)*150.; vec2 id=floor(g),f=fract(g)-.5; float st=hash1(id);
      float tw=.7+.3*sin(t*(1.5+st*3.)+st*90.);
      vec3 hue=mix(vec3(1.,.82,.66),vec3(.7,.82,1.),hash1(id+9.));
      c+=hue*pow(smoothstep(.975,1.,st),3.)*3.*smoothstep(.32,.0,length(f+(hash2(id)-.5)*.5))*smoothstep(.02,.25,v.y)*s.a*tw;
      // Northern lights: a stack of thin sheets, green below and violet above.
      if(v.y>.02){
        vec3 a=vec3(0.); float keep=0.;
        float jit=hash1(gl_FragCoord.xy)*.9;
        for(int i=0;i<18;i++){
          float k=(float(i)+jit)/18., hgt=.55+k*.75;
          vec2 p=v.xz/(v.y+.16)*hgt;
          p+=vec2(vnoise(p*.9+t*.02),vnoise(p*.9+7.-t*.015))*1.1;
          float line=abs(vnoise(vec2(p.x*.42+p.y*.95,p.y*.12+t*.012)*1.5)-.5);
          float ray=.45+.75*vnoise(vec2(p.x*7.+p.y*3.,t*.18));
          float e=exp(-line*line*900.)*ray*exp(-k*2.1)*(k<.06?k/.06:1.);
          keep=mix(keep,e,.6);
          a+=mix(vec3(.08,1.,.45),vec3(.6,.22,1.),smoothstep(.15,.9,k))*keep;
        }
        c+=a*mix(.07,.035,bare)*smoothstep(.02,.3,v.y)*s.a*(.35+.65*smoothstep(-.6,.6,v.z));
      }
    }
    if(v.y<0.) c=mix(c,low,smoothstep(0.,-.12,v.y));
    gl_FragColor=vec4(c,1.);
    #include <colorspace_fragment>
  }`;

let billows = null;
function makeBillows(renderer) {
  if (billows) return billows.texture;
  const n = 64;
  billows = new THREE.WebGL3DRenderTarget(n, n, n, { depthBuffer: false });
  const t = billows.texture;
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping;
  const mat = pass(BILLOWS, { z: { value: 0 } });
  for (let i = 0; i < n; i++) {
    mat.uniforms.z.value = (i + 0.5) / n;
    paintPass(renderer, mat, billows, i);
  }
  mat.dispose();
  return t;
}

export class Sky {
  /** light: the sun's colour times its strength. size: width of the sky map. */
  constructor(renderer, { palette: p, top, low, light, dir, size = 2048, seed = 0 }) {
    this.map = new THREE.WebGLRenderTarget(size, size / 2, { type: THREE.HalfFloatType, depthBuffer: false });
    const t = this.map.texture;
    t.wrapS = THREE.RepeatWrapping;
    t.minFilter = t.magFilter = THREE.LinearFilter;
    offstage(renderer, () => {
      const mat = pass(PAINT, {
        billows: { value: makeBillows(renderer) }, top: { value: top }, low: { value: low }, dir: { value: dir }, sunLight: { value: light },
        cover: { value: p.night ? p.cloud : 0.18 + 0.82 * p.cloud }, night: { value: p.night }, seed: { value: (seed % 97) / 97 },
      }, { defines: { STEPS: size > 1024 ? 56 : 36 } });
      // In strips, so a slow graphics chip is never asked for too much at once.
      const strips = 8;
      this.map.scissorTest = true;
      for (let i = 0; i < strips; i++) {
        this.map.scissor.set(0, (i * this.map.height) / strips, size, this.map.height / strips);
        paintPass(renderer, mat, this.map);
        renderer.getContext().flush();
      }
      mat.dispose();
    });
    this.mat = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: { map: { value: t }, dir: { value: dir }, sunLight: { value: light }, low: { value: low }, night: { value: p.night }, t: time, bare: { value: 0 } },
      vertexShader: 'varying vec3 d; void main(){ d=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
      fragmentShader: SHOW,
    });
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(3400, 48, 24), this.mat);
    this.mesh.renderOrder = -10;
    this.mesh.frustumCulled = false;
  }
  dispose() {
    this.map.dispose();
    this.mat.dispose();
    this.mesh.geometry.dispose();
  }
}

// --------------------------------------------------------------- mountains

const SHAPES = {
  forest: { tall: 330, rough: 0.6 }, desert: { tall: 260, rough: 0.4 }, snow: { tall: 760, rough: 1 }, coast: { tall: 250, rough: 0.6 }, peaks: { tall: 520, rough: 0.9 },
};

/** A ring of land beyond the land, lit by the same sun, that travels with the camera. */
export function makeMountains({ track, near, far, low, light, ambient, dir }) {
  const { region, seed } = track.stage;
  const { tall, rough } = SHAPES[region];
  const noise = makeNoise(seed + 5);
  const cols = 420;
  const rows = 22;
  const [r0, r1] = [1150, 3000];
  const ridge = (x, y, o) => {
    let s = 0;
    let a = 0.55;
    let k = 1;
    for (let i = 0; i < o; i++) {
      const n = 1 - Math.min(1, Math.abs(noise(x, y)) * 1.9);
      s += n * n * a * k;
      k = 0.4 + n * 0.6;
      a *= 0.48;
      x = x * 2.07 + 11.3;
      y = y * 2.07 - 6.1;
    }
    return s;
  };
  const height = (x, z) => {
    const r = Math.hypot(x, z);
    const f = (r - r0) / (r1 - r0);
    const swell = smoothstep(0, 0.3, f);
    let y;
    if (region === 'desert') {
      const m = noise.fbm(x / 640, z / 640, 4) + 0.12 * noise(x / 90, z / 90);
      y = smoothstep(0.02, 0.1, m) * 0.42 + smoothstep(0.2, 0.27, m) * 0.3 + 0.08 + m * 0.12;
    } else {
      const wide = 0.62 + 0.55 * noise(x / 1500 + 3, z / 1500);
      y = lerp(noise.fbm(x / 520, z / 520, 4) * 0.7 + 0.45, ridge(x / 780, z / 780, 6), rough) * wide;
    }
    y *= tall * swell * lerp(0.5, 1.15, f);
    if (track.sea) y = lerp(-40, y, smoothstep(-0.1, 0.32, (-x / r) * track.seaSide));
    if (region === 'peaks') {
      // One great volcano ahead, with the top blown off.
      const d = Math.hypot(x - 480, z - 1980) * (1 + 0.1 * noise(x / 120, z / 120));
      const cone = 760 * Math.exp(-d / 430) - 40;
      y = Math.max(y, d < 95 ? 760 * Math.exp(-95 / 430) - 40 - (95 - d) * 0.5 : cone);
    }
    return y - 26;
  };
  const pos = new Float32Array(cols * rows * 3);
  for (let j = 0, o = 0; j < rows; j++) {
    const r = r0 + (r1 - r0) * (j / (rows - 1)) ** 1.15;
    for (let i = 0; i < cols; i++, o += 3) {
      const a = ((i + (j % 2) * 0.5) / cols) * Math.PI * 2;
      const x = Math.sin(a) * r;
      const z = Math.cos(a) * r;
      pos.set([x, j ? height(x, z) : -140, z], o);
    }
  }
  const idx = [];
  for (let j = 0; j < rows - 1; j++)
    for (let i = 0; i < cols; i++) {
      const k = (i + 1) % cols;
      const [a, b, c, d] = [j * cols + i, j * cols + k, (j + 1) * cols + i, (j + 1) * cols + k];
      idx.push(a, c, b, b, c, d);
    }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const mat = new THREE.ShaderMaterial({
    fog: false, side: THREE.DoubleSide,
    uniforms: {
      near: { value: near }, far: { value: far }, low: { value: low }, sunLight: { value: light }, ambient: { value: ambient }, dir: { value: dir },
      tall: { value: tall }, snow: { value: region === 'snow' ? 0.22 : region === 'peaks' ? 9 : region === 'forest' ? 0.95 : 9 }, bands: { value: region === 'desert' ? 1 : 0 },
      lava: { value: region === 'peaks' ? 1 : 0 },
    },
    vertexShader: 'varying vec3 p,n; varying float r; void main(){ p=position; n=normal; r=length(position.xz); gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
    fragmentShader: /* glsl */ `
      uniform vec3 near,far,low,sunLight,ambient,dir; uniform float tall,snow,bands,lava; varying vec3 p,n; varying float r;
      ${NOISE} ${HORIZON}
      float f3(vec2 q){ return vnoise(q)*.55+vnoise(q*2.1+3.)*.28+vnoise(q*4.3+8.)*.17; }
      void main(){
        vec2 q=p.xz/46.; float a=f3(q), e=.35;
        vec3 nn=normalize(normalize(n)*vec3(1.,1.,1.)+vec3(a-f3(q+vec2(e,0.)),0.,a-f3(q+vec2(0.,e)))*2.6);
        float steep=1.-nn.y, k=(r-1150.)/1850.;
        vec3 c=mix(near,far,k*.35)*(.55+.75*a);
        c=mix(c,c*vec3(.72,.7,.7),smoothstep(.3,.55,steep));
        c*=1.+bands*(.28*sin(p.y*.17+a*2.)+.14*sin(p.y*.43));
        float cap=smoothstep(-.1,.12,p.y/tall-snow+(a-.5)*.45-steep*.32);
        c=mix(c,vec3(.86,.9,.96),cap);
        c=c*(sunLight*max(dot(nn,dir),0.)+ambient*(.6+.4*nn.y))/3.14159;
        float v=length(p.xz-vec2(480.,1980.));
        c+=lava*vec3(5.,1.1,.18)*smoothstep(125.,70.,v)*step(300.,p.y);
        // Streams run down from the crater, wandering as they go.
        float turn=atan(p.x-480.,p.z-1980.), run=turn*4.5+(vnoise(vec2(p.y*.011,3.))-.5)*1.7+(vnoise(vec2(p.y*.045,turn*2.))-.5)*.45;
        float reach=smoothstep(.1,.75,vnoise(vec2(floor(run/3.14159+.5)*7.3,1.))+(p.y-300.)/520.);
        c+=lava*vec3(4.5,.85,.12)*smoothstep(.13,.0,abs(sin(run)))*reach*step(v,620.);
        // Haze lies thickest at the foot and with distance.
        vec3 view=normalize(p);
        float h=mix(.5,.8,clamp(k,0.,1.))*(1.-.36*lava); h=mix(1.,h,smoothstep(-40.,tall*.42,p.y));
        c=mix(c,low+glowAt(view),h);
        gl_FragColor=vec4(c,1.);
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -9;
  return mesh;
}
