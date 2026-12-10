// Polygon helpers. A point is [x, y] in mm, y pointing DOWN.
export const BOARD = { w: 85.6, h: 54.0, r: 3.18 };

export function area(p) {
  let a = 0;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) a += p[j][0] * p[i][1] - p[i][0] * p[j][1];
  return a / 2;
}
export const ccw = (p) => (area(p) < 0 ? p.slice().reverse() : p);

export function rect(cx, cy, w, h, rot = 0) {
  return transform([[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]], cx, cy, rot);
}
export function transform(pts, cx, cy, rot = 0) {
  const a = (rot * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  return pts.map(([x, y]) => [cx + x * c - y * s, cy + x * s + y * c]);
}
export const mirrorX = (pts) => pts.map(([x, y]) => [BOARD.w - x, y]);

export function arcSegments(r, sweep = Math.PI * 2, tol = 0.05) {
  const step = 2 * Math.acos(Math.max(0, 1 - tol / Math.max(r, tol)));
  return Math.max(3, Math.ceil(sweep / step));
}
export function circle(cx, cy, r, tol = 0.05) {
  const n = Math.max(12, arcSegments(r, Math.PI * 2, tol));
  return Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2;
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  });
}
// flat = flat-to-flat distance, flats at top and bottom
export function hexagon(cx, cy, flat) {
  const R = flat / Math.sqrt(3);
  return Array.from({ length: 6 }, (_, i) => [cx + R * Math.cos((i * Math.PI) / 3), cy + R * Math.sin((i * Math.PI) / 3)]);
}
export function roundedRect(x, y, w, h, r, tol = 0.05) {
  const out = [];
  const corners = [[x + w - r, y + r, -90], [x + w - r, y + h - r, 0], [x + r, y + h - r, 90], [x + r, y + r, 180]];
  const n = arcSegments(r, Math.PI / 2, tol / 2);
  for (const [cx, cy, start] of corners) {
    for (let i = 0; i <= n; i++) {
      const a = ((start + (90 * i) / n) * Math.PI) / 180;
      out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
    }
  }
  return out;
}

export function bbox(polys) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of polys) for (const [x, y] of p) {
    x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
  }
  return { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0 };
}

export function pointInPoly([x, y], p) {
  let inside = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const [xi, yi] = p[i], [xj, yj] = p[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function segDist(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy;
  const t = l ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l)) : 0;
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}

// Separating-axis test for two convex polygons.
export function convexOverlap(a, b) {
  for (const p of [a, b]) {
    for (let i = 0; i < p.length; i++) {
      const [x1, y1] = p[i], [x2, y2] = p[(i + 1) % p.length];
      const nx = y1 - y2, ny = x2 - x1;
      let amin = Infinity, amax = -Infinity, bmin = Infinity, bmax = -Infinity;
      for (const [x, y] of a) { const d = x * nx + y * ny; amin = Math.min(amin, d); amax = Math.max(amax, d); }
      for (const [x, y] of b) { const d = x * nx + y * ny; bmin = Math.min(bmin, d); bmax = Math.max(bmax, d); }
      if (amax <= bmin || bmax <= amin) return false;
    }
  }
  return true;
}

// Sutherland-Hodgman against one half plane; keep points where side*cross >= 0.
function clipHalf(poly, a, b, side) {
  const f = (p) => side * ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]));
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length], fp = f(p), fq = f(q);
    if (fp >= 0) out.push(p);
    if (fp * fq < 0) {
      const t = fp / (fp - fq);
      out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
    }
  }
  return out;
}
const usable = (p) => p.length >= 3 && Math.abs(area(p)) > 0.01;

export function intersectConvex(poly, win) {
  const w = ccw(win);
  let p = poly;
  for (let i = 0; i < w.length && p.length; i++) p = clipHalf(p, w[i], w[(i + 1) % w.length], 1);
  return usable(p) ? [p] : [];
}

