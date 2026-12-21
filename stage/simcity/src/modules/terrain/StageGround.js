import * as THREE from 'three';
import { SPLAT_PARS, SPLAT_MAIN, GROUND_FILL } from './TerrainMaterial.js';

/**
 * Baked ground for the stage screen (?stage=1).
 *
 * The splat needs 40 to 60 texture reads per pixel, but its result never changes once the city is
 * built. It is drawn once from straight above into two textures (linear colour as sRGB, roughness in
 * alpha): the map at half a metre per texel and the surrounding hills at two. The material on
 * screen reads one of them plus the terrain and grass normals. Tiles close enough to show finer
 * detail than that keep the full splat (`closeUp` in TerrainChunks).
 */
const ROUGH_SCALE = 1.3;
const SIZE = 4096;

const BAKE_VERT = /* glsl */`
varying vec3 vTWorld;
varying vec3 vTNormal;
#ifdef HORIZON_CTRL
attribute vec4 aCtrl;
varying vec4 vCtrl;
#endif
void main() {
  vTWorld = position;
  vTNormal = normal;
#ifdef HORIZON_CTRL
  vCtrl = aCtrl;
#endif
  gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
}`;

const BAKE_FRAG = /* glsl */`
uniform float uBakeDistance;
${SPLAT_PARS}
void main() {
  vec3 vViewPosition = vec3( 0.0, 0.0, uBakeDistance );
  ${SPLAT_MAIN}
  gl_FragColor = vec4( tAlbedo, tRough / ${ROUGH_SCALE.toFixed(2)} );
}`;

function bakeMaterial(source, distance, horizon) {
  return new THREE.ShaderMaterial({
    name: horizon ? 'stage-ground-bake-horizon' : 'stage-ground-bake',
    defines: horizon ? { HORIZON_CTRL: 1 } : {},
    uniforms: { ...source.userData.uniforms, uBakeDistance: { value: distance } },
    vertexShader: BAKE_VERT, fragmentShader: BAKE_FRAG,
    side: THREE.DoubleSide, blending: THREE.NoBlending,
  });
}

function groundTarget(name, anisotropy) {
  const rt = new THREE.WebGLRenderTarget(SIZE, SIZE, {
    colorSpace: THREE.SRGBColorSpace, generateMipmaps: true, anisotropy,
    minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter,
  });
  rt.texture.name = name;
  return rt;
}

function screenMaterial({ name, map, span, source, horizon }) {
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0 });
  mat.name = name;
  if (horizon) mat.defines.HORIZON = 1;
  const su = source.userData.uniforms;
  const uniforms = { uGround: { value: map }, uGroundSpan: { value: span }, uNormalArr: su.uNormalArr, uTerrainNormal: su.uTerrainNormal };
  mat.userData.uniforms = su;
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vTWorld;\nvarying vec3 vTNormal;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvTWorld = transformed;\nvTNormal = objectNormal;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
precision highp sampler2DArray;
uniform sampler2D uGround;
uniform float uGroundSpan;
uniform sampler2DArray uNormalArr;
uniform sampler2D uTerrainNormal;
varying vec3 vTWorld;
varying vec3 vTNormal;`)
      .replace('#include <map_fragment>', /* glsl */`
vec2 gUv = vTWorld.xz / uGroundSpan + 0.5;
vec4 ground = texture( uGround, gUv );
const float tAO = 0.2;
const vec3 tNightFill = vec3( 0.0 );
#ifdef HORIZON
vec3 tNormalWorld = normalize( vTNormal );
#else
vec3 tNormalWorld = texture( uTerrainNormal, gUv ).xyz * 2.0 - 1.0;
float gDetail = 1.0 - smoothstep( 480.0, 2200.0, length( vViewPosition ) );
vec2 gRelief = ( texture( uNormalArr, vec3( vTWorld.xz / 5.0, 0.0 ) ).xy + texture( uNormalArr, vec3( mat2( 0.8, -0.6, 0.6, 0.8 ) * vTWorld.xz / 21.5, 0.0 ) ).xy ) - 1.0;
tNormalWorld.xz += gRelief * ( 1.2 * gDetail * gDetail );
tNormalWorld = normalize( tNormalWorld );
#endif
diffuseColor.rgb *= ground.rgb;`)
      .replace('#include <roughnessmap_fragment>', `float roughnessFactor = ground.a * ${ROUGH_SCALE.toFixed(2)};`)
      .replace('#include <normal_fragment_maps>', 'normal = normalize( ( viewMatrix * vec4( tNormalWorld, 0.0 ) ).xyz );')
      .replace('#include <aomap_fragment>', GROUND_FILL);
  };
  mat.customProgramCacheKey = () => name;
  return mat;
}

export class StageGround {
  constructor({ engine, half, source, horizonSource }) {
    this.engine = engine;
    this.half = half;
    const aniso = Math.min(8, engine.maxAnisotropy);
    this.near = groundTarget('stage-ground', aniso);
    this.far = groundTarget('stage-ground-horizon', aniso);
    this.bakeNear = bakeMaterial(source, 230, false);
    this.bakeFar = bakeMaterial(horizonSource, 1800, true);
    this.material = screenMaterial({ name: 'stage-ground', map: this.near.texture, span: half * 2, source });
    this.horizonMaterial = screenMaterial({ name: 'stage-ground-horizon', map: this.far.texture, span: half * 8, source: horizonSource, horizon: true });
    engine.registerMaterial(this.material);
    engine.registerMaterial(this.horizonMaterial);
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 6000);
    this.camera.position.y = 3000;
    this.camera.up.set(0, 0, 1);
    this.camera.lookAt(0, 0, 0);
    this.horizonBaked = false;
  }

  /** `meshes` is the in-map terrain, `horizon` the tiles around it; both have world-space vertices. */
  bake(meshes, horizon) {
    this._draw(meshes, this.bakeNear, this.near, this.half);
    if (this.horizonBaked) return;
    this._draw(horizon, this.bakeFar, this.far, this.half * 4);
    this.horizonBaked = true;
  }

  _draw(meshes, material, target, half) {
    const { renderer } = this.engine;
    const { camera } = this;
    camera.left = half; camera.right = -half; camera.top = half; camera.bottom = -half;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    const scene = new THREE.Scene();
    scene.matrixWorldAutoUpdate = false;
    for (const m of meshes) {
      const copy = new THREE.Mesh(m.geometry, material);
      copy.frustumCulled = false;
      scene.add(copy);
    }
    const previous = renderer.getRenderTarget(), auto = renderer.shadowMap.autoUpdate;
    renderer.shadowMap.autoUpdate = false;
    renderer.setRenderTarget(target);
    renderer.clear();
    renderer.render(scene, camera);
    renderer.setRenderTarget(previous);
    renderer.shadowMap.autoUpdate = auto;
  }

  dispose() {
    this.near.dispose(); this.far.dispose();
    this.bakeNear.dispose(); this.bakeFar.dispose();
    this.material.dispose(); this.horizonMaterial.dispose();
  }
}
