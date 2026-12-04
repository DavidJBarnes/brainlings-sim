import { act, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { DEADZONE, ON_COURSE, stickAction, stickHeading } from '../input/joystick';
import { Action } from '../sim/types';
import { makeHandle, withGame } from '../test/harness';
import { Joystick, STICK_RADIUS, TAP_MS } from './Joystick';

describe('Joystick steering', () => {
  it('points the way the stick points on screen, for any camera turn', () => {
    // Camera from the near side: screen-right is +x, screen-up is +z (away from the camera).
    expect(stickHeading(1, 0, 0)).toBeCloseTo(0);
    expect(stickHeading(0, -1, 0)).toBeCloseTo(Math.PI / 2);
    // A quarter turn round: screen-right is now +z, screen-up is -x.
    expect(stickHeading(1, 0, Math.PI / 2)).toBeCloseTo(Math.PI / 2);
    expect(Math.abs(stickHeading(0, -1, Math.PI / 2))).toBeCloseTo(Math.PI);
  });

  it('turns until roughly facing the stick, then walks', () => {
    expect(stickAction(0, -1, 0, Math.PI / 2)).toBe(Action.Forward);
    expect(stickAction(0, -1, 0, Math.PI / 2 - ON_COURSE * 0.9)).toBe(Action.Forward);
    expect(stickAction(0, -1, 0, 0)).toBe(Action.TurnLeft);
    expect(stickAction(0, -1, 0, Math.PI)).toBe(Action.TurnRight);
    // Across the ±π seam it still takes the short way.
    expect(stickAction(-1, 0, 0, -Math.PI + 0.3)).toBe(Action.TurnRight);
    expect(stickAction(-1, 0, 0, Math.PI - 0.3)).toBe(Action.TurnLeft);
    expect(stickAction(1, 0, 0, 3 * Math.PI)).toBe(Action.TurnLeft);
  });
});

/** jsdom has no PointerEvent: a mouse event carrying a pointer id. */
const pointer = (
  el: Element,
  type: string,
  init: { pointerId: number; clientX: number; clientY: number },
) => {
  const e = new MouseEvent(type, { bubbles: true, clientX: init.clientX, clientY: init.clientY });
  Object.defineProperty(e, 'pointerId', { value: init.pointerId });
  act(() => {
    el.dispatchEvent(e);
  });
};
const fire = {
  pointerDown: (el: Element, i: Parameters<typeof pointer>[2]) => {
    pointer(el, 'pointerdown', i);
  },
  pointerMove: (el: Element, i: Parameters<typeof pointer>[2]) => {
    pointer(el, 'pointermove', i);
  },
  pointerUp: (el: Element, i: Parameters<typeof pointer>[2]) => {
    pointer(el, 'pointerup', i);
  },
  pointerCancel: (el: Element, i: Parameters<typeof pointer>[2]) => {
    pointer(el, 'pointercancel', i);
  },
};

describe('Joystick', () => {
  const setup = async () => {
    const h = await makeHandle();
    render(withGame(h, <Joystick />));
    const stick = screen.getByRole('application', { name: /Joystick/ });
    stick.getBoundingClientRect = () =>
      ({ left: 0, top: 0, width: STICK_RADIUS * 2, height: STICK_RADIUS * 2 }) as DOMRect;
    const at = (x: number, y: number) => ({
      pointerId: 1,
      clientX: STICK_RADIUS + x * STICK_RADIUS,
      clientY: STICK_RADIUS + y * STICK_RADIUS,
    });
    return { h, stick, at };
  };

  it('steers the Brainling while pushed, and keys win over it', async () => {
    const { h, stick, at } = await setup();
    const steer = vi.fn(() => Action.TurnLeft);
    fire.pointerDown(stick, at(0, -2)); // beyond the rim: clamped
    expect(h.controls.brainlingAction(false, steer)).toBe(Action.TurnLeft);
    expect(steer).toHaveBeenLastCalledWith(0, -1);
    fire.pointerMove(stick, { ...at(DEADZONE / 2, 0), pointerId: 9 }); // another pointer: ignored
    fire.pointerMove(stick, at(DEADZONE / 2, 0)); // inside the dead zone: resting
    expect(h.controls.brainlingAction(false, steer)).toBeNull();
    fire.pointerMove(stick, at(0.8, 0));
    h.controls.press('brainling', 'forward');
    expect(h.controls.brainlingAction(false, steer)).toBe(Action.Forward);
    h.controls.release('brainling', 'forward');
    expect(h.controls.brainlingAction(false)).toBeNull(); // no steering function: nothing
    fire.pointerDown(stick, { ...at(0, 0), pointerId: 2 }); // a second press is ignored
    fire.pointerUp(stick, at(0.8, 0));
    expect(h.controls.brainlingAction(false, steer)).toBeNull();
    h.controls.setStick({ x: 1, y: 0 });
    h.controls.reset();
    expect(h.controls.brainlingAction(false, steer)).toBeNull();
  });

  it("a quick tap grabs or drops; a long press or a cancel doesn't", async () => {
    const { h, stick, at } = await setup();
    const now = vi.spyOn(performance, 'now');
    now.mockReturnValue(1000);
    fire.pointerDown(stick, at(0, 0));
    now.mockReturnValue(1000 + TAP_MS / 2);
    fire.pointerUp(stick, at(0, 0));
    expect(h.controls.brainlingAction(false)).toBe(Action.Grab);
    fire.pointerDown(stick, at(0, 0));
    now.mockReturnValue(5000);
    fire.pointerUp(stick, at(0, 0));
    expect(h.controls.brainlingAction(true)).toBeNull();
    now.mockReturnValue(6000);
    fire.pointerDown(stick, at(0, 0));
    fire.pointerCancel(stick, at(0, 0));
    expect(h.controls.brainlingAction(true)).toBeNull();
    // Steering then letting go isn't a tap either.
    fire.pointerDown(stick, at(0, 0));
    fire.pointerMove(stick, at(0.9, 0));
    fire.pointerUp(stick, at(0.9, 0));
    expect(h.controls.brainlingAction(true)).toBeNull();
    now.mockRestore();
  });

  it('drives the Brainling in the game the way the stick points', async () => {
    const h = await makeHandle();
    h.controls.setStick({ x: 0, y: -1 }); // "away from the camera": +z; the Brainling faces +x
    const before = h.game.curr.brainling.heading;
    h.game.tick();
    expect(h.game.curr.brainling.heading).toBeGreaterThan(before); // turned left, toward +z
  });
});
