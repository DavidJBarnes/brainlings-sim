import { describe, expect, it } from 'vitest';
import { Action } from '../sim/types';
import { Controls, attachKeyboard } from './controls';

describe('Controls', () => {
  it('maps held directions with the latest press winning', () => {
    const c = new Controls();
    expect(c.brainlingAction(false)).toBeNull();
    c.press('brainling', 'forward');
    c.press('brainling', 'left');
    expect(c.brainlingAction(false)).toBe(Action.TurnLeft);
    c.release('brainling', 'left');
    expect(c.brainlingAction(false)).toBe(Action.Forward);
    c.press('brainling', 'forward');
    c.release('brainling', 'forward');
    expect(c.brainlingAction(false)).toBe(Action.Forward); // a quick tap still counts once
    expect(c.brainlingAction(false)).toBeNull();
  });

  it('turns the grab button into grab or drop', () => {
    const c = new Controls();
    c.grab();
    expect(c.brainlingAction(false)).toBe(Action.Grab);
    c.grab();
    expect(c.brainlingAction(true)).toBe(Action.Drop);
    c.press('brainling', 'forward');
    c.grab();
    c.reset();
    expect(c.brainlingAction(false)).toBeNull();
  });

  it('handles key codes', () => {
    const c = new Controls();
    expect(c.keyDown('KeyQ', false)).toBe(false);
    expect(c.keyUp('KeyQ')).toBe(false);
    expect(c.keyDown('Space', false)).toBe(true);
    expect(c.keyDown('Space', true)).toBe(true);
    expect(c.keyUp('Space')).toBe(true);
    expect(c.brainlingAction(false)).toBe(Action.Grab);
    expect(c.brainlingAction(false)).toBeNull();
    // The avatar's W A D keys are gone with the avatar (#145).
    expect(c.keyDown('KeyW', false)).toBe(false);
    expect(c.keyDown('ArrowUp', false)).toBe(true);
    expect(c.keyDown('ArrowUp', true)).toBe(true);
    expect(c.brainlingAction(false)).toBe(Action.Forward);
    expect(c.keyUp('ArrowUp')).toBe(true);
    expect(c.brainlingAction(false)).toBeNull();
  });

  it('attaches to window keyboard events', () => {
    const c = new Controls();
    const detach = attachKeyboard(window, c);
    const down = new KeyboardEvent('keydown', { code: 'ArrowRight', cancelable: true });
    window.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyZ' }));
    expect(c.brainlingAction(false)).toBe(Action.TurnRight);
    const up = new KeyboardEvent('keyup', { code: 'ArrowRight', cancelable: true });
    window.dispatchEvent(up);
    expect(up.defaultPrevented).toBe(true);
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyZ' }));
    const input = document.createElement('input');
    document.body.append(input);
    input.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowUp', bubbles: true }));
    expect(c.brainlingAction(false)).toBeNull();
    c.press('brainling', 'left');
    window.dispatchEvent(new Event('blur'));
    expect(c.brainlingAction(false)).toBeNull();
    detach();
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowUp' }));
    expect(c.brainlingAction(false)).toBeNull();
    input.remove();
  });
});
