// What things are made of. Grass, gravel, rock and the rest are painted on the
// graphics chip when a stage loads, as tiles that repeat without a seam: one
// layer of colour and height for each, and one of bumps, shine and crevices.

import * as THREE from '../vendor/three.module.min.js';
import { NOISE, inject, pass, paintPass, offstage } from './gfx.js';

const TILE = /* glsl */ `
  uniform int kind; uniform float seed;
  float ph(vec2 p,float n){ p=mod(p,n)+seed; vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
  vec2 ph2(vec2 p,float n){ p=mod(p,n)+seed; vec3 q=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973)); q+=dot(q,q.yzx+33.33); return fract((q.xx+q.yz)*q.zy); }
  float sm(vec2 u,float n){ u*=n; vec2 i=floor(u),f=fract(u); f=f*f*f*(f*(f*6.-15.)+10.);
    return mix(mix(ph(i,n),ph(i+vec2(1,0),n),f.x),mix(ph(i+vec2(0,1),n),ph(i+vec2(1,1),n),f.x),f.y); }
  float fb(vec2 u,float n,int o){ float s=0.,a=.5,t=0.; for(int i=0;i<o;i++){ s+=sm(u+float(i)*.137,n)*a; t+=a; n*=2.; a*=.52; } return s/t; }
  float rg(vec2 u,float n,int o){ float s=0.,a=.5,t=0.; for(int i=0;i<o;i++){ float v=1.-abs(sm(u+float(i)*.171,n)*2.-1.); s+=v*v*a; t+=a; n*=2.; a*=.55; } return s/t; }
  // Loose stones: x height, y a number for each stone, z edge.
  vec3 stones(vec2 u,float n,float fill,float big){ u*=n; vec2 i=floor(u),f=fract(u); vec3 best=vec3(0.);
    for(int a=-1;a<=1;a++)for(int b=-1;b<=1;b++){ vec2 o=vec2(a,b); float id=ph(i+o+17.,n); if(id>fill) continue;
      vec2 r=ph2(i+o,n), d=o+.5+(r-.5)*.7-f; float an=r.x*6.28; d=mat2(cos(an),-sin(an),sin(an),cos(an))*d; d.y*=1.+r.y*.7;
      float w=big*(.5+.5*ph(i+o+5.,n)); float ang=atan(d.y,d.x); float l=length(d)/w*(1.+.1*sin(ang*3.+r.x*20.)+.07*sin(ang*5.+r.y*20.));
      float h=sqrt(max(0.,1.-l*l))*w; if(h>best.x) best=vec3(h,ph(i+o+31.,n),l); }
    return best; }
  // Blades or needles lying every way: x height, y a number, z along it.
  vec3 blades(vec2 u,float n,float len,float wide){ u*=n; vec2 i=floor(u),f=fract(u); vec3 best=vec3(0.);
    for(int a=-1;a<=1;a++)for(int b=-1;b<=1;b++){ vec2 o=vec2(a,b); vec2 r=ph2(i+o,n); float id=ph(i+o+11.,n);
      vec2 d=f-o-r; float an=id*6.283; vec2 ax=vec2(cos(an),sin(an)); float t=dot(d,ax)/len; if(t<0.||t>1.) continue;
      float s=abs(dot(d,vec2(-ax.y,ax.x))+ (t*t-.2)*.12*(r.x-.5))/(wide*(1.-t*.85)); if(s>1.) continue;
      float h=(.25+id*.35+t*.4)*(1.-s*s*.5); if(h>best.x) best=vec3(h,fract(id*7.7),t); }
    return best; }
  float cracks(vec2 u,float n){ u*=n; vec2 i=floor(u),f=fract(u); float a=9.,b=9.;
    for(int x=-1;x<=1;x++)for(int y=-1;y<=1;y++){ vec2 o=vec2(x,y); float d=length(o+ph2(i+o,n)-f); if(d<a){ b=a; a=d; } else b=min(b,d); }
    return b-a; }
  vec4 surface(vec2 u){
    vec3 c=vec3(.5); float h=.5;
    if(kind==0){ // grass
      float g=fb(u,5.,4); h=.12+g*.2; c=vec3(.25,.22,.16)*(.8+g*.5);
      for(int k=0;k<7;k++){ vec3 b=blades(u+float(k)*vec2(.137,.291),26.+float(k)*3.,1.,.085);
        float bh=b.x+float(k)*.045; if(b.x>0.&&bh>h){ h=bh; float t=b.z;
          vec3 g1=mix(vec3(.36,.45,.3),vec3(.56,.62,.4),b.y); g1=mix(g1,vec3(.78,.7,.42),step(.9,b.y)*.8);
          c=g1*(.42+.75*t+.25*b.x); } }
      c*=.85+.3*fb(u+.3,4.,3);
    } else if(kind==1){ // earth with small stones and bits
      float g=fb(u,6.,6); h=.25+g*.32; c=vec3(.5,.49,.47)*(.62+g*.75);
      vec3 s=stones(u,44.,.34,.36); if(s.x>0.){ h=max(h,.3+s.x*.7); c=mix(c,vec3(.6,.6,.6)*(.6+s.y*.8),smoothstep(1.,.7,s.z)); }
      s=stones(u+.37,17.,.16,.3); if(s.x>.02){ h=max(h,.32+s.x*1.3); c=mix(c,vec3(.62,.61,.58)*(.62+s.y*.7)*(.85+.3*fb(u,40.,2)),smoothstep(1.,.8,s.z)); }
      for(int k=0;k<2;k++){ vec3 b=blades(u+float(k)*.31,19.,.9,.035); if(b.x>.4){ h=max(h,.35+b.x*.2); c=mix(c,vec3(.7,.62,.4)*(.6+.5*b.y),.8); } }
    } else if(kind==2){ // rock
      float w=fb(u,4.,4); vec2 q=u+vec2(w,fb(u+.5,4.,4))*.09;
      float r=rg(q,4.,6), k=cracks(q,5.), k2=cracks(q+.2,13.);
      h=.3+r*.45+.18*fb(u,24.,4); h-=.3*smoothstep(.09,.0,k)+.12*smoothstep(.08,0.,k2);
      c=vec3(.52,.51,.5)*(.55+.62*r+.3*(fb(u,18.,4)-.5))*(1.-.5*smoothstep(.07,0.,k)-.25*smoothstep(.07,0.,k2));
      c=mix(c,vec3(.52,.56,.42)*(.8+.4*r),.45*smoothstep(.56,.72,fb(u+.7,6.,5)));
    } else if(kind==3){ // gravel road
      float g=fb(u,5.,6); h=.3+g*.2; c=vec3(.5,.49,.47)*(.68+g*.6);
      vec3 s=stones(u,70.,.6,.4); if(s.x>0.){ h=max(h,.36+s.x*.55); c=mix(c,vec3(.54,.53,.52)*(.6+s.y*.85),smoothstep(1.,.65,s.z)*.9); }
      s=stones(u+.21,34.,.36,.38); if(s.x>0.){ h=max(h,.36+s.x*.9); c=mix(c,vec3(.56,.55,.54)*(.62+s.y*.8),smoothstep(1.,.75,s.z)); }
      s=stones(u+.63,15.,.12,.26); if(s.x>.02){ h=max(h,.38+s.x*1.25); c=mix(c,vec3(.58,.57,.56)*(.65+s.y*.7)*(.85+.3*fb(u,44.,2)),smoothstep(1.,.85,s.z)); }
    } else if(kind==4){ // sand, blown into ripples
      float w=fb(u,3.,4); float a=sin((u.y*13.+w*2.6+.35*sin(u.x*6.2831853*2.))*6.2831853); a=.5+.5*a; a=pow(a,1.4);
      float f=fb(u,60.,2); h=.35+a*.28*smoothstep(.25,.6,fb(u+.4,3.,3))+f*.07+w*.12; c=vec3(.51,.5,.485)*(.82+.2*a+.2*(f-.5)+.25*(w-.5));
      vec3 s=stones(u,30.,.07,.22); if(s.x>.02){ h=max(h,.42+s.x*.9); c=mix(c,vec3(.45,.42,.4)*(.6+.6*s.y),smoothstep(1.,.8,s.z)); }
    } else if(kind==5){ // fresh snow
      float g=fb(u,3.,5),f=fb(u,52.,3); h=.35+g*.35+f*.09; c=vec3(.5,.505,.515)*(.93+.1*g+.09*(f-.5));
    } else if(kind==6){ // driven snow, with grit in it
      float g=fb(u,6.,5),f=fb(u,70.,3); h=.35+g*.25+f*.12; c=vec3(.5,.505,.515)*(.8+.28*g+.16*(f-.5));
      vec3 s=stones(u,46.,.3,.36); if(s.x>0.){ h=max(h,.42+s.x*.55); c=mix(c,vec3(.55,.56,.57)*(.85+.25*s.y),.75); }
      s=stones(u+.4,62.,.05,.25); if(s.x>0.) c=mix(c,vec3(.24,.22,.21),.75*smoothstep(1.,.6,s.z));
    } else if(kind==7){ // tarmac
      float g=fb(u,4.,5); vec3 s=stones(u,110.,.95,.55); h=.35+s.x*.5+g*.08; c=vec3(.47,.475,.48)*(.82+.2*g+.17*s.y*smoothstep(1.,.4,s.z));
      if(s.y>.95) c=vec3(.62,.61,.58);
      vec2 q=u+vec2(fb(u,8.,4),fb(u+.5,8.,4))*.08; float k=smoothstep(.018,.0,cracks(q,3.))*smoothstep(.54,.66,fb(u+.2,3.,3)); h-=.2*k; c*=1.-.4*k;
    } else if(kind==8){ // cinder: sharp dark chips
      float g=fb(u,5.,5); h=.25+g*.25; c=vec3(.5,.49,.49)*(.55+g*.7);
      for(int k=0;k<3;k++){ float n=20.+float(k)*17.; vec3 s=stones(u+float(k)*.27,n,.62,.44); float fl=floor(s.x*7.)/7.*.5+s.x*.5; if(s.x>0.&&.28+fl*.9>h){ h=.28+fl*.9; c=vec3(.52,.5,.5)*(.42+s.y*.95); } }
    } else { // forest floor: needles, leaves and moss
      float g=fb(u,6.,5); h=.18+g*.2; c=vec3(.4,.32,.24)*(.6+g*.7);
      for(int k=0;k<6;k++){ vec3 b=blades(u+float(k)*vec2(.171,.093),30.+float(k)*5.,1.,.05); float bh=b.x+float(k)*.03; if(b.x>0.&&bh>h){ h=bh; c=mix(vec3(.42,.27,.15),vec3(.68,.47,.26),b.y)*(.55+.6*b.x); } }
      vec3 s=stones(u,22.,.28,.42); if(s.x>.05&&s.x+.38>h){ h=.38+s.x*.6; c=mix(vec3(.5,.3,.12),vec3(.7,.52,.2),s.y)*(.6+.6*s.x); }
      float m=smoothstep(.55,.7,fb(u+.6,5.,4)); c=mix(c,vec3(.34,.45,.2)*(.6+.8*fb(u,64.,2)),m*.85); h+=m*.1;
    }
    return vec4(c,clamp(h,0.,1.));
  }
  void main(){ gl_FragColor=surface(vUv); }`;

