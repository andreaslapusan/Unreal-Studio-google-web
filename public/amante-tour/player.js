// First-person capsule controller: gravity, wall collision and step-up against a BVH collider.
// Collision approach follows the three-mesh-bvh "characterMovement" example (MIT).
import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export const EYE = 1.65;          // eye height above the floor (m)
const RADIUS = 0.3;               // body radius (m), fits through 0.8 m doors
const HEAD = 0.1;                 // capsule top above the eyes
const STEP = 0.25;                // max step climbed automatically (m): stairs yes, beds/sofas no
const GRAVITY = -20;
const WALK = 1.6, RUN = 3.6;      // m/s
const MAX_SUBSTEP = 0.004;       // s; keeps collision stable even at low frame rates

// hidden nodes (e.g. a master-plan villa shell replaced by the textured villa) do not collide either
const isNoCollide = o => { for (; o; o = o.parent) if (/nocollide/i.test(o.name) || !o.visible) return true; return false; };

/** Bake every collidable mesh of the model into one static, indexed, position-only geometry with a BVH. */
export function buildCollider(root) {
  root.updateMatrixWorld(true);
  const parts = [];
  root.traverse(o => {
    if (!o.isMesh || o.isSkinnedMesh || isNoCollide(o)) return;
    const g = new THREE.BufferGeometry();
    // Copy to float32: meshopt/quantized models store int16 *normalized* positions that applyMatrix4 would clamp
    const src = o.geometry.attributes.position, pos = new Float32Array(src.count * 3);
    for (let i = 0; i < src.count; i++) { pos[i * 3] = src.getX(i); pos[i * 3 + 1] = src.getY(i); pos[i * 3 + 2] = src.getZ(i); }
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const idx = o.geometry.index;
    g.setIndex(idx ? idx.clone() : [...Array(g.attributes.position.count).keys()]);
    // EXT_mesh_gpu_instancing (gltf-transform --instance): one geometry drawn at many placements -> collide at each
    if (o.isInstancedMesh) {
      const m = new THREE.Matrix4();
      for (let k = 0; k < o.count; k++) { o.getMatrixAt(k, m); parts.push(g.clone().applyMatrix4(m.premultiply(o.matrixWorld))); }
      return;
    }
    g.applyMatrix4(o.matrixWorld);
    parts.push(g);
  });
  if (!parts.length) throw new Error('El modelo no tiene geometría colisionable');
  const geometry = mergeGeometries(parts, false);
  geometry.boundsTree = new MeshBVH(geometry);
  return geometry;
}

/**
 * Spawn for models without a `spawn` node: sample a grid of vertical rays, keep upward-facing hits with >= 2.1 m
 * of headroom, take the most common floor height (= main floor) and return the walkable point nearest the centre.
 * Returns {pos (eye), yaw} or null.
 */
export function findSpawn(collider, bbox, grid = 28) {
  const ray = new THREE.Ray(new THREE.Vector3(), new THREE.Vector3(0, -1, 0));
  const centre = bbox.getCenter(new THREE.Vector3());
  const pts = [];
  for (let i = 0; i < grid; i++) for (let j = 0; j < grid; j++) {
    const x = THREE.MathUtils.lerp(bbox.min.x, bbox.max.x, (i + 0.5) / grid);
    const z = THREE.MathUtils.lerp(bbox.min.z, bbox.max.z, (j + 0.5) / grid);
    ray.origin.set(x, bbox.max.y + 1, z);
    const hits = collider.boundsTree.raycast(ray, THREE.DoubleSide).sort((a, b) => a.distance - b.distance);
    for (let k = 0; k < hits.length; k++) {
      const h = hits[k];
      // SketchUp exports double-sided faces as two coincident triangles: ignore hits within 5 cm
      let above = null; for (let m = k - 1; m >= 0 && !above; m--) if (hits[m].point.y > h.point.y + 0.05) above = hits[m];
      const up = Math.abs(h.face.normal.y) > 0.8;
      const headroom = above ? above.point.y - h.point.y : Infinity;
      if (up && headroom >= EYE + 0.45) pts.push(h.point);
    }
  }
  if (!pts.length) return null;
  const count = new Map();
  for (const p of pts) { const k = Math.round(p.y * 10); count.set(k, (count.get(k) || 0) + 1); }
  const floorKey = [...count.entries()].sort((a, b) => b[1] - a[1])[0][0];
  const floor = pts.filter(p => Math.round(p.y * 10) === floorKey);
  // nearest to the centre, but not hugging a wall: prefer points whose 4 neighbours are also floor
  const step = Math.max(bbox.max.x - bbox.min.x, bbox.max.z - bbox.min.z) / grid * 1.01;
  const near = (p, dx, dz) => floor.some(q => Math.abs(q.x - p.x - dx) < step * 0.5 && Math.abs(q.z - p.z - dz) < step * 0.5);
  const open = floor.filter(p => near(p, step, 0) && near(p, -step, 0) && near(p, 0, step) && near(p, 0, -step));
  const pool = open.length ? open : floor;
  pool.sort((a, b) => a.distanceToSquared(centre) - b.distanceToSquared(centre));
  const p = pool[0];
  return { pos: new THREE.Vector3(p.x, p.y + EYE + 0.05, p.z), yaw: Math.atan2(-(centre.x - p.x), -(centre.z - p.z)) || 0 };
}

