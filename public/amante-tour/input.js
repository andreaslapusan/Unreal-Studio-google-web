// Keyboard + mouse (PointerLock, drag fallback) and touch (left joystick to walk, right side drag to look).
const KEYS = {
  forward: ['KeyW', 'ArrowUp'], back: ['KeyS', 'ArrowDown'],
  left: ['KeyA', 'ArrowLeft'], right: ['KeyD', 'ArrowRight'], run: ['ShiftLeft', 'ShiftRight'],
};
const MOUSE_SENS = 0.0022, TOUCH_SENS = 0.005, STICK_R = 50;
const TAP_PX = 12, TAP_MS = 350;   // event timestamps, so a janky frame between down and up does not void the tap. A press that moves less than this, this briefly = tap-to-walk, not drag-look

export class Input {
  constructor(canvas, stick, knob) {
    this.canvas = canvas; this.stick = stick; this.knob = knob;
    this.down = new Set();
    this.lookDelta = { x: 0, y: 0 };
    this.stickVec = { x: 0, y: 0 };
    this.touch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
    this.onPause = () => {};
    this.onTap = () => {};   // (clientX, clientY) of a tap/click on the 3D view (HUD buttons are other elements)
    this._taps = new Map();
    this._stickId = null; this._lookId = null; this._last = null; this._drag = false;

    addEventListener('keydown', e => { this.down.add(e.code); if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault(); });
    addEventListener('keyup', e => this.down.delete(e.code));
    addEventListener('blur', () => this.down.clear());

    document.addEventListener('pointerlockchange', () => {
      if (!document.pointerLockElement && this._wasLocked) this.onPause();
      this._wasLocked = !!document.pointerLockElement;
    });
    document.addEventListener('mousemove', e => {
      if (this._mouseTap) this._mouseTap.moved += Math.abs(e.movementX) + Math.abs(e.movementY);
      if (document.pointerLockElement === canvas || this._drag) {
        this.lookDelta.x += e.movementX * MOUSE_SENS;
        this.lookDelta.y += e.movementY * MOUSE_SENS;
      }
    });
    // Drag-to-look fallback when PointerLock is refused (iframes, some browsers)
    canvas.addEventListener('mousedown', e => {
      if (e.button === 0) this._mouseTap = { x: e.clientX, y: e.clientY, t: e.timeStamp, moved: 0, locked: !!document.pointerLockElement };
      if (!document.pointerLockElement) { this._drag = true; this.lock(); }
    });
    addEventListener('mouseup', e => {
      this._drag = false;
      const m = this._mouseTap; this._mouseTap = null;
      // pointer locked: the cursor is hidden, the crosshair is the screen centre
      if (m && e.button === 0 && m.moved < TAP_PX && e.timeStamp - m.t < TAP_MS)
        m.locked ? this.onTap(innerWidth / 2, innerHeight / 2) : this.onTap(m.x, m.y);
    });

    canvas.addEventListener('touchstart', e => this._touchStart(e), { passive: false });
    canvas.addEventListener('touchmove', e => this._touchMove(e), { passive: false });
    canvas.addEventListener('touchend', e => this._touchEnd(e));
    canvas.addEventListener('touchcancel', e => this._touchEnd(e));
    // iOS Safari ignores user-scalable=no: block pinch-zoom of the page while walking
    if (this.touch) for (const ev of ['gesturestart', 'gesturechange']) document.addEventListener(ev, e => e.preventDefault(), { passive: false });
  }

  lock() {
    if (this.touch || document.pointerLockElement) return;
    try { const p = this.canvas.requestPointerLock(); if (p && p.catch) p.catch(() => {}); } catch { /* drag fallback stays */ }
  }

  _stickHome() { const r = this.stick.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }   // stick is untransformed between touches

  _touchStart(e) {
    e.preventDefault();
    for (const t of e.changedTouches) {
      this._taps.set(t.identifier, { x: t.clientX, y: t.clientY, t: e.timeStamp });
      if (t.clientX < innerWidth * 0.45 && this._stickId === null) {
        // floating stick: it jumps under the thumb wherever it lands on the left side (a touch far from the fixed ring was a full-speed jolt)
        this._stickId = t.identifier; this._origin = { x: t.clientX, y: t.clientY };
        const c = this._stickHome(); this.stick.style.transform = `translate(${t.clientX - c.x}px, ${t.clientY - c.y}px)`; this._moveStick(t);
      }
      else if (this._lookId === null) { this._lookId = t.identifier; this._last = { x: t.clientX, y: t.clientY }; }
    }
  }
  _touchMove(e) {
    e.preventDefault();
    for (const t of e.changedTouches) {
      if (t.identifier === this._stickId) this._moveStick(t);
      if (t.identifier === this._lookId) {
        this.lookDelta.x += (t.clientX - this._last.x) * TOUCH_SENS;
        this.lookDelta.y += (t.clientY - this._last.y) * TOUCH_SENS;
        this._last = { x: t.clientX, y: t.clientY };
      }
    }
  }
  _touchEnd(e) {
    for (const t of e.changedTouches) {
      const s = this._taps.get(t.identifier); this._taps.delete(t.identifier);
      if (s && e.type === 'touchend' && Math.hypot(t.clientX - s.x, t.clientY - s.y) < TAP_PX && e.timeStamp - s.t < TAP_MS) this.onTap(t.clientX, t.clientY);
      if (t.identifier === this._stickId) { this._stickId = null; this.stickVec = { x: 0, y: 0 }; this.knob.style.transform = ''; this.stick.style.transform = ''; }
      if (t.identifier === this._lookId) this._lookId = null;
    }
  }
  _moveStick(t) {
    const c = this._origin;
    let dx = t.clientX - c.x, dy = t.clientY - c.y;
    const len = Math.hypot(dx, dy);
    if (len > STICK_R) { dx *= STICK_R / len; dy *= STICK_R / len; }
    this.knob.style.transform = `translate(${dx}px, ${dy}px)`;
    this.stickVec = { x: dx / STICK_R, y: dy / STICK_R };
  }

  consumeLook() { const d = this.lookDelta; this.lookDelta = { x: 0, y: 0 }; return d; }

  move() {
    const has = k => KEYS[k].some(c => this.down.has(c));
    let x = (has('right') ? 1 : 0) - (has('left') ? 1 : 0);
    let z = (has('forward') ? 1 : 0) - (has('back') ? 1 : 0);
    if (this._stickId !== null) { x = this.stickVec.x; z = -this.stickVec.y; }
    const stickRun = Math.hypot(this.stickVec.x, this.stickVec.y) > 0.95;
    return { x, z, run: has('run') || stickRun, manual: Math.hypot(x, z) > 0.15 };
  }
}
