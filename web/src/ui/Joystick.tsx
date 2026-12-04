import { useRef, useState } from 'react';
import { DEADZONE } from '../input/joystick';
import { useGame } from '../scene/GameContext';

/** The stick's base radius in pixels. */
export const STICK_RADIUS = 56;
/** A press shorter than this (ms) that barely moves is a tap: grab or drop. */
export const TAP_MS = 300;

/** One thumb joystick for the Brainling: push the way to go on screen (it turns to face that way,
 *  then walks); tap to grab or drop. It captures its own pointer, so another finger elsewhere can
 *  still turn or zoom the view. */
export function Joystick() {
  const { controls } = useGame();
  const base = useRef<HTMLDivElement>(null);
  const press = useRef<{ id: number; at: number; moved: boolean } | null>(null);
  const [knob, setKnob] = useState<{ x: number; y: number }>({ x: 0, y: 0 });

  const aim = (clientX: number, clientY: number) => {
    const r = base.current?.getBoundingClientRect();
    if (!r) return;
    let x = (clientX - (r.left + r.width / 2)) / STICK_RADIUS;
    let y = (clientY - (r.top + r.height / 2)) / STICK_RADIUS;
    const len = Math.hypot(x, y);
    if (len > 1) {
      x /= len;
      y /= len;
    }
    setKnob({ x, y });
    const steering = Math.hypot(x, y) >= DEADZONE;
    if (steering && press.current) press.current.moved = true;
    controls.setStick(steering ? { x, y } : null);
  };

  const end = (id: number, cancelled: boolean) => {
    const p = press.current;
    if (!p || p.id !== id) return;
    press.current = null;
    controls.setStick(null);
    setKnob({ x: 0, y: 0 });
    if (!cancelled && !p.moved && performance.now() - p.at < TAP_MS) controls.grab();
  };

  return (
    <div
      ref={base}
      role="application"
      aria-label="Joystick: push to drive your Brainling, tap to grab or drop"
      className="pointer-events-auto relative touch-none select-none rounded-full bg-sky-900/40 shadow-inner ring-4 ring-white/70"
      style={{ width: STICK_RADIUS * 2, height: STICK_RADIUS * 2 }}
      onPointerDown={(e) => {
        if (press.current) return;
        // jsdom has no pointer capture; browsers do.
        if ('setPointerCapture' in e.currentTarget) e.currentTarget.setPointerCapture(e.pointerId);
        press.current = { id: e.pointerId, at: performance.now(), moved: false };
        aim(e.clientX, e.clientY);
      }}
      onPointerMove={(e) => {
        if (press.current?.id === e.pointerId) aim(e.clientX, e.clientY);
      }}
      onPointerUp={(e) => {
        end(e.pointerId, false);
      }}
      onPointerCancel={(e) => {
        end(e.pointerId, true);
      }}
    >
      <div
        aria-hidden
        className="absolute rounded-full bg-white shadow-lg"
        style={{
          width: STICK_RADIUS,
          height: STICK_RADIUS,
          left: STICK_RADIUS / 2 + knob.x * (STICK_RADIUS / 2),
          top: STICK_RADIUS / 2 + knob.y * (STICK_RADIUS / 2),
        }}
      />
    </div>
  );
}
