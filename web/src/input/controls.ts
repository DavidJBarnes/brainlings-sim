import { Action } from '../sim/types';

/** Directional input from a pad or keys. */
export type Dir = 'forward' | 'left' | 'right';

/** Which character an input drives. */
export type Who = 'brainling' | 'avatar';

const KEYMAP: Record<string, [Who, Dir]> = {
  ArrowUp: ['brainling', 'forward'],
  ArrowLeft: ['brainling', 'left'],
  ArrowRight: ['brainling', 'right'],
  KeyW: ['avatar', 'forward'],
  KeyA: ['avatar', 'left'],
  KeyD: ['avatar', 'right'],
};

const DIR_ACTION: Record<Dir, number> = {
  forward: Action.Forward,
  left: Action.TurnLeft,
  right: Action.TurnRight,
};

/** Collects keyboard and touch-pad input and turns it into per-tick actions. */
export class Controls {
  /** Held directions per character, most recent last. */
  private readonly held: Record<Who, Dir[]> = { brainling: [], avatar: [] };
  /** Directions pressed since the last tick (so quick taps are never lost). */
  private readonly tapped: Record<Who, Dir | null> = { brainling: null, avatar: null };
  private grabQueued = false;
  /** The on-screen joystick's direction (screen right, down; at least the dead zone), or null. */
  private stick: { x: number; y: number } | null = null;

  /** Presses a direction. */
  press(who: Who, dir: Dir): void {
    const list = this.held[who].filter((d) => d !== dir);
    list.push(dir);
    this.held[who] = list;
    this.tapped[who] = dir;
  }

  /** Releases a direction. */
  release(who: Who, dir: Dir): void {
    this.held[who] = this.held[who].filter((d) => d !== dir);
  }

  /** Sets (or, with null, releases) the joystick direction. */
  setStick(stick: { x: number; y: number } | null): void {
    this.stick = stick;
  }

  /** Queues the grab/drop button. */
  grab(): void {
    this.grabQueued = true;
  }

  /** Releases everything (e.g. on window blur). */
  reset(): void {
    this.held.brainling = [];
    this.held.avatar = [];
    this.tapped.brainling = null;
    this.tapped.avatar = null;
    this.grabQueued = false;
    this.stick = null;
  }

  /** Consumes this tick's Brainling action, or null when the kid gave none. Keys win over the
   *  joystick, which `steer` turns into an action (it knows the camera and the Brainling's heading). */
  brainlingAction(holding: boolean, steer?: (x: number, y: number) => number): number | null {
    if (this.grabQueued) {
      this.grabQueued = false;
      this.tapped.brainling = null;
      return holding ? Action.Drop : Action.Grab;
    }
    const key = this.take('brainling');
    if (key !== null || !this.stick || !steer) return key;
    return steer(this.stick.x, this.stick.y);
  }

  /** Consumes this tick's avatar action, or null. */
  avatarAction(): number | null {
    return this.take('avatar');
  }

  /** Returns the most recent held (or tapped) direction as an action. */
  private take(who: Who): number | null {
    const dir = this.held[who].at(-1) ?? this.tapped[who];
    this.tapped[who] = null;
    return dir ? DIR_ACTION[dir] : null;
  }

  /** Handles a keydown; returns true when the key is a game control. */
  keyDown(code: string, repeat: boolean): boolean {
    if (code === 'Space') {
      if (!repeat) this.grab();
      return true;
    }
    const m = KEYMAP[code];
    if (!m) return false;
    if (!repeat) this.press(m[0], m[1]);
    return true;
  }

  /** Handles a keyup; returns true when the key is a game control. */
  keyUp(code: string): boolean {
    const m = KEYMAP[code];
    if (!m) return code === 'Space';
    this.release(m[0], m[1]);
    return true;
  }
}

/** Wires keyboard events on `target` to `controls`; returns a detach function. */
export function attachKeyboard(target: Window, controls: Controls): () => void {
  const isTyping = (e: KeyboardEvent) => e.target instanceof HTMLInputElement;
  const down = (e: KeyboardEvent) => {
    if (isTyping(e)) return;
    if (controls.keyDown(e.code, e.repeat)) e.preventDefault();
  };
  const up = (e: KeyboardEvent) => {
    if (controls.keyUp(e.code)) e.preventDefault();
  };
  const blur = () => {
    controls.reset();
  };
  target.addEventListener('keydown', down);
  target.addEventListener('keyup', up);
  target.addEventListener('blur', blur);
  return () => {
    target.removeEventListener('keydown', down);
    target.removeEventListener('keyup', up);
    target.removeEventListener('blur', blur);
  };
}