const BUMPS = /* glsl */ `
  uniform sampler2D src; uniform float px,tall,dip; uniform vec2 shine;
  float H(vec2 o){ return texture2D(src,vUv+o*px).a; }
  void main(){
    float h=H(vec2(0.)); vec2 g=vec2(H(vec2(1,0))-H(vec2(-1,0)),H(vec2(0,1))-H(vec2(0,-1)))*.5*tall/px;
    float wide=0.; for(int i=0;i<12;i++){ float a=float(i)*2.4,r=1.5+float(i)*1.1; wide+=H(vec2(cos(a),sin(a))*r); } wide/=12.;
    vec3 n=normalize(vec3(-g,1.));
    float ao=clamp(1.-(wide-h)*dip,.25,1.);
    gl_FragColor=vec4(n.xy*.5+.5,mix(shine.x,shine.y,clamp(h*1.2,0.,1.)),ao);
  }`;
const COPY = 'uniform sampler2D src; void main(){ gl_FragColor=texture2D(src,vUv); }';

// kind: which recipe. size: metres across one tile. tall: how deep the bumps
// are. shine: roughness in the dips and on the tops.
const GRASS = { kind: 0, size: 2.6, tall: 0.07, shine: [0.95, 0.8] };
const EARTH = { kind: 1, size: 3.4, tall: 0.05, shine: [0.95, 0.85] };
const ROCK = { kind: 2, size: 6, tall: 0.21, shine: [0.95, 0.78] };
const LITTER = { kind: 9, size: 2.8, tall: 0.05, shine: [0.95, 0.85] };
const SAND = { kind: 4, size: 4.2, tall: 0.028, shine: [0.9, 0.95] };
const SNOW = { kind: 5, size: 5, tall: 0.05, shine: [0.75, 0.6] };
const CINDER = { kind: 8, size: 2.6, tall: 0.06, shine: [0.95, 0.75] };
// Layers: ground, verge, rock, road, floor.
const SETS = {
  forest: [GRASS, EARTH, ROCK, { kind: 3, size: 3, tall: 0.045, shine: [0.95, 0.84] }, LITTER],
  desert: [SAND, { ...EARTH, seed: 3 }, ROCK, { ...EARTH, kind: 3, size: 3.6, tall: 0.026, seed: 5 }, SAND],
  snow: [SNOW, { ...SNOW, kind: 6, size: 3.6 }, ROCK, { kind: 6, size: 3.2, tall: 0.03, shine: [0.55, 0.75] }, SNOW],
  coast: [GRASS, { ...EARTH, seed: 7 }, ROCK, { kind: 7, size: 2.6, tall: 0.009, shine: [0.92, 0.76] }, SAND],
  peaks: [CINDER, { ...CINDER, size: 3.4, seed: 4 }, ROCK, { ...CINDER, size: 2.1, tall: 0.035, seed: 9 }, { ...EARTH, seed: 2 }],
};

