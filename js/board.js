// Single source of truth: scene graph -> manufacturing geometry in BOARD coords
// (front view, origin top-left, y down). The 2D view, 3D textures and every exporter read this.
import { BOARD, circle, contoursToPolys, intersectConvex, mirrorX, rect, bbox, roundedRect, subtractConvex } from './geometry.js';
import { macro, coilZones, circuitZone } from './rf-macro.js';
import { objectPolys, objectBox, drillPoints } from './shapes.js';

const expand = (poly, m) => { const b = bbox([poly]); return rect((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, b.w + 2 * m, b.h + 2 * m); };

export function boardMacro() {
  const m = macro();
  const mx = ([x, y]) => [BOARD.w - x, y];
  return {
    tracks: m.tracks.map((t) => ({ ...t, pts: t.pts.map(mx) })),
    vias: m.vias.map((v) => ({ ...v, x: BOARD.w - v.x })),
    tie: { end: mx(m.tie.end), via: mx(m.tie.via) },
    parts: m.parts.map((p) => ({
      ...p, bx: BOARD.w - p.x, by: p.y,
      pads: p.pads.map((q) => ({ ...q, x: BOARD.w - (p.x + q.dx), y: p.y + q.dy })),
    })),
  };
}

export function buildBoard(state) {
  const empty = () => ({ cu: [], mask: [], silk: [] });
  const board = { F: empty(), B: empty(), macro: boardMacro(), drills: [], items: [], outline: roundedRect(0, 0, BOARD.w, BOARD.h, BOARD.r) };
  const toBoard = (o, poly) => (o.side === 'back' ? mirrorX(poly) : poly);

  for (const o of state.objects) {
    const item = { obj: o, box: toBoard(o, objectBox(o)), polys: objectPolys(o, state).map((p) => toBoard(o, p)), drills: [] };
    if (o.type === 'drill') {
      item.drills = drillPoints(o).map((d) => ({ ...d, x: o.side === 'back' ? BOARD.w - d.x : d.x, plated: d.ring > 0 }));
      board.drills.push(...item.drills);
    }
    board.items.push(item);
  }

  const carvers = (side) => [
    ...coilZones().slice(0, 1), circuitZone(),
    ...board.drills.map((d) => circle(d.x, d.y, d.d / 2 + d.ring + 0.3, 0.02)),
    ...board.items.filter((i) => i.obj.type !== 'drill' && i.obj.finish === 'bare_fr4').map((i) => expand(i.box, 0.3)),
    ...board.items.filter((i) => i.obj.type === 'qr' && i.obj.side === side).map((i) => expand(i.box, 0.8)),
  ];
  const inset = roundedRect(0.4, 0.4, BOARD.w - 0.8, BOARD.h - 0.8, BOARD.r - 0.4);

  for (const item of board.items) {
    const o = item.obj;
    if (o.type === 'drill') continue;
    const side = o.side === 'back' ? 'B' : 'F';
    const layer = board[side];
    if (o.type === 'pattern' && o.finish !== 'silkscreen') {
      // Automatic RF window: patterns never reach the coil, circuit, drills or edge.
      let polys = item.polys.flatMap((p) => intersectConvex(p, inset));
      for (const win of carvers(o.side)) polys = polys.flatMap((p) => subtractConvex(p, win));
      item.polys = polys;
    }
    if (o.finish === 'exposed_copper') { layer.cu.push(...item.polys); layer.mask.push(...item.polys); }
    else if (o.finish === 'embossed_copper') layer.cu.push(...item.polys);
    else if (o.finish === 'bare_fr4') layer.mask.push(...item.polys);
    else layer.silk.push(...item.polys); // silkscreen, and unknown future finishes
  }

  // Polarity marks: LED cathode and U1 pin 1.
  board.B.silk.push(circle(BOARD.w - 7.8, 48.5, 0.2, 0.01), circle(BOARD.w - 24.95, 48.4, 0.18, 0.01));

  for (const d of board.drills) {
    if (!d.plated) continue;
    const outer = circle(d.x, d.y, d.d / 2 + d.ring, 0.01), inner = circle(d.x, d.y, d.d / 2, 0.01);
    for (const s of ['F', 'B']) {
      board[s].cu.push(...contoursToPolys([outer, inner]));
      board[s].mask.push(outer);
    }
  }
  return board;
}
