// Amante Villas, Cycles-baked walkthrough: every opaque surface carries a GPU-baked (Cycles, OIDN-denoised) radiance atlas,
// so lights, soft shadows and bounce light match the offline render; the browser only adds view-dependent bits
// (sky, glass and water reflections). Controls/collision reuse ~/jobs/tour-amante-walk (player.js, input.js).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { Player, EYE, buildCollider } from './player.js';
import { Input } from './input.js';

const BASE = '/amante-tour/';
const $ = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
const touch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
if (touch) document.body.classList.add('touch');

const canvas = $('view');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, touch ? 1.5 : 2));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.AgXToneMapping;   // same view transform as the Cycles references
renderer.toneMappingExposure = +(params.get('ev') || 1);
// Low-memory GPUs (phones) get the 2K atlases: 4K x N RGBA with mips does not fit.
const big = !touch && renderer.capabilities.maxTextureSize >= 8192 && (navigator.deviceMemory || 8) > 4 && params.get('q') !== 'low';

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(70, innerWidth / innerHeight, 0.05, 1500);
function fit() {
  renderer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
  camera.fov = Math.min(90, Math.max(65, 2 * Math.atan(Math.tan(25 * Math.PI / 180) / camera.aspect) * 180 / Math.PI));
  camera.updateProjectionMatrix();
}
fit(); addEventListener('resize', fit);

const manager = new THREE.LoadingManager();
const bytes = new Map();   // url -> [loaded, total]
function progress() {
  let l = 0, t = 0; for (const [a, b] of bytes.values()) { l += a; t += b; }
  const f = t ? l / t : 0, pct = Math.min(99, Math.round(f * 100));
  $('bar').style.width = pct + '%'; $('pct').textContent = `Cargando… ${pct} %`;
  document.querySelector('.bar').setAttribute('aria-valuenow', pct);
}
const track = (url, size) => { bytes.set(url, [0, size]); return e => { bytes.set(url, [e.loaded, e.total || size]); progress(); }; };
const texLoader = new THREE.TextureLoader(manager);
function tex(url, size, srgb = true) {
  return new Promise((res, rej) => {
    // TextureLoader has no progress events: count it when done
    bytes.set(url, [0, size]);
    texLoader.load(BASE + url, t => { bytes.set(url, [size, size]); progress(); if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.flipY = false; t.anisotropy = renderer.capabilities.getMaxAnisotropy(); res(t); }, undefined, rej);
  });
}
const gltfLoader = new GLTFLoader(manager).setDRACOLoader(new DRACOLoader(manager).setDecoderPath(BASE + 'vendor/three/addons/libs/draco/'));