// poly minus a convex window, returned as a list of pieces.
export function subtractConvex(poly, win) {
  const w = ccw(win), a = bbox([poly]), b = bbox([w]);
  if (a.x1 <= b.x0 || b.x1 <= a.x0 || a.y1 <= b.y0 || b.y1 <= a.y0) return [poly];
  if (!usable(intersectConvex(poly, w)[0] || [])) return [poly];
  const pieces = [];
  let rest = poly;
  for (let i = 0; i < w.length && rest.length; i++) {
    const p0 = w[i], p1 = w[(i + 1) % w.length];
    const outside = clipHalf(rest, p0, p1, -1);
    if (usable(outside)) pieces.push(outside);
    rest = clipHalf(rest, p0, p1, 1);
  }
  return pieces;
}

// Merge holes into their outer ring with zero-width cut-ins (legal in RS-274X regions).
function bridge(outer, holes) {
  let ring = ccw(outer).slice();
  const hs = holes.map((h) => ccw(h).slice().reverse())
    .map((h) => {
      let m = 0;
      for (let i = 1; i < h.length; i++) if (h[i][0] > h[m][0]) m = i;
      return { h, m };
    })
    .sort((a, b) => b.h[b.m][0] - a.h[a.m][0]);
  for (const { h, m } of hs) {
    const M = h[m];
    let best = Infinity, idx = -1, hit = null;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b = ring[(i + 1) % ring.length];
      if (a[1] > M[1] === b[1] > M[1]) continue;
      const x = a[0] + ((M[1] - a[1]) / (b[1] - a[1])) * (b[0] - a[0]);
      if (x >= M[0] - 1e-9 && x < best) { best = x; idx = a[0] > b[0] ? i : (i + 1) % ring.length; hit = [x, M[1]]; }
    }
    if (idx < 0) continue;
    // A reflex vertex inside the triangle (M, hit, P) would block the view of P.
    const tri = [M, hit, ring[idx]];
    let tan = Infinity, pick = idx;
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i];
      if (p[0] < M[0] || !pointInPoly(p, tri)) continue;
      const t = Math.abs(p[1] - M[1]) / (p[0] - M[0] || 1e-9);
      if (t < tan) { tan = t; pick = i; }
    }
    const loop = h.slice(m).concat(h.slice(0, m));
    ring = ring.slice(0, pick + 1).concat(loop, [M, ring[pick]], ring.slice(pick + 1));
  }
  return ring;
}

// Turn a set of closed contours (even-odd fill) into simple polygons.
export function contoursToPolys(contours) {
  const cs = contours.filter((c) => c.length >= 3 && Math.abs(area(c)) > 1e-4)
    .map((c) => ({ c, a: Math.abs(area(c)), parent: null, depth: 0 }))
    .sort((x, y) => y.a - x.a);
  for (let i = 0; i < cs.length; i++) {
    for (let j = i - 1; j >= 0; j--) {
      if (pointInPoly(cs[i].c[0], cs[j].c)) { cs[i].parent = cs[j]; cs[i].depth = cs[j].depth + 1; break; }
    }
  }
  return cs.filter((o) => o.depth % 2 === 0)
    .map((o) => bridge(o.c, cs.filter((h) => h.parent === o && h.depth % 2 === 1).map((h) => h.c)));
}

// Thick polyline as polygons (used for stroked SVG art).
export function strokePolys(pts, width) {
  const out = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const [x1, y1] = pts[i], [x2, y2] = pts[i + 1], len = Math.hypot(x2 - x1, y2 - y1);
    if (len < 1e-6) continue;
    out.push(rect((x1 + x2) / 2, (y1 + y2) / 2, len, width, (Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI));
  }
  for (const [x, y] of pts) out.push(circle(x, y, width / 2));
  return out;
}

export function flattenBezier(p0, p1, p2, p3, tol, out) {
  const d = (p) => segDist(p, p0, p3);
  const rec = (a, b, c, e, depth) => {
    if (depth > 12 || Math.max(segDist(b, a, e), segDist(c, a, e)) <= tol) { out.push(e); return; }
    const m = (u, v) => [(u[0] + v[0]) / 2, (u[1] + v[1]) / 2];
    const ab = m(a, b), bc = m(b, c), cd = m(c, e), abc = m(ab, bc), bcd = m(bc, cd), mid = m(abc, bcd);
    rec(a, ab, abc, mid, depth + 1);
    rec(mid, bcd, cd, e, depth + 1);
  };
  if (d(p1) || d(p2) || p0 !== p3) rec(p0, p1, p2, p3, 0);
}
