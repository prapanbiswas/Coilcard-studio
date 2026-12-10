// Scene graph, undo history and persistence (localStorage + IndexedDB for SVG assets).
const KEY = 'coilcard.project.v1';
export const FINISHES = ['exposed_copper', 'silkscreen', 'embossed_copper', 'bare_fr4'];
export const TYPES = ['qr', 'text', 'svg', 'pattern', 'drill'];

export const MASKS = {
  black: { name: 'Matte Black', hex: '#17181b', copper: '#2b2d31', silk: '#f4f4f2' },
  green: { name: 'Gloss Green', hex: '#0f6b34', copper: '#2a8a49', silk: '#f4f4f2' },
  blue: { name: 'Royal Blue', hex: '#123f9e', copper: '#2c5bc0', silk: '#f4f4f2' },
  red: { name: 'Crimson Red', hex: '#9c1520', copper: '#bc3038', silk: '#f4f4f2' },
  white: { name: 'Pure White', hex: '#ececea', copper: '#d9d6c8', silk: '#17181b' },
  purple: { name: 'Royal Purple', hex: '#43207a', copper: '#5d3799', silk: '#f4f4f2' },
};
export const METALS = { enig: { name: 'ENIG Gold', hex: '#e5b84b' }, hasl: { name: 'HASL Silver', hex: '#d1d5db' } };

const base = (id, type, side, x, y, width, height, finish, payload = '', options = {}) =>
  ({ id, type, side, x, y, width, height, rotation: 0, finish, payload, options });

export function starter() {
  return {
    version: 1,
    spec: { mask: 'black', finish: 'enig', thickness: 0.8 },
    layers: { F_Cu: true, F_Mask: true, F_SilkS: true, B_Cu: true, B_Mask: true, B_SilkS: true, Drills: true, KeepOut: true },
    ui: { side: 'front', view: 'split' },
    nfcPayload: '',
    objects: [
      base('hex', 'pattern', 'front', 42.8, 27, 85.6, 54, 'embossed_copper', '', { style: 'honeycomb', cell: 2.6, gap: 0.45 }),
      base('logo', 'svg', 'front', 12, 13, 11, 11, 'exposed_copper', '', { icon: 'vianode' }),
      base('vias', 'drill', 'front', 12, 13, 10, 10, 'exposed_copper', '', { mode: 'circle', count: 6, radius: 4.4, diameter: 0.8, ring: true, ringWidth: 0.35 }),
      base('name', 'text', 'front', 23, 29, 37.8, 4.2, 'exposed_copper', 'ALEX RIVERA', { font: 'bold' }),
      base('title', 'text', 'front', 20.5, 35.5, 32.74, 2.3, 'silkscreen', 'Embedded Systems Engineer', { font: 'regular' }),
      base('mail', 'text', 'front', 12.9, 41, 17.61, 1.8, 'silkscreen', 'alex@example.com', { font: 'mono' }),
      base('waves', 'svg', 'front', 62.6, 25, 13, 13, 'silkscreen', '', { icon: 'nfc' }),
      base('tap', 'text', 'front', 62.6, 35.5, 16.91, 2.2, 'silkscreen', 'TAP PHONE', { font: 'bold' }),
      base('glow', 'svg', 'front', 76.1, 48.5, 3.4, 3.4, 'bare_fr4', '', { icon: 'disc' }),
      base('qr', 'qr', 'back', 56.5, 27, 24, 24, 'exposed_copper', 'https://example.com', {}),
      base('scan', 'text', 'back', 56.5, 44, 21.77, 2.4, 'silkscreen', 'SCAN OR TAP', { font: 'bold' }),
    ],
    assets: {},
  };
}

const num = (v, d, lo, hi) => (Number.isFinite(+v) ? Math.min(hi, Math.max(lo, +v)) : d);

