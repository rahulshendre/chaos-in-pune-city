/**
 * traffic - vehicle shells for the stage screen (?stage=1), drawn where a car is under 30 pixels long.
 *
 * A jam of 1600 cars seen from a few hundred metres is all sub-pixel triangles with the far shells of
 * VehicleModels.js (about 640 each). These have a tenth of that and keep what still reads at that size:
 * paint and glass in the right proportions, dark wheels, and the lamps at both ends.
 *
 * Same local frame and vertex attributes as VehicleModels.js.
 */
import { MeshBuilder, lin } from './Geometry.js';
import { VEHICLE_SPECS, axlesOf } from './VehicleModels.js';

const PAINT = { color: [1, 1, 1], paint: 1, metal: 0, rough: 0.30, cls: 1 };
const PAINT2 = { color: [1, 1, 1], paint2: 1, metal: 0, rough: 0.30, cls: 1 };
const GLASS = { color: lin(0x0e1216), metal: 0, rough: 0.06, cls: 2 };
const GLASS_BUS = { color: lin(0x11161b), metal: 0, rough: 0.06, cls: 3, light: 10 };
const BUMPER = { color: lin(0x2b2f33), metal: 0.06, rough: 0.60 };
const TRIM = { color: lin(0x23262a), metal: 0.12, rough: 0.55 };
const DARK = { color: lin(0x101215), metal: 0, rough: 0.92 };
const TYRE = { color: lin(0x141619), metal: 0, rough: 0.90, cls: 5 };
const LAMP_F = { color: lin(0xd4dde6), metal: 0.10, rough: 0.10, cls: 6, light: 1 };
const LAMP_R = { color: lin(0x520a07), metal: 0.05, rough: 0.10, cls: 6, light: 2 };

/** Quad or triangle facing `out`; `normals` gives one normal per corner where the body is rounded. */
function face(b, style, out, corners, normals) {
  const [p, q, r] = corners;
  const u = [q[0] - p[0], q[1] - p[1], q[2] - p[2]], v = [r[0] - p[0], r[1] - p[1], r[2] - p[2]];
  const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const flip = n[0] * out[0] + n[1] * out[1] + n[2] * out[2] < 0;
  const l = Math.hypot(n[0], n[1], n[2]) * (flip ? -1 : 1) || 1;
  const ids = corners.map((c, i) => {
    const m = normals ? normals[i] : [n[0] / l, n[1] / l, n[2] / l];
    const k = Math.hypot(m[0], m[1], m[2]);
    return b.vert(c[0], c[1], c[2], m[0] / k, m[1] / k, m[2] / k, style);
  });
  if (flip) ids.reverse();
  if (ids.length === 4) b.quad(ids[0], ids[1], ids[2], ids[3]);
  else b.tri(ids[0], ids[1], ids[2]);
}

const pair = (fn) => { fn(1); fn(-1); };

function wheels(b, spec) {
  const r = spec.wheelR, x = spec.wid * 0.5 + 0.004;
  for (const a of axlesOf(spec)) {
    pair((s) => face(b, TYRE, [s, 0, 0], [[s * x, 0.02, a.z - r], [s * x, 0.02, a.z + r], [s * x, r * 2, a.z + r * 0.8], [s * x, r * 2, a.z - r * 0.8]]));
  }
}

/** Upright panel across the vehicle at `z`, facing forward (dir 1) or back (dir -1). */
function across(b, style, dir, z, hw, y0, y1, x0 = -hw) {
  face(b, style, [0, 0, dir], [[x0, y0, z], [hw, y0, z], [hw, y1, z], [x0, y1, z]]);
}

/** Pair of lamps sitting on the panel at `z`. */
function lamps(b, style, dir, z, xIn, xOut, y0, y1) {
  pair((s) => face(b, style, [0, 0, dir], [[s * xIn, y0, z + dir * 0.02], [s * xOut, y0, z + dir * 0.02], [s * xOut, y1, z + dir * 0.02], [s * xIn, y1, z + dir * 0.02]]));
}

