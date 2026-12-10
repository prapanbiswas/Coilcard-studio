// RS-274X Gerbers and Excellon drills. Input: buildBoard() output (y down); Gerber is y up.
import { BOARD } from '../geometry.js';

const fmt = (v) => String(Math.round(v * 1e6));
const xy = (x, y) => `X${fmt(x)}Y${fmt(BOARD.h - y)}`;

function writer(fileFunction) {
  const apertures = new Map(), body = [];
  let current = null;
  const aperture = (def) => {
    if (!apertures.has(def)) apertures.set(def, 10 + apertures.size);
    const d = apertures.get(def);
    if (d !== current) { body.push(`D${d}*`); current = d; }
  };
  return {
    region(poly) {
      body.push('G36*', `${xy(...poly[0])}D02*`, 'G01*');
      for (let i = 1; i < poly.length; i++) body.push(`${xy(...poly[i])}D01*`);
      body.push(`${xy(...poly[0])}D01*`, 'G37*');
    },
    line(pts, width) {
      aperture(`C,${width.toFixed(4)}`);
      body.push(`${xy(...pts[0])}D02*`, 'G01*');
      for (let i = 1; i < pts.length; i++) body.push(`${xy(...pts[i])}D01*`);
    },
    rect(x, y, w, h) { aperture(`R,${w.toFixed(4)}X${h.toFixed(4)}`); body.push(`${xy(x, y)}D03*`); },
    dot(x, y, d) { aperture(`C,${d.toFixed(4)}`); body.push(`${xy(x, y)}D03*`); },
    toString() {
      return [
        'G04 CoilCard Studio*', `%TF.FileFunction,${fileFunction}*%`, '%FSLAX46Y46*%', '%MOMM*%', '%LPD*%',
        ...[...apertures].map(([def, d]) => `%ADD${d}${def}*%`), ...body, 'M02*', '',
      ].join('\n');
    },
  };
}

function layer(board, side, kind) {
  const names = {
    cu: `Copper,${side === 'F' ? 'L1,Top' : 'L2,Bot'}`, mask: `Soldermask,${side === 'F' ? 'Top' : 'Bot'}`,
    silk: `Legend,${side === 'F' ? 'Top' : 'Bot'}`, paste: `Paste,${side === 'F' ? 'Top' : 'Bot'}`,
  };
  const g = writer(names[kind]);
  const { macro } = board;
  if (kind !== 'paste') for (const p of board[side][kind]) g.region(p);
  if (kind === 'cu') {
    for (const t of macro.tracks) if (t.layer === side) g.line(t.pts, t.width);
    for (const v of macro.vias) g.dot(v.x, v.y, v.d);
  }
  if (side === 'B' && kind !== 'silk') {
    for (const part of macro.parts) {
      if (kind === 'paste' && part.dnp) continue;
      for (const q of part.pads) {
        const grow = kind === 'mask' ? 0.1 : 0;
        g.rect(q.x, q.y, q.w + grow, q.h + grow);
      }
    }
  }
  return g.toString();
}

function edgeCuts(board) {
  const g = writer('Profile,NP');
  g.line([...board.outline, board.outline[0]], 0.1);
  return g.toString();
}

function excellon(holes, plated) {
  const sizes = [...new Set(holes.map((h) => h.d.toFixed(3)))].sort();
  const out = ['M48', `;TYPE=${plated ? 'PLATED' : 'NON_PLATED'}`, 'FMAT,2', 'METRIC'];
  sizes.forEach((s, i) => out.push(`T${i + 1}C${s}`));
  out.push('%', 'G90', 'G05');
  sizes.forEach((s, i) => {
    out.push(`T${i + 1}`);
    for (const h of holes) if (h.d.toFixed(3) === s) out.push(`X${h.x.toFixed(3)}Y${(BOARD.h - h.y).toFixed(3)}`);
  });
  out.push('M30', '');
  return out.join('\n');
}

export function gerberFiles(board) {
  const files = {
    'CoilCard-F_Cu.gtl': layer(board, 'F', 'cu'),
    'CoilCard-F_Mask.gts': layer(board, 'F', 'mask'),
    'CoilCard-F_SilkS.gto': layer(board, 'F', 'silk'),
    'CoilCard-B_Cu.gbl': layer(board, 'B', 'cu'),
    'CoilCard-B_Mask.gbs': layer(board, 'B', 'mask'),
    'CoilCard-B_SilkS.gbo': layer(board, 'B', 'silk'),
    'CoilCard-B_Paste.gbp': layer(board, 'B', 'paste'),
    'CoilCard-Edge_Cuts.gm1': edgeCuts(board),
  };
  const plated = [...board.macro.vias.map((v) => ({ x: v.x, y: v.y, d: v.drill })), ...board.drills.filter((d) => d.plated)];
  const open = board.drills.filter((d) => !d.plated);
  files['CoilCard-Drills.drl'] = excellon(plated, true);
  if (open.length) files['CoilCard-Drills-NPTH.drl'] = excellon(open, false);
  return files;
}
