import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { GTAOShader, generateMagicSquareNoise } from 'three/addons/shaders/GTAOShader.js';

/**
 * Half-resolution ambient occlusion for the stage screen (?stage=1).
 *
 * The same horizon search as the engine's GTAO pass, with two differences: normals come from the
 * scene depth, so the city is not drawn a second time, and the result is computed for a quarter of
 * the pixels. `texture` holds (occlusion, view depth in metres); GroundFXPass reads it and picks,
 * per pixel, the neighbours that lie on the same surface.
 */
const VERT = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4( position.xy, 0.0, 1.0 ); }';

const BLUR = /* glsl */`
varying vec2 vUv;
uniform sampler2D tAO;
uniform vec2 uStep;
void main() {
	vec2 c = texture2D( tAO, vUv ).rg;
	float sum = c.r, weight = 1.0, tolerance = 0.25 + c.g * 0.012;
	for ( int i = -2; i <= 2; i ++ ) {
		if ( i == 0 ) continue;
		vec2 s = texture2D( tAO, vUv + uStep * float( i ) ).rg;
		float w = max( 0.0, 1.0 - abs( s.g - c.g ) / tolerance );
		sum += s.r * w;
		weight += w;
	}
	gl_FragColor = vec4( sum / weight, c.g, 0.0, 1.0 );
}`;

export class StageAO extends Pass {
  constructor(camera) {
    super();
    this.name = 'StageAO';
    this.needsSwap = false;
    this.camera = camera;
    const make = (name) => {
      const rt = new THREE.WebGLRenderTarget(1, 1, {
        type: THREE.HalfFloatType, format: THREE.RGFormat, depthBuffer: false, generateMipmaps: false,
        minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter,
      });
      rt.texture.name = name;
      return rt;
    };
    this.rawTarget = make('stage-ao-raw');
    this.target = make('stage-ao');
    this.material = new THREE.ShaderMaterial({
      name: 'stage-ao',
      defines: {
        ...GTAOShader.defines, NORMAL_VECTOR_TYPE: 0, SCREEN_SPACE_RADIUS: 1, SCREEN_SPACE_RADIUS_SCALE: '50.0', SAMPLES: 9,
        FRAGMENT_OUTPUT: 'vec4( ao, -viewPos.z, 0.0, 1.0 )',
      },
      uniforms: THREE.UniformsUtils.clone(GTAOShader.uniforms),
      vertexShader: VERT,
      fragmentShader: GTAOShader.fragmentShader,
      blending: THREE.NoBlending, depthTest: false, depthWrite: false,
    });
    const u = this.material.uniforms;
    u.tNoise.value = this.noise = generateMagicSquareNoise();
    u.radius.value = 0.17;
    u.distanceExponent.value = 1.2;
    u.thickness.value = 1.6;
    u.scale.value = 1.65;
    u.distanceFallOff.value = 1;
    this.blur = new THREE.ShaderMaterial({
      name: 'stage-ao-blur',
      uniforms: { tAO: { value: null }, uStep: { value: new THREE.Vector2() } },
      vertexShader: VERT, fragmentShader: BLUR,
      blending: THREE.NoBlending, depthTest: false, depthWrite: false,
    });
    this.quad = new FullScreenQuad(this.material);
  }

  get texture() { return this.target.texture; }

  setSize(width, height) {
    const w = Math.max(1, width >> 1), h = Math.max(1, height >> 1);
    this.rawTarget.setSize(w, h);
    this.target.setSize(w, h);
    this.material.uniforms.resolution.value.set(w, h);
  }

  render(renderer, writeBuffer, readBuffer) {
    const { camera, quad, blur, rawTarget, target } = this;
    const u = this.material.uniforms;
    u.tDepth.value = readBuffer.depthTexture;
    u.cameraNear.value = camera.near;
    u.cameraFar.value = camera.far;
    u.cameraProjectionMatrix.value.copy(camera.projectionMatrix);
    u.cameraProjectionMatrixInverse.value.copy(camera.projectionMatrixInverse);
    u.cameraWorldMatrix.value.copy(camera.matrixWorld);
    const clear = renderer.getClearColor(_clear), alpha = renderer.getClearAlpha(), auto = renderer.autoClear;
    renderer.setClearColor(0xffffff, 1);
    renderer.autoClear = false;
    const { width: w, height: h } = target;
    quad.material = this.material;
    renderer.setRenderTarget(target);
    renderer.clear(true, false, false);
    quad.render(renderer);
    quad.material = blur;
    blur.uniforms.tAO.value = target.texture;
    blur.uniforms.uStep.value.set(1 / w, 0);
    renderer.setRenderTarget(rawTarget);
    quad.render(renderer);
    blur.uniforms.tAO.value = rawTarget.texture;
    blur.uniforms.uStep.value.set(0, 1 / h);
    renderer.setRenderTarget(target);
    quad.render(renderer);
    renderer.setClearColor(clear, alpha);
    renderer.autoClear = auto;
  }

  dispose() {
    this.rawTarget.dispose(); this.target.dispose(); this.noise.dispose();
    this.material.dispose(); this.blur.dispose(); this.quad.dispose();
  }
}

const _clear = new THREE.Color();
