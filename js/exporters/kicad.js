// KiCad 7+ board file, plus an EasyEDA Standard PCB document.
// KiCad uses front-view coordinates with y down: the same frame as buildBoard().
import { BOARD } from '../geometry.js';

const f = (v) => +v.toFixed(4);
const q = (s) => `"${String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
const NETS = ['', 'LA', 'LB', 'GND_FD', 'RECT', 'LED_A'];
const net = (name) => `(net ${NETS.indexOf(name)} ${q(name)})`;

export function kicadPcb(board, state) {
  const { macro } = board;
  const out = [
    '(kicad_pcb (version 20221018) (generator coilcard_studio)',
    `  (general (thickness ${state.spec.thickness}))`,
    '  (paper "A4")',
    '  (layers',
    '    (0 "F.Cu" signal) (31 "B.Cu" signal)',
    '    (34 "B.Paste" user) (35 "F.Paste" user) (36 "B.SilkS" user "B.Silkscreen") (37 "F.SilkS" user "F.Silkscreen")',
    '    (38 "B.Mask" user) (39 "F.Mask" user) (44 "Edge.Cuts" user) (46 "B.CrtYd" user) (47 "F.CrtYd" user)',
    '    (48 "B.Fab" user) (49 "F.Fab" user)',
    '  )',
    '  (setup (pad_to_mask_clearance 0.05))',
    ...NETS.map((n, i) => `  (net ${i} ${q(n)})`),
  ];
  const text = (type, value) => `    (fp_text ${type} ${q(value)} (at 0 0) (layer "B.Fab") hide (effects (font (size 1 1) (thickness 0.15)) (justify mirror)))`;

  for (const p of macro.parts) {
    out.push(`  (footprint ${q(`CoilCard:${p.footprint}`)} locked (layer "B.Cu")`, `    (at ${f(p.bx)} ${f(p.by)})`, '    (attr smd)',
      text('reference', p.ref), text('value', p.value));
    for (const pd of p.pads) {
      const layers = p.dnp ? '"B.Cu" "B.Mask"' : '"B.Cu" "B.Paste" "B.Mask"';
      out.push(`    (pad ${q(pd.num)} smd rect (at ${f(pd.x - p.bx)} ${f(pd.y - p.by)}) (size ${pd.w} ${pd.h}) (layers ${layers})${pd.net ? ` ${net(pd.net)}` : ''})`);
    }
    out.push('  )');
  }

  // Net tie where the spiral (LA) meets the return via (LB): electrically the coil is one inductor.
  const { end, via } = macro.tie;
  out.push('  (footprint "CoilCard:CoilNetTie" locked (layer "B.Cu")', `    (at ${f(end[0])} ${f(end[1])})`,
    '    (attr exclude_from_pos_files exclude_from_bom)', text('reference', 'NT1'), text('value', 'coil net tie'),
    '    (net_tie_pad_groups "1, 2")',
    `    (pad "1" smd circle (at 0 0) (size 0.3 0.3) (layers "B.Cu") ${net('LA')})`,
    `    (pad "2" smd circle (at 0 -0.2) (size 0.3 0.3) (layers "B.Cu") ${net('LB')})`,
    '  )');

  for (const t of macro.tracks) {
    let pts = t.pts;
    if (t.kind === 'tie') pts = [[end[0], end[1] + (via[1] > end[1] ? 0.2 : -0.2)], via];
    for (let i = 0; i < pts.length - 1; i++) {
      out.push(`  (segment locked (start ${f(pts[i][0])} ${f(pts[i][1])}) (end ${f(pts[i + 1][0])} ${f(pts[i + 1][1])}) (width ${t.width}) (layer "${t.layer}.Cu") (net ${NETS.indexOf(t.net)}))`);
    }
  }
  for (const v of macro.vias) out.push(`  (via locked (at ${f(v.x)} ${f(v.y)}) (size ${v.d}) (drill ${v.drill}) (layers "F.Cu" "B.Cu") (net ${NETS.indexOf(v.net)}))`);

  board.drills.forEach((d, i) => {
    const size = f(d.d + 2 * d.ring);
    out.push(`  (footprint "CoilCard:Hole" (layer "F.Cu")`, `    (at ${f(d.x)} ${f(d.y)})`, '    (attr exclude_from_pos_files exclude_from_bom)',
      text('reference', `H${i + 1}`), text('value', 'hole'),
      d.plated
        ? `    (pad "" thru_hole circle (at 0 0) (size ${size} ${size}) (drill ${d.d}) (layers "*.Cu" "*.Mask"))`
        : `    (pad "" np_thru_hole circle (at 0 0) (size ${d.d} ${d.d}) (drill ${d.d}) (layers "*.Cu" "*.Mask"))`,
      '  )');
  });

  const poly = (pts, layer) => `  (gr_poly (pts ${pts.map(([x, y]) => `(xy ${f(x)} ${f(y)})`).join(' ')}) (stroke (width 0) (type solid)) (fill solid) (layer "${layer}"))`;
  for (const [side, s] of [['F', board.F], ['B', board.B]]) {
    for (const p of s.cu) out.push(poly(p, `${side}.Cu`));
    for (const p of s.mask) out.push(poly(p, `${side}.Mask`));
    for (const p of s.silk) out.push(poly(p, `${side}.SilkS`));
  }
  const o = board.outline;
  o.forEach((a, i) => {
    const b = o[(i + 1) % o.length];
    out.push(`  (gr_line (start ${f(a[0])} ${f(a[1])}) (end ${f(b[0])} ${f(b[1])}) (stroke (width 0.1) (type solid)) (layer "Edge.Cuts"))`);
  });
  out.push(')', '');
  return out.join('\n');
}

export function easyEdaJson(board) {
  const OX = 4000, OY = 3000; // canvas offset, EasyEDA units of 10 mil
  const u = (mm) => +(mm / 0.254).toFixed(4);
  const X = (x) => +(OX + u(x)).toFixed(4), Y = (y) => +(OY + u(y)).toFixed(4);
  let n = 0;
  const id = () => `gge${++n}`;
  const shape = [];
  const pts = (list) => list.map(([x, y]) => `${X(x)} ${Y(y)}`).join(' ');
  const track = (width, layer, netName, list) => shape.push(`TRACK~${u(width)}~${layer}~${netName}~${pts(list)}~${id()}~0`);
  const region = (layer, poly) => shape.push(`SOLIDREGION~${layer}~~M ${poly.map(([x, y]) => `${X(x)} ${Y(y)}`).join(' L ')} Z~solid~${id()}~~~~0`);

  track(0.1, 10, '', [...board.outline, board.outline[0]]);
  for (const t of board.macro.tracks) track(t.width, t.layer === 'F' ? 1 : 2, t.net, t.pts);
  for (const v of board.macro.vias) shape.push(`VIA~${X(v.x)}~${Y(v.y)}~${u(v.d)}~${v.net}~${u(v.drill / 2)}~${id()}~0`);
  for (const p of board.macro.parts) {
    for (const pd of p.pads) {
      const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => [pd.x + (a * pd.w) / 2, pd.y + (b * pd.h) / 2]);
      shape.push(`PAD~RECT~${X(pd.x)}~${Y(pd.y)}~${u(pd.w)}~${u(pd.h)}~2~${pd.net}~${pd.num}~0~${pts(corners)}~0~${id()}~0~~Y~0~0~0.2~${X(pd.x)},${Y(pd.y)}`);
    }
  }
  for (const d of board.drills) {
    if (d.plated) shape.push(`PAD~ELLIPSE~${X(d.x)}~${Y(d.y)}~${u(d.d + 2 * d.ring)}~${u(d.d + 2 * d.ring)}~11~~1~${u(d.d / 2)}~~0~${id()}~0~~Y~0~0~0.2~${X(d.x)},${Y(d.y)}`);
    else shape.push(`HOLE~${X(d.x)}~${Y(d.y)}~${u(d.d / 2)}~${id()}~0`);
  }
  for (const p of board.F.cu) region(1, p);
  for (const p of board.B.cu) region(2, p);
  for (const p of board.F.silk) region(3, p);
  for (const p of board.B.silk) region(4, p);
  for (const p of board.F.mask) region(7, p);
  for (const p of board.B.mask) region(8, p);

  const layers = [
    '1~TopLayer~#FF0000~true~true~true~', '2~BottomLayer~#0000FF~true~false~true~', '3~TopSilkLayer~#FFCC00~true~false~true~',
    '4~BottomSilkLayer~#66CC33~true~false~true~', '5~TopPasteMaskLayer~#808080~true~false~true~', '6~BottomPasteMaskLayer~#800000~true~false~true~',
    '7~TopSolderMaskLayer~#800080~true~false~true~0.3', '8~BottomSolderMaskLayer~#AA00FF~true~false~true~0.3',
    '10~BoardOutLine~#FF00FF~true~false~true~', '11~Multi-Layer~#C0C0C0~true~false~true~',
  ];
  return JSON.stringify({
    head: { docType: '3', editorVersion: '6.5.0', newgId: true, c_para: {}, x: String(OX), y: String(OY) },
    canvas: `CA~1000~1000~#000000~yes~#FFFFFF~10~1000~1000~line~1~mm~1~45~visible~0.5~${OX}~${OY}~0~yes`,
    shape, layers,
    BBox: { x: OX, y: OY, width: u(BOARD.w), height: u(BOARD.h) },
  });
}
