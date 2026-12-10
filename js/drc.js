// Non-blocking design rule check. Returns [{ id, level, msg }].
import { BOARD, convexOverlap, pointInPoly, segDist, bbox, rect } from './geometry.js';
import { coilZones } from './rf-macro.js';
import { qrInfo, QR_QUIET } from './shapes.js';

export const RF_MSG = 'RF Zone Overlap: Switch finish to Silkscreen or move outside coil for max read range';

function macroSamples(m, layer) {
  const out = [];
  for (const t of m.tracks) {
    if (t.layer !== layer) continue;
    for (let i = 0; i < t.pts.length - 1; i++) {
      const [a, b] = [t.pts[i], t.pts[i + 1]], n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.15) || 1;
      for (let k = 0; k <= n; k++) out.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n, t.width / 2]);
    }
  }
  if (layer === 'B') for (const p of m.parts) for (const q of p.pads) out.push([q.x, q.y, Math.min(q.w, q.h) / 2]);
  for (const v of m.vias) out.push([v.x, v.y, v.d / 2]);
  return out;
}

function touches(polys, samples, clearance = 0.15) {
  for (const poly of polys) {
    const b = bbox([poly]);
    for (const [x, y, r] of samples) {
      const m = r + clearance;
      if (x < b.x0 - m || x > b.x1 + m || y < b.y0 - m || y > b.y1 + m) continue;
      if (pointInPoly([x, y], poly)) return true;
      for (let i = 0; i < poly.length; i++) if (segDist([x, y], poly[i], poly[(i + 1) % poly.length]) < m) return true;
    }
  }
  return false;
}

export function runDRC(board) {
  const out = [], zones = coilZones();
  const samples = { F: macroSamples(board.macro, 'F'), B: macroSamples(board.macro, 'B') };
  for (const item of board.items) {
    const o = item.obj, add = (level, msg) => out.push({ id: o.id, level, msg });
    const inZone = zones.some((z) => convexOverlap(item.box, z));
    const b = bbox([item.box]);
    if (o.type !== 'pattern' && (b.x0 < 0.2 || b.y0 < 0.2 || b.x1 > BOARD.w - 0.2 || b.y1 > BOARD.h - 0.2)) add('error', 'Extends past the board edge');

    if (o.type === 'drill') {
      const all = [...samples.F, ...samples.B];
      if (item.drills.some((d) => all.some(([x, y, r]) => Math.hypot(x - d.x, y - d.y) < d.d / 2 + d.ring + r + 0.2))) add('error', 'Drill cuts the NFC coil or circuit');
      else if (inZone && item.drills.some((d) => zones.some((z) => pointInPoly([d.x, d.y], z)))) add('warn', RF_MSG);
      if (item.drills.some((d) => Math.min(d.x, d.y, BOARD.w - d.x, BOARD.h - d.y) < d.d / 2 + d.ring + 0.3)) add('error', 'Hole is closer than 0.3 mm to the board edge');
      continue;
    }

    // Holes drilled from the other face are easy to miss while designing.
    if (o.type !== 'pattern' && board.items.some((h) => h.obj.type === 'drill' && h.obj.side !== o.side
        && h.drills.some((d) => convexOverlap(item.box, rect(d.x, d.y, d.d + 2 * d.ring, d.d + 2 * d.ring))))) {
      add('warn', 'A hole placed on the other side passes through this object');
    }

    const side = o.side === 'back' ? 'B' : 'F';
    const copper = o.finish === 'exposed_copper' || o.finish === 'embossed_copper';
    if (o.type === 'pattern' && o.finish !== 'silkscreen') {
      if (inZone) add('info', 'RF window carved automatically around the coil');
      continue;
    }
    if ((copper || (o.finish === 'bare_fr4' && side === 'B')) && touches(item.polys, samples[side])) {
      add('error', o.finish === 'bare_fr4' ? 'Opens solder mask over the NFC circuit' : 'Copper touches the NFC circuit (short)');
    } else if (copper && inZone) add('warn', RF_MSG);
    if (o.finish === 'silkscreen' && side === 'B' && touches(item.polys, samples.B.slice(-30), 0.1)) add('warn', 'Silkscreen over pads will be clipped by the fab');

    if (o.type === 'qr') {
      const qr = qrInfo(o.payload);
      if (!qr) add('error', 'QR payload is empty or too long');
      else {
        const std = o.options.standard ?? true;
        const mod = Math.min(o.width, o.height) / (qr.getModuleCount() + (std ? 2 * QR_QUIET : 0));
        if (mod < 0.4) add('warn', `QR module is ${mod.toFixed(2)} mm; use 0.40 mm or more`);
      }
    }
    if (o.type === 'text' && o.height < 1.2) add('warn', 'Text under 1.2 mm may not be legible after fabrication');
    if (!item.polys.length) add('error', 'Nothing to draw (empty content or missing asset)');
  }
  return out;
}
