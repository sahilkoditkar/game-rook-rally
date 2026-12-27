// The look of the light: three.js's own shaders, changed so that every material
// shares one sun with two shadow maps, drifting cloud shade and a fog that
// glows towards the sun; and a small helper for painting textures on the GPU.

import * as THREE from '../vendor/three.module.min.js';

// Clock shared by every shader that moves.
export const time = { value: 0 };
// Where the picture is being taken from. The shadow pass has a camera of its
// own, so anything that depends on distance reads this instead.
export const eye = { value: new THREE.Vector3() };

export const NOISE = /* glsl */ `
  float hash1(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
  vec2 hash2(vec2 p){ vec3 q=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973)); q+=dot(q,q.yzx+33.33); return fract((q.xx+q.yz)*q.zy); }
  float vnoise(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);
    return mix(mix(hash1(i),hash1(i+vec2(1,0)),f.x),mix(hash1(i+vec2(0,1)),hash1(i+vec2(1,1)),f.x),f.y); }`;

// ------------------------------------------------------------ shared shaders

/**
 * Two directional lights stand for one sun. The first lights the scene and
 * shadows the ground near the car; the second is never added to the picture:
 * it brings a wide shadow map, and its colour carries cloud cover and the clock.
 */
const SUN = /* glsl */ `
#if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )
	DirectionalLight directionalLight = directionalLights[ 0 ];
	getDirectionalLightInfo( directionalLight, directLight );
	float sunlit = 1.0;
	#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
	if ( receiveShadow ) {
		vec2 rim = abs( vDirectionalShadowCoord[ 0 ].xy - 0.5 ) * 2.0;
		float away = smoothstep( 0.8, 0.97, max( rim.x, rim.y ) );
		if ( away < 1.0 ) sunlit = getShadow( directionalShadowMap[ 0 ], directionalLightShadows[ 0 ].shadowMapSize, 1.0, directionalLightShadows[ 0 ].shadowBias, directionalLightShadows[ 0 ].shadowRadius, vDirectionalShadowCoord[ 0 ] );
		#if NUM_DIR_LIGHT_SHADOWS > 1
		if ( away > 0.0 ) sunlit = mix( sunlit, getShadow( directionalShadowMap[ 1 ], directionalLightShadows[ 1 ].shadowMapSize, 1.0, directionalLightShadows[ 1 ].shadowBias, directionalLightShadows[ 1 ].shadowRadius, vDirectionalShadowCoord[ 1 ] ), away );
		#else
		sunlit = mix( sunlit, 1.0, away );
		#endif
	}
	#endif
	#if NUM_DIR_LIGHTS > 1
	{
		vec3 sky = directionalLights[ 1 ].color;
		vec2 over = ( cameraPosition + geometryPosition * mat3( viewMatrix ) ).xz / 95.0 + sky.y * 0.03;
		float puff = airNoise( over ) * 0.65 + airNoise( over * 2.7 + 5.0 ) * 0.35;
		sunlit *= 1.0 - 0.62 * smoothstep( 0.82 - sky.x * 0.42, 1.0 - sky.x * 0.36, puff );
	}
	#endif
	directLight.color *= sunlit;
	#ifdef FOLIAGE
	// Leaves scatter light: they are soft round the edge and glow from behind.
	{
		float facing = dot( geometryNormal, directLight.direction );
		float through = pow( saturate( dot( - geometryViewDir, directLight.direction ) ), 3.0 );
		vec3 leaf = directLight.color * RECIPROCAL_PI * leafShade;
		reflectedLight.directDiffuse += leaf * diffuseColor.rgb * saturate( facing * 0.62 + 0.38 );
		#ifdef SNOWY
		vec3 glowing = vec3( 0.7 );
		#else
		vec3 glowing = vec3( 1.2, 1.15, 0.5 );
		#endif
		reflectedLight.directDiffuse += leaf * diffuseColor.rgb * glowing * ( through * 1.5 + 0.12 ) * ( 1.0 - 0.5 * saturate( facing ) );
	}
	#else
	// Bumps must not catch the sun on a slope that faces away from it.
	directLight.color *= smoothstep( -0.02, 0.2, dot( nonPerturbedNormal, directLight.direction ) );
	RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
	#endif
#endif
`;

const FOG = /* glsl */ `
#ifdef USE_FOG
	#if defined( RE_Direct ) && NUM_DIR_LIGHTS > 0
	{
		float far = length( vViewPosition );
		vec3 ray = ( - vViewPosition / far ) * mat3( viewMatrix );
		vec3 toSun = directionalLights[ 0 ].direction * mat3( viewMatrix );
		// Mist lies in the valleys and thins out with height.
		float thick = mix( 1.3, 0.6, smoothstep( -0.09, 0.11, ray.y ) );
		float fogFactor = 1.0 - exp( - pow( far * fogDensity * thick, 1.45 ) );
		float s = max( dot( normalize( ray.xz + 1e-5 ), normalize( toSun.xz + 1e-5 ) ), 0.0 ) * 0.96;
		vec3 haze = fogColor + directionalLights[ 0 ].color * ( pow( s, 7.0 ) * 0.075 + pow( s, 40.0 ) * 0.06 );
		gl_FragColor.rgb = mix( gl_FragColor.rgb, haze, fogFactor );
	}
	#else
	gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, 1.0 - exp( - pow( vFogDepth * fogDensity, 1.45 ) ) );
	#endif
#endif
`;

