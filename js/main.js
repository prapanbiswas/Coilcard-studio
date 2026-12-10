// UI wiring.
import { createStore, sanitize, starter, putAsset, MASKS, METALS, FINISHES } from './state.js';
import { loadFonts, textAspect, validateSvg } from './shapes.js';
import { buildBoard } from './board.js';
import { runDRC } from './drc.js';
import { Editor } from './canvas2d.js';
import { COIL, estimateInductance, resonanceMHz, LED_POS } from './rf-macro.js';
import { BOARD } from './geometry.js';
import { PCB_ICONS } from './icons-pcb.js';
import { gerberFiles } from './exporters/gerber.js';
import { kicadPcb, easyEdaJson } from './exporters/kicad.js';
import { bomCsv, cplCsv, programmingGuide, fabNotes, ndefInfo, nfcPayload, NTAG213_BYTES } from './exporters/assembly.js';

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((c) => c != null));
  return node;
}
let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 4000);
}

const status = $('#save-status');
const store = createStore((s) => {
  status.textContent = { saving: 'Saving…', saved: 'Saved Locally', error: 'Not saved' }[s];
  status.className = `badge ${{ saving: 'busy', saved: 'ok', error: 'bad' }[s]}`;
});

const api = {
  selection: null, board: null, drc: [],
  select(id) { this.selection = id; editor.draw(); renderInspector(); },
  cursor([x, y]) { $('#coords').textContent = `X ${x.toFixed(2)}  Y ${y.toFixed(2)} mm`; },
  placeDrill([x, y]) {
    add({ type: 'drill', x: +x.toFixed(1), y: +y.toFixed(1), width: 2, height: 2, finish: 'exposed_copper',
      options: { mode: 'single', diameter: 1.2, ring: true, ringWidth: 0.35 } });
    $('[data-add="drill"]').classList.remove('on');
  },
};

let editor, viewer, viewerLoading, frame, timer3d;

function rebuild() {
  api.board = buildBoard(store.state);
  api.drc = runDRC(api.board);
  const info = ndefInfo(nfcPayload(store.state));
  if (info.size > NTAG213_BYTES) api.drc.push({ id: '', level: 'warn', msg: `NFC content needs about ${info.size} bytes; NTAG213 holds ${NTAG213_BYTES}` });
}
function refresh() {
  cancelAnimationFrame(frame);
  frame = requestAnimationFrame(() => {
    rebuild();
    editor.draw();
    syncControls();
    renderInspector();
    clearTimeout(timer3d);
    timer3d = setTimeout(() => viewer?.update(api.board, store.state), 120);
  });
}

async function ensureViewer() {
  if (store.state.ui.view === '2d' || viewer) return viewer;
  viewerLoading ||= import('./viewer3d.js').then((m) => {
    viewer = m.createViewer($('#gl'));
    viewer.update(api.board, store.state);
    $('#gl-msg').hidden = true;
  }).catch((err) => {
    console.error(err);
    viewerLoading = null;
    $('#gl-msg').textContent = '3D preview unavailable (Three.js CDN or WebGL failed). 2D editing and export still work.';
  });
  await viewerLoading;
  return viewer;
}

function add(props) {
  const id = `obj_${Date.now().toString(36)}`;
  const side = store.state.ui.side;
  store.update((s) => s.objects.push({ id, side, rotation: 0, payload: '', options: {}, x: BOARD.w / 2, y: BOARD.h / 2, ...props }));
  rebuild();
  api.select(id);
}

const ADD = {
  qr: () => add({ type: 'qr', width: 20, height: 20, finish: 'silkscreen', payload: 'https://example.com', x: 64, y: 27 }),
  text: () => add({ type: 'text', width: +(3 * textAspect('New text', 'bold')).toFixed(2), height: 3, finish: 'silkscreen', payload: 'New text', options: { font: 'bold' } }),
  pattern: () => add({ type: 'pattern', width: BOARD.w, height: BOARD.h, finish: 'embossed_copper', options: { style: 'honeycomb', cell: 2.6, gap: 0.45 } }),
  svg: () => add({ type: 'svg', width: 10, height: 10, finish: 'silkscreen', options: { icon: 'chip' } }),
  drill: () => {
    editor.placing = !editor.placing;
    $('[data-add="drill"]').classList.toggle('on', editor.placing);
    if (editor.placing) { if (store.state.ui.view === '3d') setView('split'); toast('Click the board to place the hole'); }
    editor.draw();
  },
  glow: () => {
    setSide('front');
    const [x, y] = LED_POS();
    add({ type: 'svg', x, y, width: 3.4, height: 3.4, finish: 'bare_fr4', options: { icon: 'disc' } });
  },
};

