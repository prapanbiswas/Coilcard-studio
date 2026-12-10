// LOCKED 13.56 MHz NFC macro. All coordinates are mm as seen looking at the BACK face.
// Do not edit these numbers without re-tuning and re-testing a physical board.
import { BOARD, hexagon, mirrorX, rect } from './geometry.js';

export const COIL = Object.freeze({
  cx: 23.0, cy: 27.0,
  outer: 31.5,      // flat-to-flat, copper edge to copper edge
  width: 0.30, space: 0.30,
  turns: 7,         // 6 turns gives only ~2.05 uH at this size; 7 gives ~2.6 uH
  keepout: 33.0,
});
export const CHIP_PF = 50; // NTAG213F input capacitance

// Modified Wheeler estimate for a hexagonal spiral (Mohan et al.), in henries.
export function estimateInductance(c = COIL) {
  const din = c.outer - 2 * (c.turns * c.width + (c.turns - 1) * c.space);
  const davg = (c.outer + din) / 2000, rho = (c.outer - din) / (c.outer + din);
  return (2.33 * 4e-7 * Math.PI * c.turns ** 2 * davg) / (1 + 3.82 * rho);
}
export function resonanceMHz(L = estimateInductance(), pF = CHIP_PF) {
  return 1 / (2 * Math.PI * Math.sqrt(L * pF * 1e-12)) / 1e6;
}

const START_X = COIL.cx - 1.5;   // outer lead (net LA)
const END_X = COIL.cx + 1.5;     // inner lead (net LB)
const VIA_IN = [END_X, COIL.cy + 11.0];
const VIA_OUT = [END_X, 44.5];

function spiral() {
  const pitch = COIL.width + COIL.space, a0 = (COIL.outer - COIL.width) / 2, n = 6 * COIL.turns;
  const line = (k) => {
    const t = ((90 + 60 * k) * Math.PI) / 180;
    return { nx: Math.cos(t), ny: Math.sin(t), d: a0 - (pitch * k) / 6 };
  };
  const pts = [[START_X, COIL.cy + a0]];
  for (let k = 0; k < n; k++) {
    const A = line(k), B = line(k + 1), det = A.nx * B.ny - A.ny * B.nx;
    pts.push([COIL.cx + (A.d * B.ny - A.ny * B.d) / det, COIL.cy + (A.nx * B.d - A.d * B.nx) / det]);
  }
  const yEnd = COIL.cy + line(n).d;
  pts.push([END_X, yEnd]);
  return { pts, end: [END_X, yEnd] };
}

const pad = (num, dx, dy, w, h, net) => ({ num, dx, dy, w, h, net });

export const PARTS = Object.freeze([
  { ref: 'U1', value: 'NTAG213F (NT2H1311F0DTL)', footprint: 'HXSON-4_1.5x2mm', lcsc: 'C2654853', x: 23.0, y: 47.5,
    rot: 180, body: [2.0, 1.5, 0.5],
    pads: [pad(1, 0.9, 0.25, 0.45, 0.25, 'GND_FD'), pad(2, 0.9, -0.25, 0.45, 0.25, 'LB'),
           pad(3, -0.9, -0.25, 0.45, 0.25, 'GND_FD'), pad(4, -0.9, 0.25, 0.45, 0.25, 'LA')] },
  { ref: 'D1', value: 'BAT54S', footprint: 'SOT-23', lcsc: 'C47546', x: 17.5, y: 48.5, rot: 180, body: [1.3, 2.9, 1.0],
    pads: [pad(1, 0.9375, 0.95, 1.475, 0.6, 'LA'), pad(2, 0.9375, -0.95, 1.475, 0.6, ''),
           pad(3, -0.9375, 0, 1.475, 0.6, 'RECT')] },
  { ref: 'R1', value: '1.5k 1%', footprint: '0603', lcsc: 'C22843', x: 13.5, y: 48.5, rot: 0, body: [1.6, 0.8, 0.45],
    pads: [pad(1, -0.825, 0, 0.8, 0.95, 'LED_A'), pad(2, 0.825, 0, 0.8, 0.95, 'RECT')] },
  { ref: 'LED1', value: 'Red LED KT-0603R', footprint: 'LED_0603', lcsc: 'C2286', x: 9.5, y: 48.5, rot: 180, body: [1.6, 0.8, 0.55],
    pads: [pad(1, -0.7875, 0, 0.875, 0.95, 'LB'), pad(2, 0.7875, 0, 0.875, 0.95, 'LED_A')] }, // pad 1 = cathode
  { ref: 'C1', value: 'DNP (tuning)', footprint: '0402', lcsc: '', x: 23.0, y: 45.2, rot: 0, body: [1.0, 0.5, 0.3], dnp: true,
    pads: [pad(1, -0.48, 0, 0.56, 0.62, 'LA'), pad(2, 0.48, 0, 0.56, 0.62, 'LB')] },
]);

const tr = (layer, net, width, pts, kind = 'route') => ({ layer, net, width, pts, kind });

export function macro() {
  const s = spiral();
  return {
    tracks: [
      tr('B', 'LA', COIL.width, s.pts, 'coil'),
      tr('B', 'LB', COIL.width, [s.end, VIA_IN], 'tie'),
      tr('F', 'LB', 0.3, [VIA_IN, VIA_OUT], 'bridge'),
      // LA: outer coil end -> C1, U1.4, D1.1
      tr('B', 'LA', 0.25, [[START_X, s.pts[0][1]], [START_X, 47.75], [22.1, 47.75]]),
      tr('B', 'LA', 0.25, [[START_X, 45.2], [22.52, 45.2]]),
      tr('B', 'LA', 0.25, [[START_X, 47.75], [START_X, 49.45], [18.4375, 49.45]]),
      // LB: bridge via -> C1, U1.2, LED cathode
      tr('B', 'LB', 0.25, [VIA_OUT, [END_X, 51.5], [8.7125, 51.5], [8.7125, 48.5]]),
      tr('B', 'LB', 0.25, [[END_X, 45.2], [23.48, 45.2]]),
      tr('B', 'LB', 0.2, [[END_X, 47.25], [23.9, 47.25]]),
      // FD tied to GND under U1 (FD must not float)
      tr('B', 'GND_FD', 0.15, [[22.1, 47.25], [22.55, 47.25], [23.45, 47.75], [23.9, 47.75]]),
      tr('B', 'RECT', 0.25, [[16.5625, 48.5], [14.325, 48.5]]),
      tr('B', 'LED_A', 0.25, [[12.675, 48.5], [10.2875, 48.5]]),
    ],
    vias: [VIA_IN, VIA_OUT].map(([x, y]) => ({ x, y, d: 0.6, drill: 0.3, net: 'LB' })),
    tie: { end: s.end, via: VIA_IN },
    parts: PARTS,
  };
}

// Keep-outs expressed in BOARD (front view) coordinates.
export const coilZones = () => [
  mirrorX(hexagon(COIL.cx, COIL.cy, COIL.keepout)),
  mirrorX(rect(COIL.cx, COIL.cy, COIL.keepout, COIL.keepout)),
];
// Component strip below the coil.
export const circuitZone = () => mirrorX(rect((7.5 + 25.5) / 2, (43.3 + 52.4) / 2, 25.5 - 7.5, 52.4 - 43.3));
export const LED_POS = () => [BOARD.w - 9.5, 48.5];