let patched = false;
/** Change three's shader library. Must run before any material is compiled. */
export function patchShaders() {
  if (patched) return;
  patched = true;
  const C = THREE.ShaderChunk;
  const from = C.lights_fragment_begin.indexOf('#if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )');
  const to = C.lights_fragment_begin.indexOf('#if ( NUM_RECT_AREA_LIGHTS > 0 )');
  C.lights_fragment_begin = C.lights_fragment_begin.slice(0, from) + SUN + C.lights_fragment_begin.slice(to);
  C.lights_pars_begin += /* glsl */ `
    float airHash( vec2 p ) { vec3 q = fract( vec3( p.xyx ) * 0.1031 ); q += dot( q, q.yzx + 33.33 ); return fract( ( q.x + q.y ) * q.z ); }
    float airNoise( vec2 p ) { vec2 i = floor( p ), f = fract( p ); f = f * f * ( 3.0 - 2.0 * f );
      return mix( mix( airHash( i ), airHash( i + vec2( 1, 0 ) ), f.x ), mix( airHash( i + vec2( 0, 1 ) ), airHash( i + vec2( 1, 1 ) ), f.x ), f.y ); }
    #ifdef FOLIAGE
    float leafShade = 1.0;
    #endif
  `;
  C.fog_fragment = FOG;
  // Sky light comes from the hemisphere light alone, so that leaves and paint
  // agree about it. The reflections are kept for shine.
  C.lights_fragment_maps = C.lights_fragment_maps.replace('iblIrradiance += getIBLIrradiance( geometryNormal );', '');
  // Leaf cards are lit as part of a round tree, whichever side is seen.
  C.normal_fragment_begin = C.normal_fragment_begin.replace('#ifdef DOUBLE_SIDED\n\t\tnormal *= faceDirection;', '#if defined( DOUBLE_SIDED ) && ! defined( FOLIAGE )\n\t\tnormal *= faceDirection;');
  // Vertex colours above 1 glow: lava, lamps.
  C.color_fragment += /* glsl */ `
  #if defined( USE_COLOR ) && ! defined( USE_COLOR_ALPHA ) && defined( RE_Direct )
    totalEmissiveRadiance += max( vColor - 1.0, 0.0 );
    diffuseColor.rgb = min( diffuseColor.rgb, 1.0 );
  #endif`;
}

/** Add code to a built-in material. Each entry is [chunk name, code, 'before' | 'after' | 'replace']. */
export function inject(mat, key, { uniforms = {}, vertPars = '', fragPars = '', vert = [], frag = [], defines } = {}) {
  if (defines) mat.defines = { ...mat.defines, ...defines };
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, uniforms);
    const put = (src, list) =>
      list.reduce((out, [chunk, code, how = 'after']) => {
        const tag = `#include <${chunk}>`;
        return out.replace(tag, how === 'replace' ? code : how === 'before' ? `${code}\n${tag}` : `${tag}\n${code}`);
      }, src);
    s.vertexShader = put(s.vertexShader, [['common', vertPars], ...vert]);
    s.fragmentShader = put(s.fragmentShader, [['common', fragPars], ...frag]);
  };
  mat.customProgramCacheKey = () => key;
  return mat;
}

// ------------------------------------------------------------- GPU painting

const triangle = new THREE.BufferGeometry();
triangle.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
const flat = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
const sheet = new THREE.Mesh(triangle, null);
sheet.frustumCulled = false;
const easel = new THREE.Scene();
easel.add(sheet);
easel.matrixWorldAutoUpdate = false;

/** A material that covers the whole target. vUv runs 0..1. */
export const pass = (fragmentShader, uniforms = {}, extra = {}) =>
  new THREE.ShaderMaterial({
    depthTest: false, depthWrite: false, uniforms,
    vertexShader: 'varying vec2 vUv; void main(){ vUv = position.xy * .5 + .5; gl_Position = vec4(position.xy, 0., 1.); }',
    fragmentShader: `varying vec2 vUv;\n${fragmentShader}`, ...extra,
  });

export function paintPass(renderer, mat, target, layer = 0) {
  sheet.material = mat;
  renderer.setRenderTarget(target, layer);
  renderer.render(easel, flat);
}

/** Run some painting with the renderer's own settings put back afterwards. */
export function offstage(renderer, fn) {
  const target = renderer.getRenderTarget();
  const scissor = renderer.getScissorTest();
  const clear = renderer.autoClear;
  renderer.setScissorTest(false);
  renderer.autoClear = false;
  try {
    return fn();
  } finally {
    renderer.setRenderTarget(target);
    renderer.setScissorTest(scissor);
    renderer.autoClear = clear;
  }
}
