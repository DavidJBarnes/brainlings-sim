import { clampView, type View } from './view';

const ORBIT_SPEED = 0.006;
const WHEEL_SPEED = 0.0015;

/**
 * Turns wheel, pinch, two-finger drag and right-drag into view changes.
 * One-finger / left-button input is left alone so Build taps and drags keep working.
 */
export class ViewInput {
  private readonly touches = new Map<number, { x: number; y: number }>();
  private orbit: { id: number; x: number; y: number } | null = null;

  /** Wraps view getters/setters (the store). */
  constructor(
    private readonly get: () => View,
    private readonly set: (v: View) => void,
  ) {}

  /** Mouse wheel / trackpad scroll: zoom. */
  wheel(deltaY: number): void {
    const v = this.get();
    this.set(clampView({ ...v, zoom: v.zoom * Math.exp(deltaY * WHEEL_SPEED) }));
  }

  /** Pointer down: right button starts an orbit; touches are tracked for pinch. */
  down(id: number, x: number, y: number, button: number, touch: boolean): void {
    if (button === 2) this.orbit = { id, x, y };
    else if (touch) this.touches.set(id, { x, y });
  }

  /** Pointer move: right-drag orbits; two touches pinch-zoom and orbit. */
  move(id: number, x: number, y: number): void {
    if (this.orbit?.id === id) {
      this.rotate(x - this.orbit.x, y - this.orbit.y);
      this.orbit = { id, x, y };
      return;
    }
    const before = this.touches.get(id);
    if (!before) return;
    const others = [...this.touches.entries()].filter(([k]) => k !== id);
    const other = others[0]?.[1];
    this.touches.set(id, { x, y });
    if (!other || others.length !== 1) return;
    const d0 = Math.hypot(before.x - other.x, before.y - other.y);
    const d1 = Math.hypot(x - other.x, y - other.y);
    const v = this.get();
    this.set(clampView({ ...v, zoom: d1 > 0 && d0 > 0 ? v.zoom * (d0 / d1) : v.zoom }));
    // The midpoint moves by half the finger's movement.
    this.rotate((x - before.x) / 2, (y - before.y) / 2);
  }

  /** Pointer up / cancel. */
  up(id: number): void {
    this.touches.delete(id);
    if (this.orbit?.id === id) this.orbit = null;
  }

  /** True while two fingers are down (a pinch, not a tap). */
  get pinching(): boolean {
    return this.touches.size >= 2;
  }

  /** Orbits by a screen-space delta. */
  private rotate(dx: number, dy: number): void {
    const v = this.get();
    this.set(clampView({ ...v, yaw: v.yaw - dx * ORBIT_SPEED, pitch: v.pitch + dy * ORBIT_SPEED }));
  }
}

/** Wires DOM events on the canvas element to a ViewInput; returns a detach function. */
export function attachViewInput(el: HTMLElement, input: ViewInput): () => void {
  const wheel = (e: WheelEvent) => {
    e.preventDefault();
    input.wheel(e.deltaY);
  };
  const down = (e: PointerEvent) => {
    input.down(e.pointerId, e.clientX, e.clientY, e.button, e.pointerType === 'touch');
  };
  const move = (e: PointerEvent) => {
    input.move(e.pointerId, e.clientX, e.clientY);
  };
  const up = (e: PointerEvent) => {
    input.up(e.pointerId);
  };
  const menu = (e: Event) => {
    e.preventDefault();
  };
  el.addEventListener('wheel', wheel, { passive: false });
  el.addEventListener('pointerdown', down);
  el.addEventListener('pointermove', move);
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
  el.addEventListener('contextmenu', menu);
  return () => {
    el.removeEventListener('wheel', wheel);
    el.removeEventListener('pointerdown', down);
    el.removeEventListener('pointermove', move);
    el.removeEventListener('pointerup', up);
    el.removeEventListener('pointercancel', up);
    el.removeEventListener('contextmenu', menu);
  };
}