/** Paint a region's five surfaces. size: pixels along the side of a tile. */
export function paintGround(renderer, region, size) {
  const set = SETS[region];
  const layers = () => {
    const t = new THREE.WebGLArrayRenderTarget(size, size, set.length, { depthBuffer: false });
    Object.assign(t.texture, { wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false, anisotropy: Math.min(8, renderer.capabilities.getMaxAnisotropy()) });
    return t;
  };
  const colour = layers();
  const bumps = layers();
  offstage(renderer, () => {
    // Heights need more than 8 bits while the slopes are being worked out.
    const rough = new THREE.WebGLRenderTarget(size, size, { type: THREE.HalfFloatType, depthBuffer: false, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping });
    const tile = pass(TILE, { kind: { value: 0 }, seed: { value: 0 } });
    const copy = pass(COPY, { src: { value: rough.texture } });
    const bump = pass(BUMPS, { src: { value: rough.texture }, px: { value: 1 / size }, tall: { value: 1 }, dip: { value: 1 }, shine: { value: new THREE.Vector2() } });
    set.forEach((s, i) => {
      tile.uniforms.kind.value = s.kind;
      tile.uniforms.seed.value = s.seed ?? 0;
      paintPass(renderer, tile, rough);
      // Only shrink copies of the tiles once, after the last layer is in.
      colour.texture.generateMipmaps = bumps.texture.generateMipmaps = i === set.length - 1;
      paintPass(renderer, copy, colour, i);
      bump.uniforms.tall.value = s.tall / s.size * 1.7;
      bump.uniforms.dip.value = s === ROCK ? 2.6 : 1.4;
      bump.uniforms.shine.value.set(...s.shine);
      paintPass(renderer, bump, bumps, i);
    });
    for (const m of [rough, tile, copy, bump]) m.dispose();
  });
  return {
    uniforms: { skin: { value: colour.texture }, relief: { value: bumps.texture }, tiles: { value: set.map((s) => 1 / s.size) } },
    dispose() {
      colour.dispose();
      bumps.dispose();
    },
  };
}

