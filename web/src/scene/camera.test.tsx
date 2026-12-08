import ReactThreeTestRenderer from '@react-three/test-renderer';
import { useThree } from '@react-three/fiber';
import { describe, expect, it, vi } from 'vitest';
import {
  GreaterDepth,
  type Group,
  type Mesh,
  type MeshBasicMaterial,
  type MeshStandardMaterial,
} from 'three';
import { makeHandle, withGame } from '../test/harness';
import { Brainling } from './Brainling';
import { Objects } from './Objects';
import { BORDER, brainlingHidden } from './seeThrough';
import {
  DEFAULT_VIEW,
  FOLLOW_ZOOM,
  LIMITS,
  cameraPosition,
  clampView,
  damp,
  fitDistance,
  segmentHitsBox,
} from './view';
import { ViewInput, attachViewInput } from './viewInput';
import { World3D } from './World3D';

type Handle = Awaited<ReturnType<typeof makeHandle>>;

/** Puts the test renderer's camera at a fixed point. */
function Cam({ at }: { at: [number, number, number] }) {
  const camera = useThree((s) => s.camera);
  camera.position.set(...at);
  return null;
}

describe('view math', () => {
  it('clamps, frames, orbits and damps', () => {
    expect(clampView({ yaw: 7, pitch: 0, zoom: 9 })).toEqual({
      yaw: 7,
      pitch: LIMITS.pitchMin,
      zoom: LIMITS.zoomMax,
    });
    expect(clampView({ yaw: 0, pitch: 3, zoom: 0 })).toMatchObject({
      pitch: LIMITS.pitchMax,
      zoom: LIMITS.zoomMin,
    });
    expect(fitDistance(0.5)).toBeCloseTo(fitDistance(2) * 2);
    const [x, y, z] = cameraPosition(1, 2, 10, { yaw: 0, pitch: Math.PI / 2, zoom: 1 });
    expect([x, y, z].map((v) => Math.round(v * 1000) / 1000)).toEqual([1, 10, 2]);
    expect(cameraPosition(0, 0, 10, { ...DEFAULT_VIEW, yaw: Math.PI / 2 })[0]).toBeGreaterThan(5);
    expect(damp(0, 10, 0)).toBe(0);
    expect(damp(0, 10, 100)).toBeCloseTo(10);
    expect(FOLLOW_ZOOM).toBeLessThan(1);
  });

  it('tests segments against boxes', () => {
    const box = [
      [0, 0.5, 0],
      [0.5, 0.5, 0.5],
    ] as const;
    expect(segmentHitsBox([0, 0.5, -3], [0, 0.5, 3], ...box)).toBe(true);
    expect(segmentHitsBox([2, 0.5, -3], [2, 0.5, 3], ...box)).toBe(false); // parallel, outside
    expect(segmentHitsBox([0, 5, -3], [0, 5, 3], ...box)).toBe(false); // passes above
    expect(segmentHitsBox([-3, 3, -3], [3, 3, 3], ...box)).toBe(false); // slabs never overlap
    expect(segmentHitsBox([0, 0.5, -3], [0, 0.5, -1], ...box)).toBe(false); // stops short
    expect(segmentHitsBox([0, 0.5, 0], [0, 0.5, 3], ...box)).toBe(false); // starts inside
  });

  it('knows when the Brainling is hidden', () => {
    const world = {
      objects: [
        {
          id: 1,
          kind: 'wall' as const,
          x: 10.5,
          z: 8.5,
          colour: 'red' as const,
          symbol: 'star' as const,
          open: false,
        },
      ],
      brainling: { x: 10.5, z: 10, heading: 0, holding: null, last_action: 'wait' },
      avatar: { x: 3, z: 17, heading: 0 },
      next_id: 2,
      progress: 0,
    };
    // Low camera on the near side, looking through the wall at (10.5, 10).
    expect(brainlingHidden([0.5, 0.6, 8], 0.5, 0, world)).toBe(true);
    expect(brainlingHidden([0.5, 30, 8], 0.5, 0, world)).toBe(false);
    expect(brainlingHidden([0.5, 0.5, 30], 0.5, 9, { ...world, objects: [] })).toBe(true); // boundary wall
    // A closed door hides the Brainling like a wall; an open one doesn't.
    const door = {
      id: 1,
      kind: 'door' as const,
      x: 10.5,
      z: 8.5,
      colour: 'red' as const,
      symbol: 'star' as const,
      open: false,
    };
    expect(brainlingHidden([0.5, 0.6, 8], 0.5, 0, { ...world, objects: [door] })).toBe(true);
    expect(brainlingHidden([0.5, 0.6, 8], 0.5, 0, { ...world, objects: [{ ...door, open: true }] })).toBe(
      false,
    );
    expect(BORDER).toHaveLength(4);
  });
});

