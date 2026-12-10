// Face painter (shared with the 3D textures) and the interactive 2D CAD editor.
import { BOARD, ccw, circle, pointInPoly, transform, mirrorX } from './geometry.js';
import { coilZones, circuitZone, COIL } from './rf-macro.js';
import { MASKS, METALS } from './state.js';

const path = (polys) => {
  const p = new Path2D();
  for (const raw of polys) {
    const poly = ccw(raw);
    poly.forEach(([x, y], i) => (i ? p.lineTo(x, y) : p.moveTo(x, y)));
    p.closePath();
  }
  return p;
};
const padPolys = (board) => board.macro.parts.flatMap((part) => part.pads.map((q) =>
  [[q.x - q.w / 2, q.y - q.h / 2], [q.x + q.w / 2, q.y - q.h / 2], [q.x + q.w / 2, q.y + q.h / 2], [q.x - q.w / 2, q.y + q.h / 2]]));

function copper(ctx, board, side, color) {
  ctx.fillStyle = ctx.strokeStyle = color;
  const polys = [...board[side].cu, ...(side === 'B' ? padPolys(board) : []), ...board.macro.vias.map((v) => circle(v.x, v.y, v.d / 2, 0.01))];
  ctx.fill(path(polys));
  ctx.lineCap = ctx.lineJoin = 'round';
  for (const t of board.macro.tracks) {
    if (t.layer !== side) continue;
    ctx.lineWidth = t.width;
    ctx.beginPath();
    t.pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.stroke();
  }
}

// Draws one face as seen from that side. ctx units on entry: mm of that side view.
export function paintFace(ctx, board, side, pal, show) {
  ctx.save();
  if (side === 'B') ctx.transform(-1, 0, 0, 1, BOARD.w, 0);
  const outline = path([board.outline]);
  ctx.clip(outline);
  const showCu = show[`${side}_Cu`], showMask = show[`${side}_Mask`], showSilk = show[`${side}_SilkS`];
  ctx.fillStyle = showMask ? pal.mask : pal.fr4;
  ctx.fill(outline);
  if (showCu) copper(ctx, board, side, showMask ? pal.maskCopper : pal.metal);
  if (showMask) {
    const openings = path([...board[side].mask, ...(side === 'B' ? padPolys(board) : [])]);
    ctx.fillStyle = pal.fr4;
    ctx.fill(openings);
    if (showCu) {
      ctx.save();
      ctx.clip(openings);
      copper(ctx, board, side, pal.metal);
      ctx.restore();
    }
  }
  if (showSilk) { ctx.fillStyle = pal.silk; ctx.fill(path(board[side].silk)); }
  if (show.Drills) {
    ctx.fillStyle = pal.hole;
    ctx.fill(path([...board.drills.map((d) => circle(d.x, d.y, d.d / 2, 0.01))]));
  }
  ctx.restore();
}

export const palette = (spec) => ({
  fr4: '#a8914f', mask: MASKS[spec.mask].hex, maskCopper: MASKS[spec.mask].copper,
  metal: METALS[spec.finish].hex, silk: MASKS[spec.mask].silk, hole: '#05070b',
});

const rad = Math.PI / 180;