// ------------------------------------------------------------ ground shaders

const COMMON_VERT = [
  ['begin_vertex', 'vWorld = position; vUp = normal;'],
];
/** Reading the tiles: every surface is looked up at two sizes, so no pattern shows. */
const LOOK = /* glsl */ `
  uniform sampler2DArray skin, relief; uniform float tiles[5];
  varying vec3 vWorld, vUp;
  vec3 worldBump; float bumpRough;
  ${NOISE}
  struct Skin { vec3 c; float h; vec2 n; float r; float ao; };
  Skin look( float layer, vec2 p, float tile, float far ) {
    vec2 a = p * tile, b = mat2( .8, .6, -.6, .8 ) * p * tile * .21 + .37;
    vec4 c0 = texture( skin, vec3( a, layer ) ), c1 = texture( skin, vec3( b, layer ) );
    vec4 n0 = texture( relief, vec3( a, layer ) ), n1 = texture( relief, vec3( b, layer ) );
    float k = mix( .3, .62, far );
    Skin s;
    s.c = mix( c0.rgb, c1.rgb, k ) * 2.; s.h = mix( c0.a, c1.a, k * .7 );
    s.n = ( n0.xy * 2. - 1. ) * ( 1. - far * .6 ) + mat2( .8, -.6, .6, .8 ) * ( n1.xy * 2. - 1. ) * .55;
    s.r = mix( n0.z, n1.z, k ); s.ao = mix( n0.w, n1.w, k * .6 );
    return s;
  }
  Skin mixSkin( Skin a, Skin b, float w ) {
    // The higher surface wins, so stones stand out of grass and not through fog.
    float t = smoothstep( .3, .7, w + ( b.h - a.h ) * .55 * ( 1. - abs( w * 2. - 1. ) ) );
    return Skin( mix( a.c, b.c, t ), mix( a.h, b.h, t ), mix( a.n, b.n, t ), mix( a.r, b.r, t ), mix( a.ao, b.ao, t ) );
  }
`;
const APPLY = [
  ['roughnessmap_fragment', 'float roughnessFactor = bumpRough;', 'replace'],
  ['normal_fragment_maps', 'normal = normalize( ( viewMatrix * vec4( worldBump, 0. ) ).xyz );', 'replace'],
];