describe('ViewInput', () => {
  const make = () => {
    let view = DEFAULT_VIEW;
    const input = new ViewInput(
      () => view,
      (v) => {
        view = v;
      },
    );
    return { input, get: () => view };
  };

  it('zooms with the wheel and orbits with right-drag', () => {
    const { input, get } = make();
    input.wheel(-200);
    expect(get().zoom).toBeLessThan(1);
    input.down(1, 100, 100, 2, false);
    input.move(1, 150, 80);
    expect(get().yaw).toBeLessThan(0);
    expect(get().pitch).toBeLessThan(DEFAULT_VIEW.pitch);
    input.up(1);
    const before = get();
    input.move(1, 300, 300); // no longer orbiting
    input.down(2, 0, 0, 0, false); // left mouse is left alone
    input.move(2, 50, 50);
    expect(get()).toEqual(before);
  });

  it('pinches and two-finger orbits, ignoring single touches', () => {
    const { input, get } = make();
    input.down(1, 100, 100, 0, true);
    input.move(1, 120, 100);
    expect(get()).toEqual(DEFAULT_VIEW);
    expect(input.pinching).toBe(false);
    input.down(2, 200, 100, 0, true);
    expect(input.pinching).toBe(true);
    input.move(2, 300, 100); // spread: zoom in
    expect(get().zoom).toBeLessThan(1);
    input.move(2, 120, 100); // fingers together: zero distance keeps zoom
    const z = get().zoom;
    input.move(1, 120, 100);
    expect(get().zoom).toBe(z);
    input.down(3, 0, 0, 0, true); // a third finger stops gestures
    input.move(1, 500, 500);
    input.up(3);
    input.up(2);
    input.up(1);
    expect(input.pinching).toBe(false);
  });

  it('attaches to a DOM element', () => {
    const el = document.createElement('div');
    const [wheel, down, move, up] = [vi.fn(), vi.fn(), vi.fn(), vi.fn()];
    const input = { wheel, down, move, up } as unknown as ViewInput;
    const detach = attachViewInput(el, input);
    const ev = (type: string, props: Record<string, unknown>) => {
      const e = new Event(type, { cancelable: true });
      for (const [k, v] of Object.entries(props)) Object.defineProperty(e, k, { value: v });
      el.dispatchEvent(e);
      return e;
    };
    expect(ev('wheel', { deltaY: 5 }).defaultPrevented).toBe(true);
    ev('pointerdown', { pointerId: 1, clientX: 1, clientY: 2, button: 2, pointerType: 'mouse' });
    ev('pointermove', { pointerId: 1, clientX: 3, clientY: 4 });
    ev('pointerup', { pointerId: 1 });
    ev('pointercancel', { pointerId: 1 });
    expect(ev('contextmenu', {}).defaultPrevented).toBe(true);
    expect(wheel).toHaveBeenCalledWith(5);
    expect(down).toHaveBeenCalledWith(1, 1, 2, 2, false);
    expect(move).toHaveBeenCalledWith(1, 3, 4);
    expect(up).toHaveBeenCalledTimes(2);
    detach();
    ev('wheel', { deltaY: 1 });
    expect(wheel).toHaveBeenCalledTimes(1);
  });
});

describe('camera rig and see-through', () => {
  const wallInFront = (h: Handle) => {
    h.store.setState({ palette: 'wall' });
    h.game.tapCell(10, 8);
    h.game.moveBody('brainling', 10.5, 10, true);
  };

  it('keeps a wall that hides the Brainling solid and shows its silhouette through it (#173)', async () => {
    const h = await makeHandle();
    wallInFront(h);
    // Camera low on the near side, looking at the Brainling through the wall.
    const r = await ReactThreeTestRenderer.create(
      withGame(
        h,
        <>
          <Cam at={[0.5, 0.6, 3]} />
          <Objects />
          <Brainling />
        </>,
      ),
    );
    await r.advanceFrames(10, 0.5);
    const wall = r.scene.findAll((n) => n.type === 'Mesh')[0]?.instance as Mesh;
    const mat = wall.material as MeshStandardMaterial;
    expect(mat.transparent).toBe(false);
    const xray = r.scene.findByProps({ name: 'xray' }).instance as Group;
    expect(xray.visible).toBe(true);
    // Brainling-shaped, and drawn only where something is in front of it.
    const parts = xray.children as Mesh[];
    expect(parts).toHaveLength(2);
    expect((parts[0]?.material as MeshBasicMaterial).depthFunc).toBe(GreaterDepth);
    await r.unmount();

    const r2 = await ReactThreeTestRenderer.create(
      withGame(
        h,
        <>
          <Cam at={[0.5, 40, 3]} />
          <Objects />
        </>,
      ),
    );
    await r2.advanceFrames(10, 0.5);
    const mat2 = (r2.scene.findAll((n) => n.type === 'Mesh')[0]?.instance as Mesh)
      .material as MeshStandardMaterial;
    expect(mat2.transparent).toBe(false);
    await r2.unmount();
  });

  it('follows the Brainling in Teach and frames the arena in Build', async () => {
    const h = await makeHandle();
    h.game.moveBody('brainling', 4, 4, true);
    let camera: { position: { x: number; y: number; z: number } } | null = null;
    let canvas: HTMLElement | null = null;
    function Grab() {
      camera = useThree((s) => s.camera);
      canvas = useThree((s) => s.gl.domElement);
      return null;
    }
    const r = await ReactThreeTestRenderer.create(
      withGame(
        h,
        <>
          <World3D />
          <Grab />
        </>,
      ),
    );
    await r.advanceFrames(1, 0.016);
    const pos = () => ({
      ...(camera as unknown as { position: { x: number; y: number; z: number } }).position,
    });
    expect(pos().x).toBeCloseTo(0, 3);
    await ReactThreeTestRenderer.act(async () => {
      h.game.setMode('teach');
      await Promise.resolve();
    });
    await r.advanceFrames(30, 0.5);
    expect(pos().x).toBeLessThan(-4); // panned toward the Brainling (sim x ≈ 4)
    // Scrolling on the canvas zooms in (through the store).
    const wheel = new Event('wheel', { cancelable: true });
    Object.defineProperty(wheel, 'deltaY', { value: -2000 });
    (canvas as unknown as HTMLElement).dispatchEvent(wheel);
    expect(h.store.getState().view.zoom).toBeCloseTo(LIMITS.zoomMin);
    await r.advanceFrames(30, 0.5);
    expect(pos().y).toBeLessThan(fitDistance(1) * FOLLOW_ZOOM);
    await r.unmount();
  });
});