function setSide(side) { store.update((s) => { s.ui.side = side; }); api.selection = null; }
function setView(view) {
  store.update((s) => { s.ui.view = view; });
  syncControls();
  ensureViewer();
}

function syncControls() {
  const s = store.state;
  $$('[data-side]').forEach((b) => b.classList.toggle('on', b.dataset.side === s.ui.side));
  $$('[data-view]:not(#stage)').forEach((b) => b.classList.toggle('on', b.dataset.view === s.ui.view));
  $('#stage').dataset.view = s.ui.view;
  $('#spec-mask').value = s.spec.mask;
  $('#spec-finish').value = s.spec.finish;
  $('#spec-thickness').value = String(s.spec.thickness);
  if (document.activeElement !== $('#nfc-payload')) $('#nfc-payload').value = s.nfcPayload;
  $$('#layers input').forEach((c) => { c.checked = !!s.layers[c.dataset.layer]; });
}

// ---- inspector --------------------------------------------------------------
const patch = (id, fn) => { store.update((s) => { const o = s.objects.find((x) => x.id === id); if (o) fn(o); }); };
const select = (value, options, onchange) => {
  const node = el('select', { onchange: (e) => onchange(e.target.value) },
    ...options.map(([v, label]) => el('option', { value: v, textContent: label })));
  node.value = value;
  return node;
};
const field = (label, control, col) => el('label', { className: `field${col ? ' col' : ''}` }, label, control);
const number = (label, value, onchange, step = 0.1) => el('label', {}, label,
  el('input', { type: 'number', step, value: Math.round(value * 100) / 100,
    onchange: (e) => { const v = parseFloat(e.target.value); if (Number.isFinite(v)) onchange(v); } }));
const messages = (list, labelled) => list.map((d) => el('div', {
  className: `msg ${d.level}`, textContent: labelled && d.id ? `${d.id}: ${d.msg}` : d.msg,
  onclick: () => {
    const o = store.state.objects.find((x) => x.id === d.id);
    if (!o) return;
    setSide(o.side);
    api.select(o.id);
  },
}));

const TEMPLATES = {
  URL: 'https://example.com',
  vCard: 'BEGIN:VCARD\nVERSION:3.0\nFN:Alex Rivera\nTEL:+123456789\nEMAIL:alex@example.com\nEND:VCARD',
  Email: 'mailto:alex@example.com',
  SMS: 'sms:+123456789?body=Hello',
};