/** The land: blend = [ground A to B, bare rock, verge, under trees], sand by height. */
export function landMaterial(ground, c, { sea = false, snowy = false, far = false, wet = 0, sward } = {}) {
  const mat = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0, envMapIntensity: snowy ? 0.5 : 0.35 });
  return inject(mat, `land${+sea}${+snowy}${+far}`, {
    defines: { ...(sea && { SEA: 1 }), ...(snowy && { SNOWY: 1 }), ...(far && { FAR: 1 }) },
    uniforms: {
      ...ground.uniforms, wet: { value: wet }, tips: { value: new THREE.Color(sward.tips) }, lawn: { value: sward.thick > 0.5 ? 0.85 : 0 },
      groundA: { value: c.groundA }, groundB: { value: c.groundB }, rockC: { value: c.rock }, vergeC: { value: c.verge }, floorC: { value: c.floor }, sandC: { value: c.sand ?? c.verge },
    },
    vertPars: 'attribute vec4 blend; varying vec4 vBlend; varying vec3 vWorld, vUp;',
    vert: [...COMMON_VERT, ['begin_vertex', 'vBlend = blend;']],
    fragPars: `varying vec4 vBlend; uniform vec3 groundA, groundB, rockC, vergeC, floorC, sandC, tips; uniform float wet, lawn;\n${LOOK}`,
    frag: [
      ['color_fragment', /* glsl */ `
      {
        float dist = length( vViewPosition ), far = smoothstep( 6., 90., dist );
        vec2 p = vWorld.xz;
        vec3 up = normalize( vUp );
        float broad = vnoise( p * .045 ) * .6 + vnoise( p * .17 ) * .4;
        Skin s = look( 0., p, tiles[0], far );
        float ab = saturate( vBlend.x + ( broad - .5 ) * .9 + ( s.h - .5 ) * .3 );
        vec3 soil = mix( groundA, groundB, ab );
        s.c *= soil * ( .8 + .4 * broad );
        // Past the last blade of grass, the land takes on the colour of a meadow.
        float meadow = lawn * smoothstep( 14., 62., dist );
        #ifdef SEA
        meadow *= smoothstep( 2.2, 4.2, vWorld.y );
        #endif
        s.c = mix( s.c, mix( soil * 1.3, tips, .34 ) * ( .62 + .5 * broad + .36 * vnoise( p * .9 ) ), meadow );
        #ifndef FAR
        if ( vBlend.w > .02 ) { Skin f = look( 4., p, tiles[4], far ); f.c *= floorC; s = mixSkin( s, f, saturate( vBlend.w * 1.25 - .15 + ( broad - .5 ) * .5 ) ); }
        #else
        s.c = mix( s.c, floorC * ( .55 + .6 * broad ), saturate( vBlend.w ) * .9 );
        #endif
        #ifdef SEA
        { float shore = 1. - smoothstep( 1.3, 3.6, vWorld.y + ( broad - .5 ) * 2.2 );
          if ( shore > .01 ) { Skin f = look( 4., p, tiles[4], far ); f.c *= sandC * mix( 1., .5, smoothstep( .75, .1, vWorld.y ) ); f.r = mix( f.r, .3, smoothstep( .7, .15, vWorld.y ) ); s = mixSkin( s, f, shore ); } }
        #endif
        if ( vBlend.z > .02 ) { Skin v = look( 1., p, tiles[1], far ); v.c *= vergeC; v.r = mix( v.r, .45, wet * .6 ); s = mixSkin( s, v, saturate( vBlend.z + ( broad - .5 ) * .7 ) ); }
        vec3 bump = normalize( up + vec3( s.n.x, 0., s.n.y ) );
        if ( vBlend.y > .02 ) {
          // Rock is laid on from the side it faces, or cliffs would smear.
          vec3 w = pow( abs( up ), vec3( 5. ) ); w /= w.x + w.y + w.z;
          Skin ry = look( 2., p, tiles[2], far ), rs = look( 2., up.x * up.x > up.z * up.z ? vWorld.zy : vWorld.xy, tiles[2], far );
          vec3 side = up.x * up.x > up.z * up.z ? vec3( 0., rs.n.y, rs.n.x ) : vec3( rs.n.x, rs.n.y, 0. );
          vec3 rn = normalize( up + mix( side, vec3( ry.n.x, 0., ry.n.y ), w.y ) * 1.5 );
          Skin r = Skin( mix( rs.c, ry.c, w.y ), mix( rs.h, ry.h, w.y ), ry.n, .85, mix( rs.ao, ry.ao, w.y ) );
          r.c *= rockC * ( .82 + .36 * vnoise( vec2( vWorld.y * .55 + broad * 2., 3. ) ) );
          float t = smoothstep( .32, .68, vBlend.y + ( r.h - s.h ) * .5 + ( broad - .5 ) * .35 );
          s.c = mix( s.c, r.c, t ); s.ao = mix( s.ao, r.ao, t ); s.r = mix( s.r, r.r, t ); bump = normalize( mix( bump, rn, t ) );
        }
        s.r = mix( s.r, .55, wet * .35 );
        diffuseColor.rgb = s.c * mix( 1., s.ao, .75 ) * mix( 1., .72, wet );
        #ifdef SNOWY
        { // Single crystals catch the sun as you pass.
          vec2 g = p * 26.; float spark = step( .985, hash1( floor( g ) ) ) * smoothstep( .5, .1, length( fract( g ) - .5 ) );
          totalEmissiveRadiance += vec3( 1.6 ) * spark * step( .8, hash1( floor( g ) + floor( cameraPosition.xz * 3. ) ) ) * ( 1. - vBlend.y ) * smoothstep( 26., 6., dist ); }
        #endif
        worldBump = bump; bumpRough = s.r;
      }`],
      ...APPLY,
    ],
  });
}

