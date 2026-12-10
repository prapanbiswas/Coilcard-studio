// Three.js PBR preview. Loaded lazily so the 2D editor and exports work even if the CDN fails.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { BOARD } from './geometry.js';
import { COIL, LED_POS } from './rf-macro.js';
import { paintFace, palette } from './canvas2d.js';
import { MASKS } from './state.js';

const TW = 2048, TH = 1292;
const HW = BOARD.w / 2, HH = BOARD.h / 2;
const canvas = () => Object.assign(document.createElement('canvas'), { width: TW, height: TH });
const grey = (v) => `rgb(${v},${v},${v})`;
const orm = (rough, metal) => `rgb(0,${Math.round(rough * 255)},${Math.round(metal * 255)})`;

export function createViewer(container) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  container.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  const camera = new THREE.PerspectiveCamera(32, 1, 1, 2000);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.minDistance = 25;
  controls.maxDistance = 500;
  const key = new THREE.DirectionalLight(0xffffff, 1.4);
  key.position.set(40, 60, 90);
  const rim = new THREE.DirectionalLight(0x88bbff, 0.9);
  rim.position.set(-60, 20, -80);
  scene.add(key, rim);

  const card = new THREE.Group();
  scene.add(card);

  const faces = ['F', 'B'].map((side) => {
    const maps = { color: canvas(), orm: canvas(), bump: canvas(), alpha: canvas(), glow: canvas() };
    const tex = Object.fromEntries(Object.entries(maps).map(([k, c]) => {
      const t = new THREE.CanvasTexture(c);
      t.anisotropy = renderer.capabilities.getMaxAnisotropy();
      if (k === 'color' || k === 'glow') t.colorSpace = THREE.SRGBColorSpace;
      return [k, t];
    }));
    const material = new THREE.MeshStandardMaterial({
      map: tex.color, roughnessMap: tex.orm, metalnessMap: tex.orm, roughness: 1, metalness: 1,
      bumpMap: tex.bump, bumpScale: 1.2, alphaMap: tex.alpha, alphaTest: 0.5,
      emissive: new THREE.Color(0xff3524), emissiveMap: tex.glow, emissiveIntensity: 0,
    });
    return { side, maps, tex, material };
  });

  const glowTexture = (() => {
    const c = Object.assign(document.createElement('canvas'), { width: 128, height: 128 });
    const g = c.getContext('2d'), r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    r.addColorStop(0, 'rgba(255,190,170,1)'); r.addColorStop(0.25, 'rgba(255,60,40,0.7)'); r.addColorStop(1, 'rgba(255,0,0,0)');
    g.fillStyle = r; g.fillRect(0, 0, 128, 128);
    return new THREE.CanvasTexture(c);
  })();
  const edgeTexture = (() => {
    const c = Object.assign(document.createElement('canvas'), { width: 256, height: 64 });
    const g = c.getContext('2d');
    g.fillStyle = '#9a8a4c'; g.fillRect(0, 0, 256, 64);
    for (let y = 0; y < 64; y += 8) {
      for (let x = 0; x < 256; x += 16) {
        g.fillStyle = (x / 16 + y / 8) % 2 ? '#b8a761' : '#7d7040';
        g.beginPath(); g.ellipse(x + 8, y + 4, 9, 3, 0, 0, Math.PI * 2); g.fill();
      }
    }
    const t = new THREE.CanvasTexture(c);
    t.wrapS = THREE.RepeatWrapping;
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  })();

  const ledLight = new THREE.PointLight(0xff3020, 0, 40, 2);
  const leakLight = new THREE.PointLight(0xff4020, 0, 14, 2);
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0 }));
  sprite.scale.set(9, 9, 1);
  const rings = Array.from({ length: 6 }, (_, i) => {
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.97, 1, 6),
      new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false }));
    ring.userData = { phase: (i % 3) / 3, back: i >= 3 };
    scene.add(ring);
    return ring;
  });
  scene.add(ledLight, leakLight, sprite);

  let ledDie = null, tapStart = 0, thickness = 0.8;

  function paintMaps(board, state) {
    const spec = state.spec, show = { ...state.layers };
    const gloss = spec.mask === 'black' ? 0.78 : 0.38;
    const pals = {
      color: palette(spec),
      orm: { mask: orm(gloss, 0), maskCopper: orm(gloss - 0.08, 0.05), fr4: orm(0.55, 0), metal: orm(0.22, 0.92), silk: orm(0.45, 0), hole: orm(1, 0) },
      bump: { mask: grey(90), maskCopper: grey(150), fr4: grey(60), metal: grey(170), silk: grey(190), hole: grey(0) },
    };
    const [lx, ly] = LED_POS();
    for (const face of faces) {
      for (const [name, pal] of Object.entries(pals)) {
        const g = face.maps[name].getContext('2d');
        g.setTransform(TW / BOARD.w, 0, 0, TH / BOARD.h, 0, 0);
        paintFace(g, board, face.side, pal, show);
      }
      const a = face.maps.alpha.getContext('2d');
      a.setTransform(TW / BOARD.w, 0, 0, TH / BOARD.h, 0, 0);
      a.fillStyle = '#fff'; a.fillRect(0, 0, BOARD.w, BOARD.h);
      a.fillStyle = '#000';
      if (show.Drills) for (const d of board.drills) {
        a.beginPath(); a.arc(face.side === 'F' ? d.x : BOARD.w - d.x, d.y, d.d / 2, 0, Math.PI * 2); a.fill();
      }
      // Glow mask: only bare FR-4 near LED1 transmits light to the front.
      const g = face.maps.glow.getContext('2d');
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.fillStyle = '#000'; g.fillRect(0, 0, TW, TH);
      if (face.side === 'F') {
        g.setTransform(TW / BOARD.w, 0, 0, TH / BOARD.h, 0, 0);
        const mono = { mask: '#000', maskCopper: '#000', fr4: '#fff', metal: '#000', silk: '#000', hole: '#000' };
        paintFace(g, board, 'F', mono, { ...show, F_Mask: true, F_Cu: true });
        g.globalCompositeOperation = 'multiply';
        const r = g.createRadialGradient(lx, ly, 0, lx, ly, 9);
        r.addColorStop(0, '#fff'); r.addColorStop(1, '#000');
        g.fillStyle = r; g.fillRect(0, 0, BOARD.w, BOARD.h);
        g.globalCompositeOperation = 'source-over';
      }
      for (const t of Object.values(face.tex)) t.needsUpdate = true;
    }
  }

  function box(parent, w, h, d, material, x, y, z) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
    m.position.set(x, y, z);
    parent.add(m);
    return m;
  }

  function disposeCard() {
    const shared = new Set(faces.map((f) => f.material));
    card.traverse((n) => {
      n.geometry?.dispose();
      if (n.material && !shared.has(n.material)) n.material.dispose();
    });
    card.clear();
  }

  function build(board, state) {
    disposeCard();
    thickness = state.spec.thickness;
    const half = thickness / 2, mask = MASKS[state.spec.mask];
    const pal = palette(state.spec);
    const std = (color, roughness, metalness) => new THREE.MeshStandardMaterial({ color, roughness, metalness });
    const gold = std(pal.metal, 0.22, 0.92), black = std('#16171a', 0.45, 0.1), tin = std('#c9cdd3', 0.3, 0.85);
    const coated = std(mask.copper, 0.45, 0.15), white = std('#e8e8e4', 0.5, 0);

    // Faces
    const shape = new THREE.Shape(board.outline.map(([x, y]) => new THREE.Vector2(x - HW, HH - y)));
    for (const face of faces) {
      const geo = new THREE.ShapeGeometry(shape);
      const pos = geo.attributes.position, uv = geo.attributes.uv;
      for (let i = 0; i < pos.count; i++) uv.setXY(i, (pos.getX(i) + HW) / BOARD.w, (pos.getY(i) + HH) / BOARD.h);
      const mesh = new THREE.Mesh(geo, face.material);
      mesh.position.z = face.side === 'F' ? half : -half;
      if (face.side === 'B') mesh.rotation.y = Math.PI;
      card.add(mesh);
    }
    // FR-4 edge
    const verts = [], uvs = [], index = [];
    let length = 0;
    const ring = [...board.outline, board.outline[0]];
    ring.forEach(([x, y], i) => {
      if (i) length += Math.hypot(x - ring[i - 1][0], y - ring[i - 1][1]);
      verts.push(x - HW, HH - y, half, x - HW, HH - y, -half);
      uvs.push(length / 8, 1, length / 8, 0);
      if (i) { const a = 2 * i - 2; index.push(a, a + 1, a + 2, a + 2, a + 1, a + 3); }
    });
    const edge = new THREE.BufferGeometry();
    edge.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    edge.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    edge.setIndex(index);
    edge.computeVertexNormals();
    card.add(new THREE.Mesh(edge, new THREE.MeshStandardMaterial({ map: edgeTexture, roughness: 0.7, side: THREE.DoubleSide })));
    // Hole barrels
    if (state.layers.Drills) for (const d of board.drills) {
      const barrel = new THREE.Mesh(new THREE.CylinderGeometry(d.d / 2, d.d / 2, thickness, 24, 1, true),
        d.plated ? gold.clone() : std('#9a8a4c', 0.7, 0));
      barrel.material.side = THREE.DoubleSide;
      barrel.rotation.x = Math.PI / 2;
      barrel.position.set(d.x - HW, HH - d.y, 0);
      card.add(barrel);
    }

    // Raised copper traces
    const traces = (side, z) => {
      if (!state.layers[`${side}_Cu`]) return;
      for (const t of board.macro.tracks) {
        if (t.layer !== side) continue;
        for (let i = 0; i < t.pts.length - 1; i++) {
          const [a, b] = [t.pts[i], t.pts[i + 1]], len = Math.hypot(b[0] - a[0], b[1] - a[1]);
          const m = box(card, len + t.width * 0.4, t.width, 0.07, coated, (a[0] + b[0]) / 2 - HW, HH - (a[1] + b[1]) / 2, z);
          m.rotation.z = -Math.atan2(b[1] - a[1], b[0] - a[0]);
        }
      }
    };
    traces('F', half + 0.02);
    traces('B', -half - 0.02);

    // SMD parts, in back-view coordinates
    const back = new THREE.Group();
    back.rotation.y = Math.PI;
    card.add(back);
    ledDie = null;
    for (const p of board.macro.parts) {
      const x = p.x - HW, y = HH - p.y;
      for (const q of p.pads) box(back, q.w, q.h, 0.05, gold, x + q.dx, y - q.dy, half + 0.025);
      if (p.dnp) continue;
      const [w, h, d] = p.body, z = half + d / 2 + 0.05;
      if (p.ref === 'U1') {
        box(back, 2.0, 1.5, d, black, x, y, z);
        box(back, 0.2, 0.2, 0.02, white, x + 0.6, y - 0.45, z + d / 2);
      } else if (p.ref === 'D1') {
        box(back, w, h, d * 0.8, black, x, y, z + 0.1);
        for (const q of p.pads) box(back, 0.9, 0.4, 0.15, tin, x + q.dx * 0.9, y - q.dy, half + 0.15);
      } else if (p.ref === 'R1') {
        box(back, w * 0.62, h, d, black, x, y, z);
        for (const s of [-1, 1]) box(back, w * 0.2, h, d, tin, x + s * w * 0.4, y, z);
      } else {
        box(back, w, h, d * 0.4, white, x, y, half + d * 0.2 + 0.05);
        ledDie = new THREE.MeshStandardMaterial({ color: '#ffb4a8', emissive: '#ff2a18', emissiveIntensity: 0.05, transparent: true, opacity: 0.88, roughness: 0.2 });
        box(back, w * 0.6, h * 0.85, d * 0.6, ledDie, x, y, half + d * 0.65);
      }
    }
    const [lx, ly] = LED_POS();
    ledLight.position.set(lx - HW, HH - ly, -half - 1.6);
    sprite.position.set(lx - HW, HH - ly, -half - 1.0);
    leakLight.position.set(lx - HW, HH - ly, half + 1.0);
    for (const r of rings) r.position.set(HW - COIL.cx, HH - COIL.cy, 0);
  }

  function animate(now) {
    const t = tapStart ? (now - tapStart) / 3500 : 1;
    const on = t < 1 && t > 0.08 && Math.floor(t * 28) % 2 === 1 ? 1 : 0;
    if (t >= 1) tapStart = 0;
    if (ledDie) ledDie.emissiveIntensity = 0.05 + on * 6;
    ledLight.intensity = on * 60;
    leakLight.intensity = on * 8;
    sprite.material.opacity = on;
    faces[0].material.emissiveIntensity = on * 1.6;
    for (const r of rings) {
      const k = (t * 3 + r.userData.phase) % 1;
      r.material.opacity = t < 1 ? (1 - k) * 0.7 : 0;
      r.scale.setScalar(5 + k * 24);
      r.position.z = (r.userData.back ? -1 : 1) * (thickness / 2 + 0.5 + k * 12);
    }
    controls.update();
    renderer.render(scene, camera);
  }

  const distance = () => {
    const tan = Math.tan((camera.fov * Math.PI) / 360);
    return Math.max(BOARD.h / (2 * tan), BOARD.w / (2 * tan * camera.aspect)) * 1.18;
  };
  function preset(name) {
    const d = distance();
    controls.autoRotate = name === 'spin';
    controls.autoRotateSpeed = 2.2;
    controls.target.set(0, 0, 0);
    if (name === 'back') camera.position.set(0, 0, -d);
    else if (name === 'angle') camera.position.set(d * 0.5, -d * 0.5, d * 0.707);
    else if (name === 'spin') camera.position.set(0, d * 0.35, d * 0.94);
    else camera.position.set(0, 0, d);
    controls.update();
  }

  let framed = false;
  new ResizeObserver(() => {
    const { clientWidth: w, clientHeight: h } = container;
    if (!w || !h) return renderer.setAnimationLoop(null);
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    if (!framed) { preset('angle'); framed = true; }
    renderer.setAnimationLoop(animate);
  }).observe(container);

  return {
    update(board, state) { paintMaps(board, state); build(board, state); },
    preset,
    simulate() { tapStart = performance.now(); },
  };
}