let inspectorKey = '';
function renderInspector() {
  const root = $('#inspector');
  const o = store.state.objects.find((x) => x.id === api.selection);
  const key = JSON.stringify([o, api.drc, api.selection, store.state.ui.side]);
  if (key === inspectorKey) return;
  // Don't rebuild under the user's cursor while they type.
  if (root.contains(document.activeElement) && ['TEXTAREA', 'INPUT'].includes(document.activeElement.tagName) && inspectorKey.startsWith(`[{"id":"${o?.id}"`)) return;
  inspectorKey = key;
  root.replaceChildren();

  if (!o) {
    const issues = api.drc.filter((d) => d.level !== 'info');
    root.append(el('h3', { textContent: 'Board RF DRC' }),
      ...(issues.length ? messages(issues, true) : [el('div', { className: 'msg pass', textContent: 'All checks pass' })]),
      el('h3', { textContent: 'Objects' }),
      ...store.state.objects.filter((x) => x.side === store.state.ui.side).map((x) =>
        el('div', { className: 'row' }, el('button', { textContent: `${x.type} · ${x.payload.split('\n')[0].slice(0, 22) || x.options.icon || x.options.mode || x.options.style || x.id}`, onclick: () => api.select(x.id) }))),
      el('p', { className: 'hint', textContent: 'Wheel zooms, drag empty space to pan. Arrows nudge 0.1 mm (Shift 1 mm). Del removes, Ctrl+D duplicates, Ctrl+Z undoes. Alt disables snapping.' }));
    return;
  }

  const id = o.id;
  const set = (k) => (v) => patch(id, (t) => { t[k] = v; });
  const opt = (k) => (v) => patch(id, (t) => { t.options[k] = v; });
  root.append(el('h3', { textContent: `${o.type} · ${o.side}` }));
  const pos = el('div', { className: 'pair' }, number('X', o.x, set('x')), number('Y', o.y, set('y')));
  if (o.type !== 'drill') {
    const size = (k, other) => (v) => patch(id, (t) => {
      v = Math.max(0.5, v);
      if (t.type === 'qr') t[other] = v;
      t[k] = v;
    });
    pos.append(number('W', o.width, size('width', 'height')), number('H', o.height, size('height', 'width')));
  }
  pos.append(number('R°', o.rotation, set('rotation'), 1));
  root.append(pos);

  if (o.type !== 'drill') {
    const names = { exposed_copper: `Exposed copper (${METALS[store.state.spec.finish].name})`, silkscreen: 'Silkscreen ink', embossed_copper: 'Embossed copper (under mask)', bare_fr4: 'Bare FR-4 window' };
    const list = FINISHES.map((f) => [f, names[f]]);
    if (!FINISHES.includes(o.finish)) list.push([o.finish, `${o.finish} (exports as silkscreen)`]);
    root.append(field('PCB layer finish', select(o.finish, list, set('finish')), true));
  }

  const textarea = () => el('textarea', {
    rows: 4, value: o.payload, spellcheck: false,
    oninput: (e) => patch(id, (t) => {
      const before = t.payload.split('\n').length;
      t.payload = e.target.value;
      if (t.type === 'text') t.height = +(t.height * t.payload.split('\n').length / before).toFixed(2);
      if (t.type === 'text') t.width = +Math.min(100, Math.max(0.5, t.height * textAspect(t.payload || 'x', t.options.font))).toFixed(2);
    }),
  });

  if (o.type === 'qr') {
    root.append(el('div', { className: 'row' }, ...Object.entries(TEMPLATES).map(([name, value]) =>
      el('button', { textContent: name, onclick: () => set('payload')(value) }))),
    field('Content payload', textarea(), true),
    el('label', { className: 'check' }, el('input', { type: 'checkbox', checked: o.options.standard ?? store.state.spec.mask !== 'white', onchange: (e) => opt('standard')(e.target.checked) }), 'Dark-on-light for reliable scanning'));
  } else if (o.type === 'text') {
    root.append(field('Text', textarea(), true),
      field('Font', select(o.options.font || 'bold', [['bold', 'Inter Bold'], ['regular', 'Inter Regular'], ['mono', 'DejaVu Mono']], opt('font'))),
      el('p', { className: 'hint', textContent: 'Latin, Greek and Cyrillic. Complex scripts (e.g. Bangla) are not shaped; import them as SVG outlines.' }));
  } else if (o.type === 'svg') {
    root.append(field('Icon', select(o.options.asset ? 'upload' : o.options.icon, [
      ...Object.entries(PCB_ICONS).map(([k, v]) => [k, v.name]), ...(o.options.asset ? [['upload', 'Uploaded SVG']] : []),
    ], (v) => patch(id, (t) => { delete t.options.asset; t.options.icon = v; }))),
    el('div', { className: 'row' }, el('button', { textContent: 'Upload SVG…', onclick: () => $('#file-svg').click() })));
  } else if (o.type === 'pattern') {
    root.append(field('Style', select(o.options.style, [['honeycomb', 'Honeycomb'], ['dots', 'Dots'], ['lines', 'Diagonal lines'], ['solid', 'Solid pour']], opt('style'))),
      el('div', { className: 'pair' }, number('Cell', o.options.cell, opt('cell')), number('Gap', o.options.gap, opt('gap'), 0.05)));
  } else {
    const p = o.options;
    root.append(field('Layout', select(p.mode || 'single', [['single', 'Single'], ['grid', 'Grid array'], ['circle', 'Circular array']], opt('mode'))),
      field('Drill Ø', select(String(p.diameter), [0.8, 1.0, 1.2, 1.5, 2.0, 2.5].map((d) => [String(d), `${d} mm`]), (v) => opt('diameter')(+v))),
      el('label', { className: 'check' }, el('input', { type: 'checkbox', checked: !!p.ring, onchange: (e) => opt('ring')(e.target.checked) }), 'Exposed annular ring (plated)'));
    if (p.mode === 'grid') root.append(el('div', { className: 'pair' }, number('Cols', p.cols || 3, opt('cols'), 1), number('Rows', p.rows || 3, opt('rows'), 1), number('Pitch', p.pitch || 2.5, opt('pitch'))));
    if (p.mode === 'circle') root.append(el('div', { className: 'pair' }, number('Count', p.count || 6, opt('count'), 1), number('Radius', p.radius || 4, opt('radius'))));
  }

  const mine = api.drc.filter((d) => d.id === id);
  root.append(el('h3', { textContent: 'RF DRC' }), ...(mine.length ? messages(mine) : [el('div', { className: 'msg pass', textContent: 'No issues for this object' })]),
    el('div', { className: 'row' },
      el('button', { textContent: 'Duplicate', onclick: duplicate }),
      el('button', { textContent: 'To front', onclick: () => reorder(id, true) }),
      el('button', { textContent: 'To back', onclick: () => reorder(id, false) }),
      el('button', { textContent: 'Delete', onclick: remove }),
      el('button', { textContent: 'Done', onclick: () => api.select(null) })));
}