function car(b, spec) {
  const hz = spec.len * 0.5, hw = spec.wid * 0.5, end = hw * 0.9;
  const low = spec.sill + 0.115, bumper = spec.sill + (spec.belt - spec.sill) * 0.36;
  const body = [[-hz, spec.tail, end], [spec.blBase, spec.belt, hw], [spec.wsBase, spec.belt, hw], [hz, spec.nose, end]];
  pair((s) => {
    for (let i = 0; i < 3; i++) {
      const [z0, y0, w0] = body[i], [z1, y1, w1] = body[i + 1];
      face(b, PAINT, [s, 0, 0], [[s * w0, low, z0], [s * w1, low, z1], [s * w1, y1, z1], [s * w0, y0, z0]],
        [[s, -0.12, 0], [s, -0.12, 0], [s, 0.5, 0], [s, 0.5, 0]]);
    }
    face(b, DARK, [s, 0, 0], [[s * hw, spec.sill * 0.5, -hz * 0.96], [s * hw, spec.sill * 0.5, hz * 0.96], [s * hw, low, hz * 0.96], [s * hw, low, -hz * 0.96]]);
  });
  for (const [i, tilt] of [[0, -0.12], [2, 0.12]]) {
    const [z0, y0, w0] = body[i], [z1, y1, w1] = body[i + 1];
    face(b, PAINT, [0, 1, 0], [[-w0, y0, z0], [w0, y0, z0], [w1, y1, z1], [-w1, y1, z1]], [[-0.3, 1, tilt], [0.3, 1, tilt], [0.3, 1, tilt], [-0.3, 1, tilt]]);
  }
  across(b, BUMPER, 1, hz, end, spec.sill * 0.6, bumper);
  across(b, PAINT, 1, hz, end, bumper, spec.nose);
  across(b, BUMPER, -1, -hz, end, spec.sill * 0.6, bumper);
  across(b, PAINT, -1, -hz, end, bumper, spec.tail);
  const h = spec.belt - spec.sill, fy = spec.sill + h * 0.62, ry = spec.sill + h * 0.66;
  lamps(b, LAMP_F, 1, hz, end * 0.44, end * 0.94, fy - h * 0.10, fy + h * 0.10);
  lamps(b, LAMP_R, -1, -hz, end * 0.50, end * 0.95, ry - h * 0.13, ry + h * 0.13);

  // greenhouse: base and roof corners, with the painted pillars beside the side glass
  const cabin = hw * 0.915, base = cabin * 0.86, sideLow = cabin * 0.955, top = cabin * 0.86;
  const { belt, roof, wsBase, blBase, roofF, roofR } = spec;
  const edge = roof - 0.075;
  face(b, GLASS, [0, 0.4, 1], [[-base, belt, wsBase], [base, belt, wsBase], [top, roof, roofF], [-top, roof, roofF]]);
  face(b, GLASS, [0, 0.4, -1], [[-base, belt, blBase], [base, belt, blBase], [top, roof, roofR], [-top, roof, roofR]]);
  face(b, PAINT, [0, 1, 0], [[-top, roof, roofR], [top, roof, roofR], [top, roof, roofF], [-top, roof, roofF]],
    [[-0.35, 1, -0.2], [0.35, 1, -0.2], [0.35, 1, 0.2], [-0.35, 1, 0.2]]);
  const glassF = roofF + (wsBase - roofF) * 0.62, glassR = roofR - (roofR - blBase) * 0.58;
  pair((s) => {
    face(b, PAINT, [s, 0.2, 0], [[s * base, belt, wsBase], [s * top, roof, roofF], [s * sideLow, belt, glassF]]);
    face(b, PAINT, [s, 0.2, 0], [[s * base, belt, blBase], [s * top, roof, roofR], [s * sideLow, belt, glassR]]);
    face(b, GLASS, [s, 0.2, 0], [[s * sideLow, belt, glassR], [s * sideLow, belt, glassF], [s * (top + 0.02), edge, roofF], [s * (top + 0.02), edge, roofR]]);
    face(b, PAINT, [s, 0.6, 0], [[s * (top + 0.02), edge, roofR], [s * (top + 0.02), edge, roofF], [s * top, roof, roofF], [s * top, roof, roofR]]);
  });
}

/** Upright side panels, both sides. */
function flank(b, style, hw, z0, z1, y0, y1, n0 = 0, n1 = 0) {
  pair((s) => face(b, style, [s, 0, 0], [[s * hw, y0, z0], [s * hw, y0, z1], [s * hw, y1, z1], [s * hw, y1, z0]],
    [[s, n0, 0], [s, n0, 0], [s, n1, 0], [s, n1, 0]]));
}

function roofPanel(b, style, hw, z0, z1, y) {
  face(b, style, [0, 1, 0], [[-hw, y, z0], [hw, y, z0], [hw, y, z1], [-hw, y, z1]], [[-0.35, 1, 0], [0.35, 1, 0], [0.35, 1, 0], [-0.35, 1, 0]]);
}