export class Editor {
  constructor(canvas, store, api) {
    Object.assign(this, { canvas, store, api, zoom: 7, pan: [60, 60], drag: null, guides: [], placing: false, pointers: new Map(), tap: 0 });
    this.ctx = canvas.getContext('2d');
    this.fitted = false;
    new ResizeObserver(() => this.resize()).observe(canvas.parentElement);
    canvas.addEventListener('pointerdown', (e) => this.down(e));
    canvas.addEventListener('pointermove', (e) => this.move(e));
    canvas.addEventListener('pointerup', (e) => this.up(e));
    canvas.addEventListener('pointercancel', (e) => this.up(e));
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.zoomAt(this.local(e), Math.exp(-e.deltaY * 0.0015));
    }, { passive: false });
  }

  get side() { return this.store.state.ui.side; }
  local(e) { const r = this.canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }
  toMm([px, py]) { return [(px - this.pan[0]) / this.zoom, (py - this.pan[1]) / this.zoom]; }
  toPx([x, y]) { return [x * this.zoom + this.pan[0], y * this.zoom + this.pan[1]]; }

  resize() {
    const { clientWidth: w, clientHeight: h } = this.canvas.parentElement;
    if (!w || !h) return;
    const dpr = devicePixelRatio || 1;
    this.canvas.width = Math.round(w * dpr); this.canvas.height = Math.round(h * dpr);
    this.canvas.style.width = `${w}px`; this.canvas.style.height = `${h}px`;
    this.size = [w, h];
    this.fit();
  }
  fit() {
    const [w, h] = this.size || [800, 600];
    this.zoom = Math.max(1, Math.min((w - 70) / BOARD.w, (h - 90) / BOARD.h));
    this.pan = [(w - BOARD.w * this.zoom) / 2 + 8, (h - BOARD.h * this.zoom) / 2 + 8];
    this.draw();
  }
  zoomAt(p, factor) {
    const z = Math.min(80, Math.max(2, this.zoom * factor)), k = z / this.zoom;
    this.pan = [p[0] - (p[0] - this.pan[0]) * k, p[1] - (p[1] - this.pan[1]) * k];
    this.zoom = z;
    this.draw();
  }

  selected() { return this.store.state.objects.find((o) => o.id === this.api.selection && o.side === this.side); }
  boxOf(o) {
    const item = this.api.board.items.find((i) => i.obj.id === o.id);
    return o.side === 'back' ? mirrorX(item.box) : item.box;
  }
  handles(o) {
    const box = this.boxOf(o).map((p) => this.toPx(p));
    const top = [(box[0][0] + box[1][0]) / 2, (box[0][1] + box[1][1]) / 2];
    const rot = [top[0] + 22 * Math.sin(o.rotation * rad), top[1] - 22 * Math.cos(o.rotation * rad)];
    return { box, top, rot };
  }
  hit(mm) {
    const list = this.store.state.objects.filter((o) => o.side === this.side);
    const ordered = [...list.filter((o) => o.type !== 'pattern').reverse(), ...list.filter((o) => o.type === 'pattern').reverse()];
    return ordered.find((o) => pointInPoly(mm, this.boxOf(o)));
  }

  down(e) {
    this.canvas.setPointerCapture(e.pointerId);
    const p = this.local(e), mm = this.toMm(p);
    this.pointers.set(e.pointerId, p);
    if (this.pointers.size === 2) { this.drag = { mode: 'pinch' }; return; }
    if (this.placing && e.button === 0) { this.placing = false; this.api.placeDrill(mm); return; }
    const sel = this.selected();
    if (sel && e.button === 0) {
      const h = this.handles(sel);
      if (Math.hypot(p[0] - h.rot[0], p[1] - h.rot[1]) < 9) { this.drag = { mode: 'rotate', o: sel }; return; }
      if (h.box.some((c) => Math.hypot(p[0] - c[0], p[1] - c[1]) < 9)) {
        this.drag = { mode: 'resize', o: sel, start: structuredClone(sel) };
        return;
      }
    }
    const o = e.button === 0 ? this.hit(mm) : null;
    const background = o && o.type === 'pattern' && o.width > 60 && o.id !== this.api.selection;
    if (o && !background) {
      this.api.select(o.id);
      this.drag = { mode: 'move', o, offset: [o.x - mm[0], o.y - mm[1]], from: p };
    } else this.drag = { mode: 'pan', last: p, from: p, click: o?.id ?? null };
  }

  move(e) {
    const p = this.local(e), mm = this.toMm(p);
    this.api.cursor(mm);
    const prev = this.pointers.get(e.pointerId);
    if (prev) this.pointers.set(e.pointerId, p);
    const d = this.drag;
    if (!d) return;
    if (d.mode === 'pinch' && this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()];
      const other = this.pointers.size && (a === p ? b : a);
      const before = Math.hypot(prev[0] - other[0], prev[1] - other[1]), after = Math.hypot(p[0] - other[0], p[1] - other[1]);
      if (before > 0) this.zoomAt([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], after / before);
      return;
    }
    if (d.mode === 'pan') {
      this.pan = [this.pan[0] + p[0] - d.last[0], this.pan[1] + p[1] - d.last[1]];
      d.last = p;
      this.draw();
      return;
    }
    const live = (fn) => this.store.change((s) => { const o = s.objects.find((x) => x.id === d.o.id); if (o) fn(o); });
    if (d.mode === 'move') {
      if (Math.hypot(p[0] - d.from[0], p[1] - d.from[1]) < 3 && !d.moved) return;
      d.moved = true;
      let x = Math.round((mm[0] + d.offset[0]) * 10) / 10, y = Math.round((mm[1] + d.offset[1]) * 10) / 10;
      this.guides = [];
      if (!e.altKey) {
        const tol = 6 / this.zoom;
        const coilX = this.side === 'back' ? COIL.cx : BOARD.w - COIL.cx;
        for (const gx of [BOARD.w / 2, coilX]) if (Math.abs(x - gx) < tol) { x = gx; this.guides.push(['x', gx]); break; }
        if (Math.abs(y - BOARD.h / 2) < tol) { y = BOARD.h / 2; this.guides.push(['y', y]); }
      }
      live((o) => { o.x = +x.toFixed(2); o.y = +y.toFixed(2); });
    } else if (d.mode === 'rotate') {
      let a = Math.atan2(mm[1] - d.o.y, mm[0] - d.o.x) / rad + 90;
      a = ((a + 540) % 360) - 180;
      const step = e.shiftKey ? 15 : 1;
      live((o) => { o.rotation = Math.round(a / step) * step; });
    } else if (d.mode === 'resize') {
      const s = d.start;
      const [[lx, ly]] = transform([[mm[0] - s.x, mm[1] - s.y]], 0, 0, -s.rotation);
      let w = Math.max(1, Math.abs(lx) * 2), h = Math.max(1, Math.abs(ly) * 2);
      const k = Math.max(w / s.width, h / s.height);
      if (s.type === 'qr' || (!e.shiftKey && s.type !== 'pattern')) { w = s.width * k; h = s.height * k; }
      live((o) => {
        if (o.type === 'drill') {
          const box = this.boxOf(s), dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
          const f = Math.max(0.2, Math.hypot(lx, ly) / (Math.hypot(dist(box[0], box[1]), dist(box[1], box[2])) / 2));
          o.options.pitch = +Math.max(1.2, (s.options.pitch || 2.5) * f).toFixed(2);
          o.options.radius = +Math.max(1, (s.options.radius || 4) * f).toFixed(2);
        } else { o.width = +w.toFixed(2); o.height = +h.toFixed(2); }
      });
    }
  }

  up(e) {
    this.pointers.delete(e.pointerId);
    const d = this.drag;
    this.drag = null;
    this.guides = [];
    if (d?.mode === 'pan') {
      const p = this.local(e);
      if (Math.hypot(p[0] - d.from[0], p[1] - d.from[1]) < 4) this.api.select(d.click);
    }
    this.store.commit();
    this.draw();
  }

  pulse() {
    const start = performance.now();
    const step = (t) => {
      this.tap = Math.max(0, (t - start) / 3500);
      if (this.tap >= 1) this.tap = 0;
      this.draw();
      if (this.tap) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  draw() {
    const { ctx, canvas } = this;
    const state = this.store.state, board = this.api.board;
    if (!board || !this.size) return;
    const dpr = devicePixelRatio || 1, [w, h] = this.size, z = this.zoom;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    // Grid
    const [x0, y0] = this.toMm([0, 0]), [x1, y1] = this.toMm([w, h]);
    ctx.lineWidth = 1;
    for (const [step, color] of [[1, '#121a29'], [5, '#1d293d']]) {
      if (step * z < 4) continue;
      ctx.strokeStyle = color;
      ctx.beginPath();
      for (let x = Math.ceil(x0 / step) * step; x <= x1; x += step) { const px = Math.round(this.toPx([x, 0])[0]) + 0.5; ctx.moveTo(px, 0); ctx.lineTo(px, h); }
      for (let y = Math.ceil(y0 / step) * step; y <= y1; y += step) { const py = Math.round(this.toPx([0, y])[1]) + 0.5; ctx.moveTo(0, py); ctx.lineTo(w, py); }
      ctx.stroke();
    }

    const side = this.side === 'back' ? 'B' : 'F';
    ctx.save();
    ctx.translate(...this.pan);
    ctx.scale(z, z);
    paintFace(ctx, board, side, palette(state.spec), state.layers);
    ctx.strokeStyle = '#475569';
    ctx.lineWidth = 1 / z;
    ctx.stroke(path([board.outline]));

    const view = (poly) => (side === 'B' ? mirrorX(poly) : poly);
    if (state.layers.KeepOut) {
      ctx.setLineDash([4 / z, 3 / z]);
      ctx.strokeStyle = '#38bdf8';
      for (const zone of [...coilZones(), circuitZone()]) ctx.stroke(path([view(zone)]));
      ctx.setLineDash([]);
    }
    if (this.tap) {
      const cx = side === 'B' ? COIL.cx : BOARD.w - COIL.cx;
      for (let i = 0; i < 3; i++) {
        const t = (this.tap * 4 + i / 3) % 1;
        ctx.strokeStyle = `rgba(56,189,248,${(1 - t) * 0.9})`;
        ctx.lineWidth = 0.5;
        ctx.stroke(path([circle(cx, COIL.cy, 4 + t * 24)]));
      }
      if (side === 'B' && Math.floor(this.tap * 28) % 2) {
        const g = ctx.createRadialGradient(9.5, 48.5, 0, 9.5, 48.5, 4);
        g.addColorStop(0, 'rgba(255,90,70,0.95)'); g.addColorStop(1, 'rgba(255,40,30,0)');
        ctx.fillStyle = g;
        ctx.fillRect(5, 44, 9, 9);
      }
    }
    ctx.restore();

    // Labels for locked parts
    if (side === 'B' && z > 5) {
      ctx.font = '10px "JetBrains Mono", monospace';
      ctx.fillStyle = '#38bdf8';
      ctx.textAlign = 'center';
      for (const p of board.macro.parts) ctx.fillText(p.ref, ...this.toPx([p.x, p.y - 1.9]));
      ctx.fillText('LOCKED NFC COIL', ...this.toPx([COIL.cx, COIL.cy]));
    }

    // Selection and DRC outlines
    for (const o of state.objects) {
      if (o.side !== this.side) continue;
      const issue = this.api.drc.find((d) => d.id === o.id && d.level !== 'info');
      const selected = o.id === this.api.selection;
      if (!issue && !selected) continue;
      const hd = this.handles(o);
      ctx.strokeStyle = issue ? '#ef4444' : '#f59e0b';
      ctx.lineWidth = selected ? 1.5 : 1;
      ctx.setLineDash(selected ? [] : [3, 3]);
      ctx.beginPath();
      hd.box.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.closePath();
      ctx.stroke();
      ctx.setLineDash([]);
      if (selected) {
        ctx.beginPath(); ctx.moveTo(...hd.top); ctx.lineTo(...hd.rot); ctx.stroke();
        ctx.fillStyle = '#090d16';
        for (const [x, y] of hd.box) { ctx.fillRect(x - 4, y - 4, 8, 8); ctx.strokeRect(x - 4, y - 4, 8, 8); }
        ctx.beginPath(); ctx.arc(...hd.rot, 4.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      }
    }
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 1;
    for (const [axis, v] of this.guides) {
      ctx.beginPath();
      if (axis === 'x') { const px = this.toPx([v, 0])[0]; ctx.moveTo(px, 0); ctx.lineTo(px, h); }
      else { const py = this.toPx([0, v])[1]; ctx.moveTo(0, py); ctx.lineTo(w, py); }
      ctx.stroke();
    }

    // Rulers
    ctx.fillStyle = '#0d1321';
    ctx.fillRect(0, 0, w, 18); ctx.fillRect(0, 0, 22, h);
    ctx.fillStyle = '#64748b';
    ctx.strokeStyle = '#334155';
    ctx.font = '9px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    const major = z * 5 < 22 ? 10 : 5;
    ctx.beginPath();
    for (let x = Math.ceil(x0); x <= x1; x++) {
      const px = this.toPx([x, 0])[0];
      if (px < 22) continue;
      ctx.moveTo(px, 18); ctx.lineTo(px, x % 5 ? 15 : 11);
      if (x % major === 0) ctx.fillText(x, px, 9);
    }
    for (let y = Math.ceil(y0); y <= y1; y++) {
      const py = this.toPx([0, y])[1];
      if (py < 18) continue;
      ctx.moveTo(22, py); ctx.lineTo(y % 5 ? 19 : 15, py);
      if (y % major === 0) ctx.fillText(y, 9, py + 3);
    }
    ctx.stroke();
    ctx.fillStyle = '#0d1321'; ctx.fillRect(0, 0, 22, 18);
    canvas.style.cursor = this.placing ? 'crosshair' : 'default';
  }
}