function remove() {
  store.update((s) => { s.objects = s.objects.filter((o) => o.id !== api.selection); });
  api.selection = null;
}
function duplicate() {
  const o = store.state.objects.find((x) => x.id === api.selection);
  if (!o) return;
  const copy = structuredClone(o);
  delete copy.id; delete copy.side;
  add({ ...copy, x: o.x + 2, y: o.y + 2 });
}
function reorder(id, front) {
  store.update((s) => {
    const i = s.objects.findIndex((o) => o.id === id);
    const [o] = s.objects.splice(i, 1);
    if (front) s.objects.push(o); else s.objects.unshift(o);
  });
}

// ---- export -----------------------------------------------------------------
function download(name, blob) {
  const a = el('a', { href: URL.createObjectURL(blob), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

export async function exportFiles() {
  rebuild();
  const board = api.board, state = store.state;
  const gerbers = gerberFiles(board);
  const files = {
    'BOM.csv': bomCsv(board),
    'CPL.csv': cplCsv(board),
    'NFC_Programming_Guide.txt': programmingGuide(state),
    'FAB_NOTES.txt': fabNotes(state, api.drc),
    'CoilCard_Editable.kicad_pcb': kicadPcb(board, state),
    'CoilCard_EasyEDA.json': easyEdaJson(board),
    'CoilCard_Project.json': store.exportJSON(),
  };
  return { gerbers, files };
}

async function exportZip() {
  if (!window.JSZip) return toast('JSZip did not load. Check your connection and reload.');
  rebuild();
  const errors = api.drc.filter((d) => d.level === 'error');
  if (errors.length && !confirm(`${errors.length} design rule error(s):\n\n${errors.map((e) => `• ${e.id}: ${e.msg}`).join('\n')}\n\nExport anyway?`)) return;
  const { gerbers, files } = await exportFiles();
  const inner = new window.JSZip(), zip = new window.JSZip();
  for (const [name, text] of Object.entries(gerbers)) { inner.file(name, text); zip.file(`gerbers/${name}`, text); }
  zip.file('CoilCard-Gerbers.zip', await inner.generateAsync({ type: 'uint8array', compression: 'DEFLATE' }));
  for (const [name, text] of Object.entries(files)) zip.file(name, text);
  download('CoilCard_Manufacturing.zip', await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' }));
  toast('Exported. Read FAB_NOTES.txt before ordering.');
}

// ---- boot -------------------------------------------------------------------
async function boot() {
  await store.load();
  try { await loadFonts(); } catch (err) { console.error(err); toast('Vector text unavailable: opentype.js or fonts failed to load'); }
  if (!window.qrcode) toast('QR library did not load: check your connection and reload');

  $('#spec-mask').append(...Object.entries(MASKS).map(([k, v]) => el('option', { value: k, textContent: v.name })));
  $('#spec-finish').append(...Object.entries(METALS).map(([k, v]) => el('option', { value: k, textContent: v.name })));
  for (const [key, label] of [['F_Cu', 'Top Copper (F.Cu)'], ['F_Mask', 'Top Mask (F.Mask)'], ['F_SilkS', 'Top Silkscreen (F.SilkS)'],
    ['B_Cu', 'Bottom Copper (B.Cu)'], ['B_Mask', 'Bottom Mask (B.Mask)'], ['B_SilkS', 'Bottom Silkscreen (B.SilkS)'],
    ['Drills', 'Drills (NPTH / PTH)'], ['KeepOut', 'RF Keep-Out Overlay']]) {
    const box = el('input', { type: 'checkbox', onchange: (e) => store.update((s) => { s.layers[key] = e.target.checked; }) });
    box.dataset.layer = key;
    $('#layers').append(el('label', { className: 'check' }, box, label));
  }
  const L = estimateInductance();
  for (const [k, v] of [['Turns', `${COIL.turns} hex`], ['Outer', `${COIL.outer} mm`], ['Trace/space', `${COIL.width}/${COIL.space}`],
    ['L (calc.)', `${(L * 1e6).toFixed(2)} µH`], ['f₀ chip only', `${resonanceMHz(L).toFixed(1)} MHz`], ['Target', '13.56 MHz']]) {
    $('#antenna').append(el('dt', { textContent: k }), el('dd', { textContent: v }));
  }

  rebuild();
  editor = new Editor($('#board2d'), store, api);
  store.subscribe(refresh);

  $$('[data-add]').forEach((b) => { b.onclick = ADD[b.dataset.add]; });
  $$('[data-side]').forEach((b) => { b.onclick = () => { setSide(b.dataset.side); viewer?.preset(b.dataset.side === 'back' ? 'back' : 'front'); }; });
  $$('button[data-view]').forEach((b) => { b.onclick = () => setView(b.dataset.view); });
  $$('[data-cam]').forEach((b) => { b.onclick = () => viewer?.preset(b.dataset.cam); });
  $('#spec-mask').onchange = (e) => store.update((s) => { s.spec.mask = e.target.value; });
  $('#spec-finish').onchange = (e) => store.update((s) => { s.spec.finish = e.target.value; });
  $('#spec-thickness').onchange = (e) => store.update((s) => { s.spec.thickness = +e.target.value; });
  $('#nfc-payload').onchange = (e) => store.update((s) => { s.nfcPayload = e.target.value; });
  $('#btn-fit').onclick = () => editor.fit();
  $('#btn-tap').onclick = async () => {
    if (store.state.ui.view === '2d') editor.pulse();
    else { (await ensureViewer())?.simulate(); editor.pulse(); }
  };
  $('#btn-reset').onclick = () => {
    if (!confirm('Replace the current card with the starter template? (Ctrl+Z brings it back.)')) return;
    api.selection = null;
    store.replace(starter());
  };
  $('#btn-save').onclick = () => download('coilcard-project.json', new Blob([store.exportJSON()], { type: 'application/json' }));
  $('#btn-load').onclick = () => $('#file-project').click();
  $('#file-project').onchange = async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try { api.selection = null; await store.replace(sanitize(JSON.parse(await file.text()))); toast('Project loaded'); }
    catch (err) { toast(`Could not load: ${err.message}`); }
  };
  $('#file-svg').onchange = async (e) => {
    const file = e.target.files[0], target = api.selection;
    e.target.value = '';
    if (!file || !target) return;
    if (file.size > 512 * 1024) return toast('SVG is over 512 KB; simplify it first');
    try {
      const text = await file.text();
      validateSvg(text);
      const asset = `svg_${Date.now().toString(36)}`;
      store.state.assets[asset] = text;
      await putAsset(asset, text).catch(() => toast('Could not store the SVG; save the project as .json'));
      patch(target, (o) => { o.options = { asset }; });
    } catch (err) { toast(err.message); }
  };
  $('#btn-export').onclick = () => exportZip().catch((err) => { console.error(err); toast(`Export failed: ${err.message}`); });

  addEventListener('keydown', (e) => {
    if (/INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
    const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
    if (mod && k === 'z') { e.preventDefault(); e.shiftKey ? store.redo() : store.undo(); return; }
    if (mod && k === 'y') { e.preventDefault(); store.redo(); return; }
    if (k === 'escape') { editor.placing = false; $('[data-add="drill"]').classList.remove('on'); api.select(null); return; }
    if (!api.selection) return;
    if (mod && k === 'd') { e.preventDefault(); duplicate(); return; }
    if (k === 'delete' || k === 'backspace') { e.preventDefault(); remove(); return; }
    const step = e.shiftKey ? 1 : 0.1;
    const move = { arrowleft: [-step, 0], arrowright: [step, 0], arrowup: [0, -step], arrowdown: [0, step] }[k];
    if (move) { e.preventDefault(); patch(api.selection, (o) => { o.x = +(o.x + move[0]).toFixed(2); o.y = +(o.y + move[1]).toFixed(2); }); }
  });

  syncControls();
  renderInspector();
  editor.resize();
  ensureViewer();
  window.coilcard = { api, store, exportFiles };
}
boot();