// Coerce anything loaded from disk into a safe, complete state.
export function sanitize(raw) {
  const d = starter();
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.objects)) throw new Error('Not a CoilCard project');
  const spec = { ...d.spec, ...raw.spec };
  if (!MASKS[spec.mask]) spec.mask = 'black';
  if (!METALS[spec.finish]) spec.finish = 'enig';
  spec.thickness = +spec.thickness === 1.6 ? 1.6 : 0.8;
  const seen = new Set();
  const objects = raw.objects.slice(0, 200).filter((o) => o && TYPES.includes(o.type)).map((o, i) => {
    let id = String(o.id || `obj_${i}`).replace(/[^\w-]/g, '');
    while (!id || seen.has(id)) id += `_${i}`;
    seen.add(id);
    return {
      id, type: o.type, side: o.side === 'back' ? 'back' : 'front',
      x: num(o.x, 42.8, -20, 105), y: num(o.y, 27, -20, 75),
      width: num(o.width, 10, 0.5, 100), height: num(o.height, 10, 0.5, 100),
      rotation: num(o.rotation, 0, -360, 360),
      // Unknown finishes (e.g. a future uv_multicolor) are kept so newer files survive a round trip.
      finish: typeof o.finish === 'string' ? o.finish : 'silkscreen',
      payload: String(o.payload ?? '').slice(0, 2000),
      options: typeof o.options === 'object' && o.options ? { ...o.options } : {},
    };
  });
  return {
    version: 1, spec, objects,
    layers: { ...d.layers, ...raw.layers }, ui: { ...d.ui, ...raw.ui },
    nfcPayload: String(raw.nfcPayload ?? ''), assets: { ...(raw.assets || {}) },
  };
}

function idb(mode, fn) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('coilcard', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('assets');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction('assets', mode);
      const req = fn(tx.objectStore('assets'));
      tx.oncomplete = () => { resolve(req.result); open.result.close(); };
      tx.onerror = () => reject(tx.error);
    };
  });
}
export const putAsset = (id, text) => idb('readwrite', (s) => s.put(text, id));
const getAsset = (id) => idb('readonly', (s) => s.get(id));

export function createStore(onSaveStatus = () => {}) {
  let state, timer, past = [], future = [];
  const listeners = new Set();
  const snapshot = () => JSON.stringify({ ...state, assets: {} });
  const emit = () => listeners.forEach((f) => f(state));
  const save = () => {
    clearTimeout(timer);
    onSaveStatus('saving');
    timer = setTimeout(flush, 250);
  };
  function flush() {
    clearTimeout(timer);
    try { localStorage.setItem(KEY, snapshot()); onSaveStatus('saved'); }
    catch { onSaveStatus('error'); }
  }
  let committed;
  const adopt = (next) => { const assets = state?.assets || {}; state = next; state.assets = { ...assets, ...next.assets }; };
  return {
    get state() { return state; },
    subscribe(f) { listeners.add(f); },
    async load() {
      try { state = sanitize(JSON.parse(localStorage.getItem(KEY))); }
      catch { state = starter(); }
      for (const o of state.objects) {
        const id = o.options.asset;
        if (id) { try { state.assets[id] = await getAsset(id); } catch { /* shown as missing */ } }
      }
      committed = snapshot();
      flush();
      addEventListener('pagehide', flush);
    },
    // change(fn) = live edit; commit() = push an undo step once a gesture ends.
    change(fn) { fn(state); save(); emit(); },
    commit() {
      const now = snapshot();
      if (now === committed) return;
      past.push(committed); if (past.length > 100) past.shift();
      future = []; committed = now;
    },
    update(fn) { this.change(fn); this.commit(); },
    undo() { if (!past.length) return; future.push(committed); committed = past.pop(); adopt(JSON.parse(committed)); save(); emit(); },
    redo() { if (!future.length) return; past.push(committed); committed = future.pop(); adopt(JSON.parse(committed)); save(); emit(); },
    async replace(next) {
      for (const [id, text] of Object.entries(next.assets || {})) { try { await putAsset(id, text); } catch { /* kept in memory */ } }
      adopt(next); save(); this.commit(); emit();
    },
    exportJSON() {
      const used = new Set(state.objects.map((o) => o.options.asset).filter(Boolean));
      const assets = Object.fromEntries(Object.entries(state.assets).filter(([k]) => used.has(k)));
      return JSON.stringify({ ...state, assets }, null, 2);
    },
  };
}