export class Player {
  constructor(collider) {
    this.collider = collider;
    this.position = new THREE.Vector3();   // eye position
    this.velocity = new THREE.Vector3();
    this.yaw = 0; this.pitch = 0;
    this.onGround = false;
    this.spawn = { pos: new THREE.Vector3(), yaw: 0 };
    this.killY = -30;                       // below this, respawn (set from the model bbox)
    this._seg = new THREE.Line3();
    this._box = new THREE.Box3();
    this._v1 = new THREE.Vector3(); this._v2 = new THREE.Vector3(); this._v3 = new THREE.Vector3();
    this._m = new THREE.Matrix4();
    this.doors = [];                        // moving door leaves: Object3D with .bvh built in its own (unrotated) frame
  }

  setSpawn(pos, yaw) { this.spawn.pos.copy(pos); this.spawn.yaw = yaw; this.respawn(); }
  respawn() { this.position.copy(this.spawn.pos); this.yaw = this.spawn.yaw; this.pitch = 0; this.velocity.set(0, 0, 0); }

  look(dx, dy) {
    this.yaw -= dx;
    this.pitch = THREE.MathUtils.clamp(this.pitch - dy, -1.45, 1.45);
  }

  /** move: {x: strafe -1..1, z: forward -1..1, run: bool} */
  update(dt, move) {
    dt = Math.min(dt, 0.5);         // longer hitches (tab switch) are dropped, not simulated
    const speed = move.run ? RUN : WALK;
    const fwd = this._v3.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    const wish = new THREE.Vector3(
      fwd.x * move.z - fwd.z * move.x, 0, fwd.z * move.z + fwd.x * move.x,
    );
    if (wish.lengthSq() > 1) wish.normalize();
    wish.multiplyScalar(speed);
    const n = Math.max(1, Math.ceil(dt / MAX_SUBSTEP));
    for (let i = 0; i < n; i++) this._step(dt / n, wish);
    if (this.position.y < this.killY) this.respawn();   // fell off the world
  }

  _step(dt, wish) {
    const grounded = this.onGround;
    this.velocity.y += this.onGround ? 0 : dt * GRAVITY;
    const before = this._v1.copy(this.position);
    this.position.addScaledVector(this.velocity, dt);
    this.position.addScaledVector(wish, dt);
    const horizontalBlocked = this._resolve(dt);
    // Step-up: if a horizontal move was blocked on the ground, retry from STEP higher and let gravity settle.
    if (horizontalBlocked && (grounded || this.onGround) && wish.lengthSq() > 0) {
      const blocked = this.position.clone();
      this.position.copy(before).y += STEP;
      this.position.addScaledVector(wish, dt);
      this._resolve(dt);
      const gained = this._v2.subVectors(this.position, before).setY(0).length();
      const lost = this._v2.subVectors(blocked, before).setY(0).length();
      if (gained <= lost + 1e-4) this.position.copy(blocked);
      else this.onGround = false;   // drop onto the step
    }
  }

  // Push the capsule out of geometry. Returns true if the push had a large horizontal component (= hit a wall).
  _resolve(dt) {
    const seg = this._seg;
    seg.start.set(this.position.x, this.position.y + HEAD - RADIUS, this.position.z);
    seg.end.set(this.position.x, this.position.y - EYE + RADIUS, this.position.z);
    const box = this._box, triPoint = new THREE.Vector3(), capPoint = new THREE.Vector3();
    const push = bvh => {
      box.makeEmpty().expandByPoint(seg.start).expandByPoint(seg.end);
      box.min.addScalar(-RADIUS); box.max.addScalar(RADIUS);
      bvh.shapecast({
        intersectsBounds: b => b.intersectsBox(box),
        intersectsTriangle: tri => {
          const d = tri.closestPointToSegment(seg, triPoint, capPoint);
          if (d < RADIUS) {
            const dir = capPoint.sub(triPoint).normalize();
            seg.start.addScaledVector(dir, RADIUS - d);
            seg.end.addScaledVector(dir, RADIUS - d);
          }
        },
      });
    };
    push(this.collider.boundsTree);
    for (const d of this.doors) {   // collide in the leaf's frame (rotation/translation only, so distances hold)
      if (Math.hypot(d.position.x - this.position.x, d.position.z - this.position.z) > 3) continue;
      seg.applyMatrix4(this._m.copy(d.matrixWorld).invert()); push(d.bvh); seg.applyMatrix4(d.matrixWorld);
    }
    const newPos = this._v2.set(seg.start.x, seg.start.y - HEAD + RADIUS, seg.start.z);
    const delta = newPos.sub(this.position);
    this.onGround = delta.y > Math.abs(dt * this.velocity.y * 0.25);
    const offset = Math.max(0, delta.length() - 1e-5);
    const horizontal = Math.hypot(delta.x, delta.z);
    const dy = delta.y;
    delta.normalize().multiplyScalar(offset);
    this.position.add(delta);
    if (this.onGround) this.velocity.set(0, 0, 0);
    else { delta.normalize(); this.velocity.addScaledVector(delta, -delta.dot(this.velocity)); }
    return horizontal > 1e-4 && horizontal > Math.abs(dy);  // mostly-horizontal push = wall, not floor/slope
  }

  applyTo(camera) {
    camera.position.copy(this.position);
    camera.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
  }
}