let player, input, water = [], started = false, doors = [], target = null;
async function init() {
  const M = await (await fetch(BASE + 'manifest.json')).json();
  const atlasNames = Object.keys(M.S).filter(k => k.startsWith('BAKE_'));
  const sz = big ? 3e6 : 9e5;
  const [gltf, hdr, grass, groundLm, ...atlases] = await Promise.all([
    gltfLoader.loadAsync(BASE + 'scene.glb', track('scene.glb', M.glbBytes || 1e7)),
    new HDRLoader(manager).loadAsync(BASE + 'sky.hdr', track('sky.hdr', 9e5)),
    tex('grass.webp', 4e5), tex('ground_lm.webp', 5e5),
    ...atlasNames.map(n => tex(`${n.toLowerCase()}${big ? '' : '_2k'}.webp`, sz)),
  ]);
  hdr.mapping = THREE.EquirectangularReflectionMapping;
  scene.background = hdr;
  scene.backgroundIntensity = M.skyIntensity || 1;
  scene.environment = new THREE.PMREMGenerator(renderer).fromEquirectangular(hdr).texture;

  const byName = Object.fromEntries(atlasNames.map((n, i) => [n, atlases[i]]));
  grass.wrapS = grass.wrapT = THREE.RepeatWrapping;
  groundLm.channel = 1;
  const named = o => { for (let p = o; p; p = p.parent) { const m = /^(BAKE_\d+|VTX_\d+|GROUND|GLASS|WATER|BULB)/.exec(p.name); if (m) return m[1]; } return ''; };
  const glass = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.03, metalness: 0, transparent: true, opacity: 0.12,
    envMapIntensity: 1.4, side: THREE.DoubleSide, depthWrite: false });
  const waterMat = makeWater();
  const bulb = new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0.74, 0.46).multiplyScalar(5) });
  const tints = [];
  gltf.scene.traverse(o => {
    if (!o.isMesh) return;
    const k = named(o);
    if (k.startsWith('BAKE_')) {
      const S = M.S[k];
      o.material = new THREE.MeshBasicMaterial({ map: byName[k], color: new THREE.Color(S, S, S), side: THREE.DoubleSide });   // SketchUp faces are often reversed (pool walls)
    } else if (k.startsWith('VTX_')) {
      const S = M.S[k];
      o.material = new THREE.MeshBasicMaterial({ vertexColors: true, color: new THREE.Color(S, S, S), side: THREE.DoubleSide });
    } else if (k === 'GROUND') {
      o.material = new THREE.MeshBasicMaterial({ map: grass, lightMap: groundLm, lightMapIntensity: M.S.GROUND * Math.PI, color: new THREE.Color(...(M.grassTint || [1, 1, 1])) });
    } else if (k === 'GLASS') { o.material = glass; o.renderOrder = 2; }
    else if (k === 'WATER') {
      o.material = waterMat; o.renderOrder = 1; water.push(o);
      // absorption: everything seen through the water is tinted turquoise (multiply), under the reflective surface
      const tint = new THREE.Mesh(o.geometry, new THREE.MeshBasicMaterial({ color: new THREE.Color(0.45, 0.86, 0.92), blending: THREE.MultiplyBlending,
        premultipliedAlpha: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }));
      tint.renderOrder = 0.5; tint.name = 'water_tint_nocollide'; tints.push([o, tint]);
    }
    else if (k === 'BULB') { o.material = bulb; o.name += '_nocollide'; }
  });
  for (const [o, t] of tints) o.add(t);
  scene.add(gltf.scene);

  // Door leaves (DOOR_* nodes cut out by scripts/web/doors/split.mjs) collide on their own, so they can move.
  gltf.scene.traverse(o => { if (o.userData.door) doors.push(o); });
  for (const d of doors) d.removeFromParent();
  player = new Player(buildCollider(gltf.scene));
  for (const d of doors) {
    const pivot = d.position.clone(); d.position.set(0, 0, 0);
    const g = buildCollider(d); d.bvh = g.boundsTree; g.computeBoundingBox();
    d.position.copy(pivot); gltf.scene.add(d); d.updateMatrixWorld(true);
    Object.assign(d.userData, { t: 0, goal: 0, base: pivot, centre: g.boundingBox.getCenter(new THREE.Vector3()).add(pivot) });
  }
  player.doors = doors;
  player.killY = -6;
  const S = M.spawn || [0.13, 0.06, 0.46, -27];   // glTF metres: bedroom, bed + pendants + terracotta wall in view
  player.setSpawn(new THREE.Vector3(S[0], S[1] + EYE, S[2]), S[3] * Math.PI / 180);
  const cam = params.get('cam');   // test hook: ?cam=x,y,z,yawDeg,pitchDeg (eye position) for screenshot comparisons
  if (cam) { const c = cam.split(',').map(Number); player.position.set(c[0], c[1], c[2]); player.yaw = c[3] * Math.PI / 180; player.pitch = (c[4] || 0) * Math.PI / 180; }

  input = new Input(canvas, $('stick'), $('knob'));
  input.onPause = () => { if (started) $('pause').hidden = false; };
  input.onTap = () => { if (started && target) toggleDoor(target); };
  $('bar').style.width = '100%'; $('pct').textContent = 'Listo';
  $('go').disabled = false;
  window.__tour = { ready: true, renderer, scene, camera, player, M, big, doors, toggleDoor };
}

// Pool water: physical, see-through to the baked mosaic, with two scrolling procedural normal maps for ripples.
function makeWater() {
  const n = 256, c = document.createElement('canvas'); c.width = c.height = n;
  const g = c.getContext('2d'), img = g.createImageData(n, n);
  const h = (x, y) => Math.sin(x * 0.098 + Math.sin(y * 0.061) * 2) * 0.5 + Math.sin(y * 0.147 + Math.cos(x * 0.073) * 1.7) * 0.35 + Math.sin((x + y) * 0.21) * 0.15;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const dx = h(x + 1, y) - h(x - 1, y), dy = h(x, y + 1) - h(x, y - 1), i = (y * n + x) * 4;
    img.data[i] = 128 + dx * 90; img.data[i + 1] = 128 + dy * 90; img.data[i + 2] = 255; img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.NoColorSpace;
  const m = new THREE.MeshPhysicalMaterial({ color: 0x9fe6ee, roughness: 0.05, metalness: 0, transmission: 0, transparent: true, opacity: 0.07,
    normalMap: t, normalScale: new THREE.Vector2(0.18, 0.18), envMapIntensity: 0.22, specularIntensity: 0.18, ior: 1.33, side: THREE.DoubleSide, depthWrite: false });
  m.userData.tick = time => { t.offset.set(time * 0.013, time * 0.009); };
  return m;
}

