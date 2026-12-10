// Turns scene objects into vector polygons (side-view mm).
import { circle, contoursToPolys, flattenBezier, rect, transform, intersectConvex, hexagon, strokePolys, bbox } from './geometry.js';
import { PCB_ICONS } from './icons-pcb.js';

const FONT_FILES = { bold: 'fonts/Inter-Bold.otf', regular: 'fonts/Inter-Regular.otf', mono: 'fonts/DejaVuSansMono.ttf' };
const fonts = {};
const cache = new Map();

export async function loadFonts() {
  if (!window.opentype) throw new Error('opentype.js did not load');
  await Promise.all(Object.entries(FONT_FILES).map(async ([key, url]) => {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Missing font ${url}`);
    fonts[key] = window.opentype.parse(await res.arrayBuffer());
  }));
  cache.clear();
}

// ---- SVG path parsing -------------------------------------------------------
function arcToPoints(p0, rx, ry, rot, large, sweep, p1, tol, out) {
  if (!rx || !ry) { out.push(p1); return; }
  const phi = (rot * Math.PI) / 180, c = Math.cos(phi), s = Math.sin(phi);
  const dx = (p0[0] - p1[0]) / 2, dy = (p0[1] - p1[1]) / 2;
  const x = c * dx + s * dy, y = -s * dx + c * dy;
  rx = Math.abs(rx); ry = Math.abs(ry);
  const l = (x * x) / (rx * rx) + (y * y) / (ry * ry);
  if (l > 1) { rx *= Math.sqrt(l); ry *= Math.sqrt(l); }
  const n = Math.max(0, rx * rx * ry * ry - rx * rx * y * y - ry * ry * x * x);
  const k = (large === sweep ? -1 : 1) * Math.sqrt(n / (rx * rx * y * y + ry * ry * x * x || 1));
  const cx1 = (k * rx * y) / ry, cy1 = (-k * ry * x) / rx;
  const cx = c * cx1 - s * cy1 + (p0[0] + p1[0]) / 2, cy = s * cx1 + c * cy1 + (p0[1] + p1[1]) / 2;
  const a0 = Math.atan2((y - cy1) / ry, (x - cx1) / rx);
  let da = Math.atan2((-y - cy1) / ry, (-x - cx1) / rx) - a0;
  if (sweep && da < 0) da += 2 * Math.PI;
  if (!sweep && da > 0) da -= 2 * Math.PI;
  const r = Math.max(rx, ry);
  const steps = Math.max(4, Math.ceil(Math.abs(da) / (2 * Math.acos(Math.max(0, 1 - tol / r)) || 0.1)));
  for (let i = 1; i <= steps; i++) {
    const a = a0 + (da * i) / steps, ex = rx * Math.cos(a), ey = ry * Math.sin(a);
    out.push([cx + c * ex - s * ey, cy + s * ex + c * ey]);
  }
}

export function pathToContours(d, tol) {
  const tok = d.match(/[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g) || [];
  const out = [];
  let i = 0, cmd = '', cur = [0, 0], start = [0, 0], ctrl = null, path = null;
  const num = () => parseFloat(tok[i++]);
  const flag = () => {
    // Arc flags may be written without separators, e.g. "0 011 1".
    const t = tok[i];
    if (t.length > 1 && /^[01]/.test(t)) { tok[i] = t.slice(1); return +t[0]; }
    i++; return +t;
  };
  const pt = (rel) => { const x = num(), y = num(); return rel ? [cur[0] + x, cur[1] + y] : [x, y]; };
  const open = () => { if (!path) { path = { pts: [cur], closed: false }; out.push(path); } };
  while (i < tok.length) {
    if (/[a-zA-Z]/.test(tok[i])) cmd = tok[i++];
    const C = cmd.toUpperCase(), rel = cmd !== C;
    if (C === 'Z') { if (path) path.closed = true; path = null; cur = start; ctrl = null; cmd = ''; continue; }
    if (C === 'M') { cur = start = pt(rel); path = null; open(); cmd = rel ? 'l' : 'L'; ctrl = null; continue; }
    if (!'LHVCSQTA'.includes(C) || !C) { i++; continue; }
    open();
    let next, newCtrl = null;
    if (C === 'L') { next = pt(rel); path.pts.push(next); }
    else if (C === 'H') { const x = num(); next = [rel ? cur[0] + x : x, cur[1]]; path.pts.push(next); }
    else if (C === 'V') { const y = num(); next = [cur[0], rel ? cur[1] + y : y]; path.pts.push(next); }
    else if (C === 'C' || C === 'S') {
      const c1 = C === 'C' ? pt(rel) : ctrl?.type === 'C' ? [2 * cur[0] - ctrl.p[0], 2 * cur[1] - ctrl.p[1]] : cur;
      const c2 = pt(rel); next = pt(rel);
      flattenBezier(cur, c1, c2, next, tol, path.pts);
      newCtrl = { type: 'C', p: c2 };
    } else if (C === 'Q' || C === 'T') {
      const q = C === 'Q' ? pt(rel) : ctrl?.type === 'Q' ? [2 * cur[0] - ctrl.p[0], 2 * cur[1] - ctrl.p[1]] : cur;
      next = pt(rel);
      const mix = (a) => [a[0] + (2 / 3) * (q[0] - a[0]), a[1] + (2 / 3) * (q[1] - a[1])];
      flattenBezier(cur, mix(cur), mix(next), next, tol, path.pts);
      newCtrl = { type: 'Q', p: q };
    } else {
      const rx = num(), ry = num(), rot = num(), large = flag(), sweep = flag();
      next = pt(rel);
      arcToPoints(cur, rx, ry, rot, large, sweep, next, tol, path.pts);
    }
    if (!next.every(Number.isFinite)) break;
    cur = next; ctrl = newCtrl;
  }
  return out;
}

// ---- uploaded SVG -----------------------------------------------------------
function parseSvg(text) {
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
  const svg = doc.documentElement;
  if (svg.nodeName !== 'svg') throw new Error('Not an SVG file');
  const mul = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
  const matrix = (str) => {
    let m = [1, 0, 0, 1, 0, 0];
    for (const [, fn, args] of (str || '').matchAll(/(\w+)\s*\(([^)]*)\)/g)) {
      const a = args.trim().split(/[\s,]+/).map(Number), r = ((a[0] || 0) * Math.PI) / 180;
      let n = [1, 0, 0, 1, 0, 0];
      if (fn === 'matrix') n = a;
      else if (fn === 'translate') n = [1, 0, 0, 1, a[0], a[1] || 0];
      else if (fn === 'scale') n = [a[0], 0, 0, a[1] ?? a[0], 0, 0];
      else if (fn === 'rotate') {
        const [x = 0, y = 0] = a.slice(1);
        n = mul(mul([1, 0, 0, 1, x, y], [Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0]), [1, 0, 0, 1, -x, -y]);
      } else if (fn === 'skewX') n = [1, 0, Math.tan(r), 1, 0, 0];
      else if (fn === 'skewY') n = [1, Math.tan(r), 0, 1, 0, 0];
      m = mul(m, n);
    }
    return m;
  };
  const f = (el, a) => parseFloat(el.getAttribute(a)) || 0;
  const style = (el, key) => el.style?.getPropertyValue(key) || el.getAttribute(key);
  const parts = [];
  const walk = (el, m, inherited) => {
    const tag = el.localName;
    if (['defs', 'clipPath', 'mask', 'symbol', 'style', 'title', 'metadata', 'pattern', 'marker'].includes(tag)) return;
    if (style(el, 'display') === 'none') return;
    m = mul(m, matrix(el.getAttribute('transform')));
    const s = { fill: style(el, 'fill') ?? inherited.fill, stroke: style(el, 'stroke') ?? inherited.stroke,
      sw: parseFloat(style(el, 'stroke-width') ?? inherited.sw) };
    let d = '';
    if (tag === 'path') d = el.getAttribute('d') || '';
    else if (tag === 'rect') d = `M${f(el, 'x')} ${f(el, 'y')}h${f(el, 'width')}v${f(el, 'height')}h${-f(el, 'width')}Z`;
    else if (tag === 'circle' || tag === 'ellipse') {
      const rx = tag === 'circle' ? f(el, 'r') : f(el, 'rx'), ry = tag === 'circle' ? rx : f(el, 'ry');
      if (rx && ry) d = `M${f(el, 'cx') - rx} ${f(el, 'cy')}a${rx} ${ry} 0 1 0 ${2 * rx} 0a${rx} ${ry} 0 1 0 ${-2 * rx} 0Z`;
    } else if (tag === 'polygon' || tag === 'polyline') {
      d = `M${(el.getAttribute('points') || '').trim()}${tag === 'polygon' ? 'Z' : ''}`;
    } else if (tag === 'line') d = `M${f(el, 'x1')} ${f(el, 'y1')}L${f(el, 'x2')} ${f(el, 'y2')}`;
    if (d) {
      const apply = ([x, y]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
      if (s.fill !== 'none' && tag !== 'line') parts.push({ d, apply });
      if (s.stroke && s.stroke !== 'none') parts.push({ d, apply, stroke: (s.sw || 1) * Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) });
    }
    for (const child of el.children) walk(child, m, s);
  };
  walk(svg, [1, 0, 0, 1, 0, 0], { fill: null, stroke: null, sw: 1 });
  if (!parts.length) throw new Error('No drawable shapes in SVG (convert text to paths first)');
  return parts;
}
export const validateSvg = (text) => { parseSvg(text); };

function artPolys(parts, w, h) {
  const identity = (p) => p;
  const probe = parts.flatMap((p) => pathToContours(p.d, 0.2).map((c) => c.pts.map(p.apply || identity)));
  const b = bbox(probe);
  if (!(b.w > 0 || b.h > 0)) return [];
  const pad = Math.max(0, ...parts.map((p) => (p.stroke || 0) / 2));
  const sx = w / (b.w + 2 * pad), sy = h / (b.h + 2 * pad);
  const map = ([x, y]) => [(x - b.x0 - b.w / 2) * sx, (y - b.y0 - b.h / 2) * sy];
  const out = [];
  for (const part of parts) {
    const contours = pathToContours(part.d, 0.05 / Math.max(sx, sy))
      .map((c) => ({ ...c, pts: c.pts.map((p) => map((part.apply || identity)(p))) }));
    if (part.stroke) {
      const width = Math.max(0.15, part.stroke * Math.min(sx, sy));
      for (const c of contours) out.push(...strokePolys(c.closed ? [...c.pts, c.pts[0]] : c.pts, width));
    } else out.push(...contoursToPolys(contours.map((c) => c.pts)));
  }
  return out;
}

// ---- text -------------------------------------------------------------------
function glyphContours(text, fontKey) {
  const font = fonts[fontKey] || fonts.bold;
  return text.split('\n').flatMap((line, row) => font.getPath(line, 0, row * 12.5, 10).commands.map((c) => c));
}
function commandsToContours(cmds, tol) {
  const out = [];
  let cur = [0, 0], pts = null;
  for (const c of cmds) {
    const end = [c.x, c.y];
    if (c.type === 'M') { pts = [end]; out.push(pts); }
    else if (c.type === 'L') pts.push(end);
    else if (c.type === 'Q') {
      const q = [c.x1, c.y1];
      const mix = (a) => [a[0] + (2 / 3) * (q[0] - a[0]), a[1] + (2 / 3) * (q[1] - a[1])];
      flattenBezier(cur, mix(cur), mix(end), end, tol, pts);
    } else if (c.type === 'C') flattenBezier(cur, [c.x1, c.y1], [c.x2, c.y2], end, tol, pts);
    if (c.type !== 'Z') cur = end;
  }
  return out;
}
function textBounds(text, fontKey) {
  const cmds = glyphContours(text, fontKey);
  return { cmds, b: bbox(commandsToContours(cmds, 0.1)) };
}
export function textAspect(text, fontKey) {
  const { b } = textBounds(text, fontKey);
  return b.h > 0 ? b.w / b.h : 1;
}
function textPolys(o) {
  if (!o.payload.trim() || !fonts.bold) return [];
  const { cmds, b } = textBounds(o.payload, o.options.font);
  if (!(b.w > 0 && b.h > 0)) return [];
  const sx = o.width / b.w, sy = o.height / b.h;
  return contoursToPolys(commandsToContours(cmds, 0.05 / Math.max(sx, sy))
    .map((c) => c.map(([x, y]) => [(x - b.x0 - b.w / 2) * sx, (y - b.y0 - b.h / 2) * sy])));
}

// ---- QR ---------------------------------------------------------------------
export function qrInfo(text) {
  const make = window.qrcode;
  if (!make) return null;
  try {
    make.stringToBytes = (s) => Array.from(new TextEncoder().encode(s));
    const qr = make(0, 'M');
    qr.addData(text || ' ', 'Byte');
    qr.make();
    return qr;
  } catch { return null; }
}
export const QR_QUIET = 3;
// standard = scanners see dark modules on a light field; the light field is what gets printed.
function qrPolys(o, mask) {
  const qr = qrInfo(o.payload);
  if (!qr) return [];
  const standard = o.options.standard ?? mask !== 'white';
  const n = qr.getModuleCount(), q = standard ? QR_QUIET : 0, total = n + 2 * q;
  const mx = o.width / total, my = o.height / total, e = 0.003, out = [];
  for (let r = 0; r < total; r++) {
    let from = -1;
    for (let c = 0; c <= total; c++) {
      const inside = r >= q && r < q + n && c >= q && c < q + n;
      const dark = c < total && inside && qr.isDark(r - q, c - q);
      const draw = c < total && (standard ? !dark : dark);
      if (draw && from < 0) from = c;
      if (!draw && from >= 0) {
        const x0 = from * mx - o.width / 2, x1 = c * mx - o.width / 2, y0 = r * my - o.height / 2;
        out.push([[x0, y0 - e], [x1, y0 - e], [x1, y0 + my + e], [x0, y0 + my + e]]);
        from = -1;
      }
    }
  }
  return out;
}

// ---- patterns & drills ------------------------------------------------------
function patternPolys(o) {
  const { style = 'honeycomb' } = o.options;
  const cell = Math.max(1, +o.options.cell || 2.6), gap = Math.min(cell - 0.3, Math.max(0.2, +o.options.gap || 0.45));
  const w = o.width, h = o.height, frame = rect(0, 0, w, h), out = [];
  const add = (p) => out.push(...intersectConvex(p, frame));
  if (style === 'solid') return [frame];
  if (style === 'lines') {
    const L = Math.hypot(w, h);
    for (let x = -L; x <= L; x += cell) add(rect(x * Math.SQRT2 / 2, x * Math.SQRT2 / 2, cell - gap, 2 * L, -45));
    return out;
  }
  const dy = style === 'dots' ? cell : cell, dx = style === 'dots' ? cell : (cell * Math.sqrt(3)) / 2;
  for (let c = -Math.ceil(w / 2 / dx) - 1; c <= Math.ceil(w / 2 / dx) + 1; c++) {
    for (let r = -Math.ceil(h / 2 / dy) - 1; r <= Math.ceil(h / 2 / dy) + 1; r++) {
      const x = c * dx, y = r * dy + (style !== 'dots' && c & 1 ? dy / 2 : 0);
      if (style === 'dots') add(circle(x, y, (cell - gap) / 2));
      else add(hexagon(x, y, cell - gap));
    }
  }
  return out;
}

export function drillPoints(o) {
  const p = o.options, d = Math.min(2.5, Math.max(0.8, +p.diameter || 1.2));
  const rw = p.ring ? Math.min(1, Math.max(0.2, +p.ringWidth || 0.35)) : 0;
  let pts = [[0, 0]];
  if (p.mode === 'grid') {
    const cols = Math.min(20, Math.max(1, +p.cols || 3)), rows = Math.min(20, Math.max(1, +p.rows || 3)), s = Math.max(1.2, +p.pitch || 2.5);
    pts = [];
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) pts.push([(c - (cols - 1) / 2) * s, (r - (rows - 1) / 2) * s]);
  } else if (p.mode === 'circle') {
    const n = Math.min(60, Math.max(2, +p.count || 6)), R = Math.max(1, +p.radius || 4);
    pts = Array.from({ length: n }, (_, i) => {
      const a = (i / n) * 2 * Math.PI - Math.PI / 2;
      return [R * Math.cos(a), R * Math.sin(a)];
    });
  }
  return transform(pts, o.x, o.y, o.rotation).map(([x, y]) => ({ x, y, d, ring: rw }));
}

// Selection box of an object in side-view coordinates.
export function objectBox(o) {
  if (o.type === 'drill') {
    const pts = drillPoints({ ...o, x: 0, y: 0, rotation: 0 });
    const r = pts[0].d / 2 + pts[0].ring;
    const b = bbox([pts.map((p) => [p.x, p.y])]);
    return rect(o.x, o.y, b.w + 2 * r, b.h + 2 * r, o.rotation);
  }
  return rect(o.x, o.y, o.width, o.height, o.rotation);
}

export function objectPolys(o, state) {
  if (o.type === 'drill') return [];
  const mask = state.spec.mask;
  const key = JSON.stringify([o.type, o.width, o.height, o.payload, o.options, mask]);
  let local = cache.get(key);
  if (!local) {
    try {
      if (o.type === 'text') local = textPolys(o);
      else if (o.type === 'qr') local = qrPolys(o, mask);
      else if (o.type === 'pattern') local = patternPolys(o);
      else if (o.options.asset) local = state.assets[o.options.asset] ? artPolys(parseSvg(state.assets[o.options.asset]), o.width, o.height) : [];
      else local = artPolys((PCB_ICONS[o.options.icon] || PCB_ICONS.chip).parts, o.width, o.height);
    } catch (err) { console.warn(err); local = []; }
    if (local.length) { cache.set(key, local); if (cache.size > 300) cache.delete(cache.keys().next().value); }
  }
  return local.map((p) => transform(p, o.x, o.y, o.rotation));
}