function van(b, spec) {
  const hz = spec.len * 0.5, hw = spec.wid * 0.5, end = hw * 0.9;
  const { belt, roof, sill, cabEnd } = spec, shield = cabEnd + 1.15, low = sill + 0.2;
  flank(b, TRIM, hw, -hz, hz * 0.97, sill * 0.6, low);
  flank(b, PAINT, hw, -hz, hz * 0.97, low, belt);
  flank(b, PAINT2, hw, -hz, shield, belt, roof - 0.12, 0, 0.5);
  flank(b, GLASS, hw + 0.006, cabEnd, shield, belt + 0.08, belt + 0.75);
  pair((s) => face(b, PAINT2, [s, 0, 0], [[s * hw, belt, shield], [s * hw, belt, hz - 0.1], [s * hw * 0.95, roof - 0.12, shield]]));
  roofPanel(b, PAINT2, hw * 0.95, -hz, shield, roof);
  face(b, GLASS, [0, 0.5, 1], [[-end, belt + 0.04, hz - 0.1], [end, belt + 0.04, hz - 0.1], [hw * 0.9, roof - 0.06, shield], [-hw * 0.9, roof - 0.06, shield]]);
  across(b, BUMPER, 1, hz, end, sill * 0.6, belt * 0.44);
  across(b, PAINT, 1, hz, end, belt * 0.44, belt + 0.04);
  across(b, BUMPER, -1, -hz, hw, sill * 0.6, belt * 0.44);
  across(b, PAINT, -1, -hz, hw, belt * 0.44, belt);
  across(b, PAINT2, -1, -hz, hw, belt, roof - 0.05);
  lamps(b, LAMP_F, 1, hz, end * 0.48, end * 0.94, belt * 0.68 - 0.1, belt * 0.68 + 0.1);
  lamps(b, LAMP_R, -1, -hz, hw * 0.66, hw * 0.9, roof - 1.12, roof - 0.77);
  wheels(b, spec);
}

function truck(b, spec) {
  const hw = spec.wid * 0.5, [c0, c1] = spec.cabZ, [z0, z1] = spec.boxZ, { cabRoof, boxTop, boxBottom } = spec;
  flank(b, DARK, hw * 0.96, z0, c1, 0.34, boxBottom);
  flank(b, PAINT, hw, c0, c1, 0.7, cabRoof - 0.15, 0, 0.4);
  flank(b, GLASS, hw + 0.006, c0 + 1.1, c1 - 0.2, 1.64, cabRoof - 0.3);
  flank(b, PAINT2, hw, z0, z1, boxBottom + 0.1, boxTop);
  roofPanel(b, PAINT, hw * 0.94, c0, c1 - 0.5, cabRoof);
  roofPanel(b, PAINT2, hw, z0, z1, boxTop);
  across(b, PAINT2, 1, z1, hw, cabRoof - 0.2, boxTop);
  across(b, PAINT2, -1, z0, hw, boxBottom, boxTop);
  across(b, DARK, -1, z0, hw * 0.9, 0.4, boxBottom);
  across(b, BUMPER, 1, c1, hw * 0.92, 0.4, 1.05);
  across(b, PAINT, 1, c1, hw * 0.92, 1.05, 1.6);
  face(b, GLASS, [0, 0.3, 1], [[-hw * 0.92, 1.6, c1], [hw * 0.92, 1.6, c1], [hw * 0.92, cabRoof - 0.16, c1 - 0.4], [-hw * 0.92, cabRoof - 0.16, c1 - 0.4]]);
  lamps(b, LAMP_F, 1, c1 + 0.08, hw * 0.51, hw * 0.85, 0.9, 1.14);
  lamps(b, LAMP_R, -1, z0 - 0.04, hw * 0.61, hw * 0.87, boxBottom - 0.36, boxBottom - 0.07);
  wheels(b, spec);
}

function bus(b, spec) {
  const hz = spec.len * 0.5, hw = spec.wid * 0.5, { floor, winLo, winHi, roof } = spec;
  flank(b, DARK, hw, -hz, hz, 0.34, floor);
  flank(b, PAINT, hw, -hz, hz, floor, roof - 0.2, 0, 0.5);
  flank(b, PAINT2, hw + 0.006, -hz + 0.1, hz - 0.1, floor + 0.12, winLo - 0.16);
  flank(b, GLASS_BUS, hw + 0.006, -hz + 0.5, hz - 0.62, winLo + 0.05, winHi - 0.07);
  roofPanel(b, PAINT, hw * 0.94, -hz, hz, roof);
  for (const dir of [1, -1]) {
    across(b, BUMPER, dir, dir * hz, hw * 0.95, 0.4, winLo - 0.2);
    across(b, PAINT, dir, dir * hz, hw * 0.95, winLo - 0.2, roof);
  }
  across(b, GLASS, 1, hz + 0.02, hw * 0.86, winLo - 0.15, winHi + 0.3);
  across(b, GLASS_BUS, -1, -hz - 0.02, hw * 0.77, winLo + 0.06, winHi - 0.06);
  lamps(b, LAMP_F, 1, hz, hw * 0.45, hw * 0.79, floor + 0.09, floor + 0.31);
  lamps(b, LAMP_R, -1, -hz, hw * 0.51, hw * 0.81, winLo - 0.51, winLo - 0.17);
  wheels(b, spec);
}

export function buildDistantVehicle(id) {
  const spec = VEHICLE_SPECS[id];
  const b = new MeshBuilder();
  if (spec.kind === 'car') { car(b, spec); wheels(b, spec); }
  else if (spec.kind === 'box') van(b, spec);
  else if (spec.kind === 'truck') truck(b, spec);
  else bus(b, spec);
  return b.geometry();
}