/** The road: lane = [metres right of the middle, metres along it]. */
export function roadMaterial(ground, c, { hw, tarmac = false, snowy = false, wet = 0, seaLines = false }) {
  const mat = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0, envMapIntensity: 1 });
  return inject(mat, `road${+tarmac}${+snowy}${+seaLines}`, {
    defines: { ...(tarmac && { TARMAC: 1 }), ...(snowy && { SNOWY: 1 }) },
    uniforms: { ...ground.uniforms, roadC: { value: c.road }, rutC: { value: c.rut }, vergeC: { value: c.verge }, hw: { value: hw }, wet: { value: wet } },
    vertPars: 'attribute vec2 lane; varying vec2 vLane; varying vec3 vWorld, vUp;',
    vert: [...COMMON_VERT, ['begin_vertex', 'vLane = lane;']],
    fragPars: `varying vec2 vLane; uniform vec3 roadC, rutC, vergeC; uniform float hw, wet;\n${LOOK}`,
    frag: [
      ['color_fragment', /* glsl */ `
      {
        float dist = length( vViewPosition ), far = smoothstep( 6., 80., dist );
        vec2 p = vWorld.xz;
        float x = vLane.x, z = vLane.y, side = abs( x );
        float broad = vnoise( p * .045 ) * .6 + vnoise( p * .17 ) * .4;
        float wander = ( vnoise( vec2( z * .035, 1. ) ) - .5 ) * .7;
        float streak = vnoise( vec2( x * 9., z * .22 ) ) * .6 + vnoise( vec2( x * 23., z * .5 + 9. ) ) * .4;
        Skin s = look( 3., p, tiles[3], far );
        float soak = wet * smoothstep( .35, .62, vnoise( p * .3 ) + vnoise( p * 1.1 ) * .25 );
        float pool = 0.;
        #ifdef TARMAC
          s.c *= roadC * ( .86 + .28 * broad );
          s.n *= .5; // rolled flat
          // Tyres polish two lanes each way; oil and patches darken others.
          float worn = exp( -pow( ( abs( side - hw * .48 ) - .78 ) * 2.2, 2. ) );
          s.c *= 1. - .2 * worn * ( .6 + .6 * streak ); s.r = mix( s.r, .62, worn * .5 );
          vec2 pg = vec2( z / 19., sign( x ) ); float ph0 = hash1( floor( pg ) + 3. ); vec2 pf = vec2( fract( pg.x ), side / hw );
          float patchy = step( .72, ph0 ) * step( .12, pf.x ) * step( pf.x, .3 + ph0 * .5 ) * step( .08 + ph0 * .1, pf.y ) * step( pf.y, .84 );
          s.c *= 1. - .3 * patchy;
          float wear = smoothstep( .25, .55, s.h * .5 + vnoise( p * 2.3 ) * .5 + .08 );
          float aa = fwidth( x ) * .8 + .004, edge = smoothstep( .075 + aa, .075 - aa, abs( side - hw + .42 ) );
          float dash = smoothstep( .07 + aa, .07 - aa, side ) * step( fract( z / 12. ), .4 );
          s.c = mix( s.c, vec3( .72, .7, .64 ), max( edge, dash ) * mix( .35, .95, wear ) ); s.r = mix( s.r, .55, max( edge, dash ) );
        #else
          float rut = exp( -pow( ( side - hw * .4 + wander * .25 ) * 1.75, 2. ) );
          float crown = exp( -pow( x * 1.5, 2. ) ), loose = smoothstep( hw * .62, hw * .95, side + ( streak - .5 ) * .5 );
          rut *= .7 + .5 * streak;
          s.c *= mix( roadC, rutC, saturate( rut * .95 ) ) * ( .82 + .36 * broad );
          s.c *= 1. + .2 * loose + .12 * crown - .12 * streak * rut;
          s.n *= mix( 1.1, .45, saturate( rut ) ); s.h = mix( s.h, .32, rut * .7 );
          s.n.x += ( streak - .5 ) * .0;
          #ifdef SNOWY
            // Polished to ice where the wheels run.
            float ice = saturate( rut * 1.3 - .15 ) * smoothstep( .3, .6, vnoise( vec2( x * 1.4, z * .11 ) ) + .1 );
            s.c = mix( s.c, rutC * vec3( .72, .86, 1. ), ice * .75 ); s.r = mix( s.r, .3, ice ); s.n *= 1. - .75 * ice;
          #else
            s.r = mix( s.r, .72, rut * .6 );
            soak = max( soak, wet * rut );
            pool = wet * smoothstep( .52, .66, rut * .55 + vnoise( p * .42 + 7. ) * .62 - s.h * .28 );
          #endif
        #endif
        s.n /= 1. + .85 * length( s.n ); // or every stone has a black hole beside it
        s.c *= 1. - .42 * soak; s.r = mix( s.r, .4, soak * .8 );
        s.c = mix( s.c, s.c * .45, pool ); s.r = mix( s.r, .03, pool ); s.n *= 1. - pool * .97; s.ao = mix( s.ao, 1., pool );
        // Past its edge the road turns into the verge, matching the land there.
        float out_ = smoothstep( hw - .55, hw + .55, side + ( broad - .5 ) * 1.3 + ( vnoise( p * 1.9 ) - .5 ) * .8 );
        if ( out_ > .01 ) { Skin v = look( 1., p, tiles[1], far ); v.c *= vergeC; v.r = mix( v.r, .45, wet * .6 );
          #ifdef TARMAC
          out_ = smoothstep( hw - .14, hw + .1, side + ( vnoise( p * 1.9 ) - .5 ) * .3 );
          #endif
          s = mixSkin( s, v, out_ ); }
        diffuseColor.rgb = s.c * mix( 1., max( s.ao, .45 ), .55 ) * mix( 1., .8, wet );
        worldBump = normalize( normalize( vUp ) + vec3( s.n.x, 0., s.n.y ) ); bumpRough = s.r;
      }`],
      ...APPLY,
    ],
  });
}

