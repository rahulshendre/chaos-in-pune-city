import * as THREE from 'three';

/**
 * Sun shadows for the stage screen (?stage=1), used in place of the cascaded shadow maps.
 *
 * On stage the city and the hour never change, so the shadows of everything that stands still are
 * rendered once into two world-anchored maps and reused:
 *   city  the built-up area, about 16 cm per texel
 *   far   the whole map, about half a metre per texel
 *   cars  a small map around the point the camera looks at, rendered every frame
 * A lit pixel reads one of the two baked maps plus the car map, and the sun is evaluated once.
 *
 * Every mesh with `castShadow` is baked, then its flag is cleared. Two kinds stay live: whatever is
 * under the `traffic` group, and any mesh with `userData.dynamicShadow = true`. Call `requestBake()`
 * after moving something that stands still.
 */
const CITY = 0, FAR = 1, CARS = 2;
const MAX_MAP = 8192;
const CARS_MAP = 2048;
const REBAKE_ANGLE = Math.cos(0.004);

const _v = new THREE.Vector3();
const _view = new THREE.Matrix4();
const _viewInv = new THREE.Matrix4();
const _origin = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);

export class StageSun {
  constructor({ scene, camera, renderer, events, lightDirection }) {
    this.isStageSun = true;
    this.scene = scene;
    this.camera = camera;
    this.renderer = renderer;
    this.events = events;
    this.lightDirection = lightDirection.clone().normalize();
    this.shadowMapSize = CARS_MAP;
    this.baked = false;
    this.bakeAt = Infinity;
    this.bakeMs = 0;
    this.groundY = 0;
    this._bakedDirection = new THREE.Vector3();
    this._frame = 0;
    this._dummy = new THREE.PerspectiveCamera(1, 1, 0.1, 0.2);
    this._tiny = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType });

    this.lights = ['city', 'far', 'cars'].map((name) => {
      const light = new THREE.DirectionalLight(0xffffff, 3);
      light.name = `sun-${name}`;
      light.castShadow = true;
      light.shadow.autoUpdate = false;
      scene.add(light, light.target);
      return light;
    });
    this._allocate(CITY, 16, 16);
    this._allocate(FAR, 16, 16);
    this._allocate(CARS, CARS_MAP, CARS_MAP);

    patchShaderChunks();
    for (const name of ['roads:changed', 'zones:changed', 'building:added', 'building:removed', 'services:changed', 'props:changed']) {
      events.on(name, () => { if (this.baked) this.requestBake(1.5); });
    }
  }

  /** Same surface as CSM, so the engine can hold either. */
  updateFrustums() {}
  setupMaterial(material) { material.onBeforeCompile = () => {}; }

  requestBake(delay = 0) {
    this.bakeAt = Math.min(this.bakeAt, performance.now() + delay * 1000);
  }

  /** Render the shadows of everything that stands still. `points` are the corners of the built-up area. */
  bake({ points, bounds } = {}) {
    const t0 = performance.now();
    if (points) this._points = points;
    if (bounds) this._bounds = bounds;
    if (!this._points || !this._bounds) return;
    this.bakeAt = Infinity;
    this._setView();
    this._fit(CITY, this._points, 0.16);
    this._fit(FAR, this._bounds, 0.55);
    this.groundY = this._points.reduce((s, p) => Math.min(s, p.y), Infinity);

    this.events.emit('shadows:bake', true);
    const still = [], live = [];
    this.scene.traverse((o) => {
      if (!o.isMesh || !(o.castShadow || o.userData.bakedShadow)) return;
      if (this._isLive(o)) live.push(o);
      else still.push(o);
    });
    for (const o of still) { o.castShadow = true; o.userData.bakedShadow = true; }
    for (const o of live) o.castShadow = false;

    const { renderer } = this;
    const target = renderer.getRenderTarget();
    this.lights[CITY].shadow.needsUpdate = this.lights[FAR].shadow.needsUpdate = true;
    this._dummy.layers.mask = this.camera.layers.mask;
    renderer.setRenderTarget(this._tiny);
    renderer.render(this.scene, this._dummy);
    renderer.setRenderTarget(target);

    for (const o of still) o.castShadow = false;
    for (const o of live) o.castShadow = true;
    this.events.emit('shadows:bake', false);
    this._bakedDirection.copy(this.lightDirection);
    this.baked = true;
    this.bakeMs = performance.now() - t0;
  }

  update() {
    if (!this.baked) return;
    if (this._bakedDirection.dot(this.lightDirection) < REBAKE_ANGLE) this.requestBake(0.4);
    if (performance.now() >= this.bakeAt) this.bake();
    if (++this._frame % 90 === 0) this._sweep();
    this._followCamera();
  }

  /** A mesh that started casting after the bake joins the baked set. */
  _sweep() {
    let found = false;
    this.scene.traverse((o) => {
      if (!o.isMesh || !o.castShadow || this._isLive(o)) return;
      o.castShadow = false;
      if (!o.userData.bakedShadow && !o.userData.viewDependent) found = true;
      o.userData.bakedShadow = true;
    });
    if (found) this.requestBake(0.5);
  }

  _isLive(o) {
    if (o.userData.dynamicShadow) return true;
    for (let p = o.parent; p; p = p.parent) if (p.name === 'traffic' || p.userData.dynamicShadow) return true;
    return false;
  }

  _allocate(index, w, h) {
    const { shadow } = this.lights[index];
    if (shadow.map && shadow.mapSize.x === w && shadow.mapSize.y === h) return;
    if (shadow.map) { shadow.map.depthTexture.dispose(); shadow.map.dispose(); }
    // three would pair a 32-bit depth buffer with an RGBA colour buffer nobody reads; at 8192 texels
    // a side that is half a gigabyte. Sixteen bits over the light's range resolve about 3 cm.
    const map = new THREE.WebGLRenderTarget(w, h, { format: THREE.RedFormat, generateMipmaps: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    const depth = new THREE.DepthTexture(w, h, THREE.UnsignedShortType);
    depth.format = THREE.DepthFormat;
    depth.compareFunction = THREE.LessEqualCompare;
    depth.minFilter = depth.magFilter = THREE.LinearFilter;
    map.depthTexture = depth;
    shadow.map = map;
    shadow.mapSize.set(w, h);
    shadow.needsUpdate = true;
  }

  _setView() {
    _view.lookAt(_origin, this.lightDirection, _up);
    _viewInv.copy(_view);
    _view.invert();
  }

  _fit(index, points, texel) {
    const box = new THREE.Box3();
    for (const p of points) box.expandByPoint(_v.copy(p).applyMatrix4(_view));
    box.expandByScalar(4);
    const w = box.max.x - box.min.x, h = box.max.y - box.min.y;
    const t = Math.max(texel, w / MAX_MAP, h / MAX_MAP);
    const mw = Math.ceil(w / t), mh = Math.ceil(h / t);
    this._allocate(index, mw, mh);
    const light = this.lights[index];
    const upstream = 500;
    _v.set((box.min.x + box.max.x) / 2, (box.min.y + box.max.y) / 2, box.max.z + upstream);
    this._place(light, _v, (mw * t) / 2, (mh * t) / 2, box.max.z - box.min.z + upstream + 20, t);
  }

  /** Put the light at `at` (light-view space) looking along the sun. */
  _place(light, at, halfW, halfH, depth, texel) {
    const cam = light.shadow.camera;
    cam.left = -halfW; cam.right = halfW; cam.top = halfH; cam.bottom = -halfH;
    cam.near = 0; cam.far = depth;
    cam.updateProjectionMatrix();
    light.position.copy(at).applyMatrix4(_viewInv);
    light.target.position.copy(light.position).addScaledVector(this.lightDirection, 10);
    light.updateMatrixWorld();
    light.target.updateMatrixWorld();
    light.shadow.normalBias = Math.min(0.9, texel * 1.9);
    light.shadow.bias = -(0.05 + texel * 0.55) / depth;
    light.shadow.radius = THREE.MathUtils.clamp(0.5 / texel, 1.15, 4.2);
  }

  _followCamera() {
    const light = this.lights[CARS];
    const e = this.camera.matrixWorld.elements;
    const fy = Math.min(-0.12, -e[9]);
    const reach = Math.min(900, Math.max(20, (e[13] - this.groundY) / -fy));
    const radius = 90 * 1.4 ** Math.ceil(Math.log(Math.max(1, (reach * 0.62) / 90)) / Math.log(1.4));
    const texel = (2 * radius) / CARS_MAP;
    this._setView();
    _v.set(e[12] - e[8] * reach, this.groundY, e[14] - e[10] * reach).applyMatrix4(_view);
    _v.x = Math.round(_v.x / texel) * texel;
    _v.y = Math.round(_v.y / texel) * texel;
    const depth = radius * 2.4 + 120;
    _v.z += depth / 2;
    this._place(light, _v, radius, radius, depth, texel);
    light.shadow.needsUpdate = true;
  }

  dispose() {
    for (const l of this.lights) { this.scene.remove(l, l.target); l.dispose(); }
    this._tiny.dispose();
  }
}

let patched = false;
function patchShaderChunks() {
  if (patched) return;
  patched = true;
  const chunk = THREE.ShaderChunk;
  chunk.shadowmap_pars_fragment += /* glsl */`
#if defined( USE_SHADOWMAP ) && defined( SHADOWMAP_TYPE_PCF ) && NUM_DIR_LIGHT_SHADOWS == 3
	float stageTaps( sampler2DShadow map, vec2 texel, float radius, vec3 c, vec2 spin ) {
		vec2 a = spin * radius * texel, b = vec2( -spin.y, spin.x ) * radius * 0.62 * texel;
		return ( texture( map, vec3( c.xy + a, c.z ) ) + texture( map, vec3( c.xy - a, c.z ) )
			+ texture( map, vec3( c.xy + b, c.z ) ) + texture( map, vec3( c.xy - b, c.z ) ) ) * 0.25;
	}
	bool stageInside( vec3 c ) {
		return c.x > 0.004 && c.x < 0.996 && c.y > 0.004 && c.y < 0.996 && c.z < 1.0;
	}
	float stageSunShadow() {
		float phi = interleavedGradientNoise( gl_FragCoord.xy ) * PI2;
		vec2 spin = vec2( cos( phi ), sin( phi ) );
		float lit = 1.0;
		vec3 c = vDirectionalShadowCoord[ 0 ].xyz;
		if ( stageInside( c ) ) {
			c.z += directionalLightShadows[ 0 ].shadowBias;
			lit = stageTaps( directionalShadowMap[ 0 ], 1.0 / directionalLightShadows[ 0 ].shadowMapSize, directionalLightShadows[ 0 ].shadowRadius, c, spin );
		} else {
			c = vDirectionalShadowCoord[ 1 ].xyz;
			if ( stageInside( c ) ) {
				c.z += directionalLightShadows[ 1 ].shadowBias;
				lit = stageTaps( directionalShadowMap[ 1 ], 1.0 / directionalLightShadows[ 1 ].shadowMapSize, directionalLightShadows[ 1 ].shadowRadius, c, spin );
			}
		}
		c = vDirectionalShadowCoord[ 2 ].xyz;
		if ( lit > 0.0 && stageInside( c ) ) {
			c.z += directionalLightShadows[ 2 ].shadowBias;
			lit = min( lit, stageTaps( directionalShadowMap[ 2 ], 1.0 / directionalLightShadows[ 2 ].shadowMapSize, directionalLightShadows[ 2 ].shadowRadius, c, spin ) );
		}
		return lit;
	}
	#define STAGE_SUN
#endif
`;
  const src = chunk.lights_fragment_begin;
  const from = src.indexOf('#if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )');
  const to = src.indexOf('#if ( NUM_RECT_AREA_LIGHTS > 0 )');
  if (from < 0 || to < 0) throw new Error('[stage-sun] lights_fragment_begin has changed, the sun patch no longer fits');
  chunk.lights_fragment_begin = src.slice(0, from) + /* glsl */`#if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )
	DirectionalLight directionalLight = directionalLights[ 0 ];
	getDirectionalLightInfo( directionalLight, directLight );
	#ifdef STAGE_SUN
	if ( receiveShadow && dot( geometryNormal, directLight.direction ) > 0.0 ) directLight.color *= stageSunShadow();
	#endif
	RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
#endif

` + src.slice(to);
}
