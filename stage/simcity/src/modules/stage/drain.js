import * as THREE from 'three';

const MAX = 3;

/**
 * Drains the colour out of a district and puts it back. A district is grey between two circles:
 * the outer one grows when the app goes down, the inner one grows when it recovers. Instanced
 * objects test their own origin, so a tower or a tree flips as a whole.
 */
export function createDrain(engine, districts) {
  const uniforms = {
    uDrainRing: { value: Array.from({ length: MAX }, () => new THREE.Vector4(0, 0, 0, 0)) },
    uDrainGlow: { value: Array.from({ length: MAX }, () => new THREE.Vector2(0, 0)) },
    uDrainOn: { value: 0 },
  };
  const rings = districts.slice(0, MAX).map((d, i) => {
    uniforms.uDrainRing.value[i].set(d.x, d.z, 0, 0);
    return { d, i, inner: 0, outer: 0 };
  });

  const VERT = /* glsl */ `
{
  vec4 drO = vec4( transformed, 1.0 );
  vDrain.z = 0.0;
  #ifdef USE_BATCHING
    drO = batchingMatrix * vec4( 0.0, 0.0, 0.0, 1.0 );
    vDrain.z = 1.0;
  #endif
  #ifdef USE_INSTANCING
    drO = instanceMatrix * vec4( 0.0, 0.0, 0.0, 1.0 );
    vDrain.z = 1.0;
  #endif
  vDrain.xy = ( modelMatrix * drO ).xz;
}
`;
  const FRAG = /* glsl */ `
if ( uDrainOn > 0.5 ) {
  for ( int i = 0; i < ${MAX}; i ++ ) {
    vec4 r = uDrainRing[ i ];
    if ( r.w <= 0.0 ) continue;
    float jitter = vDrain.z * ( fract( sin( dot( floor( vDrain.xy * 0.2 ), vec2( 12.9898, 78.233 ) ) ) * 43758.5453 ) - 0.5 ) * 22.0;
    float d = distance( vDrain.xy, r.xy ) + jitter;
    float dead = smoothstep( r.w + 5.0, r.w - 5.0, d ) * ( r.z > 0.0 ? smoothstep( r.z - 5.0, r.z + 5.0, d ) : 1.0 );
    float lum = dot( gl_FragColor.rgb, vec3( 0.2126, 0.7152, 0.0722 ) );
    gl_FragColor.rgb = mix( gl_FragColor.rgb, vec3( 0.44, 0.46, 0.50 ) * lum, dead * 0.96 );
    float fall = exp( -pow( ( d - r.w ) / 11.0, 2.0 ) ) * uDrainGlow[ i ].x;
    float rise = exp( -pow( ( d - r.z ) / 15.0, 2.0 ) ) * uDrainGlow[ i ].y;
    gl_FragColor.rgb += vec3( 1.5, 0.16, 0.05 ) * fall + vec3( 1.2, 0.86, 0.34 ) * rise;
  }
}
`;

  engine.addMaterialHook((shader, material) => {
    if (material.name && material.name.startsWith('traffic/')) return;
    if (shader.vertexShader.includes('vDrain')) return;
    if (!shader.vertexShader.includes('#include <project_vertex>') || !shader.fragmentShader.includes('#include <opaque_fragment>')) return;
    shader.vertexShader = 'varying vec3 vDrain;\n' + shader.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>' + VERT);
    shader.fragmentShader = `uniform vec4 uDrainRing[${MAX}];\nuniform vec2 uDrainGlow[${MAX}];\nuniform float uDrainOn;\nvarying vec3 vDrain;\n`
      + shader.fragmentShader.replace('#include <opaque_fragment>', '#include <opaque_fragment>' + FRAG);
    Object.assign(shader.uniforms, uniforms);
  });

  /** level: 0 healthy, 0.5 some copies dead, 1 nobody gets in. Returns how far the golden wave has come, 0 without one. */
  return function update(id, level, dt) {
    const g = rings.find((r) => r.d.id === id);
    if (!g) return 0;
    const full = g.d.radius * 1.12;
    const goal = level >= 1 ? full : level > 0 ? g.d.radius * 0.45 : 0;
    const glow = uniforms.uDrainGlow.value[g.i];
    let fall = 0, rise = 0;
    if (goal > 0) {
      if (g.inner > 0) g.inner = Math.max(0, g.inner - 140 * dt);
      if (g.outer < goal) { g.outer = Math.min(goal, g.outer + 52 * dt); fall = 1; }
    } else if (g.outer > 0) {
      g.inner += (34 + g.inner * 0.35) * dt;
      rise = 1;
      if (g.inner > g.outer + 45) g.inner = g.outer = 0;
    }
    glow.x += (fall - glow.x) * Math.min(1, dt * 5);
    glow.y += (rise * (g.outer > 0 ? 1 : 0) - glow.y) * Math.min(1, dt * 5);
    uniforms.uDrainRing.value[g.i].set(g.d.x, g.d.z, g.inner, g.outer);
    uniforms.uDrainOn.value = rings.some((r) => r.outer > 0) ? 1 : 0;
    return goal > 0 ? 0 : g.inner;
  };
}