/** Boulders, cliffs and columns: rock laid on from three sides, tinted per vertex. */
export function rockMaterial(ground, { moss = null, snowy = false } = {}) {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0, envMapIntensity: 0.35 });
  return inject(mat, `rock${+!!moss}${+snowy}`, {
    defines: { ...(moss && { MOSS: 1 }), ...(snowy && { SNOWY: 1 }) },
    uniforms: { ...ground.uniforms, mossC: { value: moss ?? new THREE.Color() } },
    vertPars: 'varying vec3 vWorld, vUp;',
    vert: [['begin_vertex', `
      vWorld = position; vUp = normal;
      #ifdef USE_INSTANCING
      vWorld = ( instanceMatrix * vec4( position, 1. ) ).xyz; vUp = mat3( instanceMatrix ) * normal;
      #endif`]],
    fragPars: `uniform vec3 mossC;\n${LOOK}`,
    frag: [
      ['color_fragment', /* glsl */ `
      {
        float far = smoothstep( 6., 90., length( vViewPosition ) );
        vec3 up = normalize( vUp ), w = pow( abs( up ), vec3( 5. ) ); w /= w.x + w.y + w.z;
        float t = tiles[2] * 1.7;
        Skin y = look( 2., vWorld.xz, t, far ), s = look( 2., up.x * up.x > up.z * up.z ? vWorld.zy : vWorld.xy, t, far );
        vec3 side = up.x * up.x > up.z * up.z ? vec3( 0., s.n.y, s.n.x ) : vec3( s.n.x, s.n.y, 0. );
        worldBump = normalize( up + mix( side, vec3( y.n.x, 0., y.n.y ), w.y ) * 1.4 );
        float h = mix( s.h, y.h, w.y ), ao = mix( s.ao, y.ao, w.y );
        diffuseColor.rgb *= mix( s.c, y.c, w.y ) * mix( 1., ao, .8 );
        bumpRough = .88;
        #ifdef MOSS
        { float m = smoothstep( .45, .8, up.y + ( h - .5 ) * .7 + ( vnoise( vWorld.xz * 1.3 ) - .5 ) * .8 );
          diffuseColor.rgb = mix( diffuseColor.rgb, mossC * ( .55 + .9 * vnoise( vWorld.xz * 24. ) ), m * .85 ); }
        #endif
        #ifdef SNOWY
        { float m = smoothstep( .42, .62, up.y + ( h - .5 ) * .5 ); diffuseColor.rgb = mix( diffuseColor.rgb, vec3( .82, .87, .93 ), m ); worldBump = normalize( mix( worldBump, up, m * .7 ) ); }
        #endif
      }`],
      ...APPLY,
    ],
  });
}