function enter() {
  if (!player) return;
  started = true;
  for (const id of ['start', 'pause']) $(id).hidden = true;
  $('brand').hidden = $('full').hidden = false;
  $('cross').hidden = touch; $('touch').hidden = !touch;
  input.lock();
  const hint = $('hint'); hint.hidden = false;
  hint.textContent = touch ? 'Pulgar izquierdo: andar · derecha: mirar' : 'W A S D: andar · ratón: mirar · Mayús: correr · E: puertas';
  setTimeout(() => { hint.style.opacity = 0; }, 5000);
}
$('go').onclick = enter;
$('resume').onclick = enter;
$('full').onclick = () => document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.().catch(() => {});
addEventListener('keydown', e => {
  if (e.code === 'KeyR' && player) player.respawn();
  if (e.code === 'KeyE' && started && target) toggleDoor(target);
});

// Doors: open/close the targeted leaf together with its pair (double entrance door, centre sliders).
function toggleDoor(d) {
  const goal = d.userData.goal ? 0 : 1;
  for (const o of doors) if (o.userData.centre.distanceTo(d.userData.centre) < 0.9) o.userData.goal = goal;
}
const OPEN_S = 0.8, REACH = 1.8, view = new THREE.Vector3(), to = new THREE.Vector3();
function updateDoors(dt) {
  for (const d of doors) {
    const u = d.userData;
    if (u.t === u.goal) continue;
    u.t = THREE.MathUtils.clamp(u.t + Math.sign(u.goal - u.t) * dt / OPEN_S, 0, 1);
    const e = u.t * u.t * (3 - 2 * u.t);   // ease in-out
    if (u.door.kind === 'hinge') d.rotation.y = u.door.angle * e;
    else d.position.set(u.base.x + u.door.offset[0] * e, u.base.y, u.base.z + u.door.offset[2] * e);
  }
  // target = nearest doorway within reach that is roughly in front of the camera
  target = null;
  if (!started) return;
  camera.getWorldDirection(view).setY(0).normalize();
  let best = REACH;
  for (const d of doors) {
    to.subVectors(d.userData.centre, player.position).setY(0);
    const dist = to.length();
    if (dist < best && view.dot(to.normalize()) > 0.4) { best = dist; target = d; }
  }
  const h = $('door');
  h.hidden = !target;
  if (target) h.textContent = (touch ? 'Toca la pantalla: ' : 'E o clic: ') + (target.userData.goal ? 'cerrar' : 'abrir') + ' puerta';
}

// Eye adaptation (as in games / a photographer metering the room): every few frames render a 48x27 linear HDR frame,
// take the log-average luminance and ease the exposure towards KEY/avg. Interiors open up, the sunny court stops down.
const meter = new THREE.WebGLRenderTarget(48, 27, { type: THREE.FloatType });
const meterPx = new Float32Array(48 * 27 * 4);
let exposure = +(params.get('ev') || 1), frame = 0;
const KEY = 0.17, EV_MIN = 0.3, EV_MAX = 4.0;
function meterExposure(dt) {
  if (params.has("ev") || frame++ % 3) return;
  renderer.setRenderTarget(meter); renderer.render(scene, camera); renderer.setRenderTarget(null);
  renderer.readRenderTargetPixels(meter, 0, 0, 48, 27, meterPx);
  let s = 0, n = 0;
  for (let i = 0; i < meterPx.length; i += 4) {
    const l = 0.2126 * meterPx[i] + 0.7152 * meterPx[i + 1] + 0.0722 * meterPx[i + 2];
    const w = 1 - Math.abs((i / 4 % 48) / 47 - 0.5);   // centre-weighted
    s += Math.log(Math.max(l, 1e-4)) * w; n += w;
  }
  const want = THREE.MathUtils.clamp(KEY / Math.exp(s / n), EV_MIN, EV_MAX);
  exposure += (want - exposure) * Math.min(1, dt * 4);
  renderer.toneMappingExposure = exposure;
}
window.__meter = () => exposure;

const clock = new THREE.Clock();
renderer.setAnimationLoop(() => {
  const dt = Math.min(clock.getDelta(), 0.1), t = clock.elapsedTime;
  if (player) {
    if (started && $('pause').hidden) {
      const look = input.consumeLook();
      player.look(look.x, look.y);
      player.update(dt, input.move());
    }
    player.applyTo(camera);
  }
  for (const w of water) w.material.userData.tick(t);
  if (player) { updateDoors(dt); meterExposure(dt); }
  renderer.render(scene, camera);
});

init().catch(e => { console.error(e); $('pct').innerHTML = '<span id="err">No se pudo cargar el recorrido. Recarga la página.</span>'; window.__tour = { error: String(e) }; });
