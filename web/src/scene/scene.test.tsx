import ReactThreeTestRenderer from '@react-three/test-renderer';
import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { BufferAttribute, Group, InstancedMesh, LineSegments, Mesh } from 'three';
import { makeHandle, seedGoal, withGame } from '../test/harness';
import { NUM_RAYS } from '../sim/types';
import { Arena } from './Arena';
import { Avatar } from './Avatar';
import { Brainling, groundPoint } from './Brainling';
import { toThree } from './coords';
import { useGame } from './GameContext';
import { BALL_COLOURS, Objects, symbolShape } from './Objects';
import { Rays, senseTargets } from './Rays';
import { World3D, type DebugHooks } from './World3D';

type Handle = Awaited<ReturnType<typeof makeHandle>>;
const render = (h: Handle, node: React.ReactNode) => ReactThreeTestRenderer.create(withGame(h, node));
const ray = (px: number, pz: number) => ({
  intersectPlane: (_p: unknown, target: { x: number; z: number }) => Object.assign(target, { x: px, z: pz }),
});
const skyRay = { intersectPlane: () => null };

describe('GameContext', () => {
  it('throws outside a provider', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(() => renderHook(() => useGame())).toThrow('useGame outside GameContext');
    err.mockRestore();
  });
});

describe('Arena', () => {
  it('lays out 400 tiles and places objects on tap in Build only', async () => {
    const h = await makeHandle();
    const r = await render(h, <Arena />);
    const ground = r.scene.findByProps({ name: 'ground' });
    expect((ground.instance as InstancedMesh).count).toBe(400);
    const [px, pz] = toThree(4.5, 6.5);
    const stop = vi.fn();
    // A drag or pinch (large pointer travel) is not a tap.
    await r.fireEvent(ground, 'onClick', { point: { x: px, z: pz }, delta: 40, stopPropagation: stop });
    expect(h.store.getState().world.objects).toHaveLength(0);
    await r.fireEvent(ground, 'onClick', { point: { x: px, z: pz }, delta: 0, stopPropagation: stop });
    expect(h.store.getState().world.objects).toMatchObject([{ kind: 'ball', x: 4.5, z: 6.5 }]);
    expect(stop).toHaveBeenCalled();
    h.game.setMode('teach');
    await r.fireEvent(ground, 'onClick', { point: { x: 0, z: 0 }, delta: 0, stopPropagation: stop });
    expect(h.store.getState().world.objects).toHaveLength(1);
    await r.unmount();
  });
});

describe('Objects', () => {
  it('renders every kind and moves balls with the frame', async () => {
    const h = await makeHandle();
    for (const [kind, x, z] of [
      ['wall', 1, 1],
      ['spooky', 3, 3],
      ['home_pad', 6, 6],
      ['ball', 12, 10],
    ] as const) {
      h.store.setState({ palette: kind });
      h.game.tapCell(x, z);
    }
    const r = await render(h, <Objects />);
    await r.advanceFrames(2, 0.016);
    const ball = r.scene.findByProps({ name: 'ball-4' }).instance as Mesh;
    expect(ball.position.y).toBeCloseTo(0.3);
    expect(ball.position.x).toBeCloseTo(toThree(12.5, 10.5)[0]);
    h.game.curr = { ...h.game.curr, holding: 4 };
    h.game.prev = { ...h.game.prev, balls: [] };
    await r.advanceFrames(1, 0.016);
    expect(ball.position.y).toBeCloseTo(0.55);
    h.game.curr = { ...h.game.curr, balls: [] };
    await r.advanceFrames(1, 0.016);
    expect(r.scene.findAll((n) => n.type === 'Mesh').length).toBeGreaterThan(5);
    await r.unmount();
  });
});

describe('Objects: properties and doors', () => {
  it('colours balls, draws pad symbols and sinks doors when they open', async () => {
    const h = await makeHandle();
    const pads = ['star', 'moon', 'heart'] as const;
    pads.forEach((symbol, i) => {
      h.store.setState({ palette: 'home_pad', padSymbol: symbol });
      h.game.tapCell(2 + i * 4, 2);
    });
    h.store.setState({ palette: 'ball', ballColour: 'blue' });
    h.game.tapCell(12, 12);
    h.store.setState({ palette: 'door' });
    h.game.tapCell(3, 15);
    const r = await render(h, <Objects />);
    await r.advanceFrames(2, 0.016);
    for (const symbol of pads) expect(r.scene.findByProps({ name: `symbol-${symbol}` })).toBeTruthy();
    // Restyling a pad redraws its symbol.
    await ReactThreeTestRenderer.act(async () => {
      h.store.setState({ palette: 'home_pad', padSymbol: 'sun' });
      h.game.tapCell(10, 2);
      await Promise.resolve();
    });
    expect(r.scene.findByProps({ name: 'symbol-sun' })).toBeTruthy();
    const ball = r.scene.findByProps({ name: 'ball-4' }).instance as Mesh;
    expect((ball.material as unknown as { color: { getHexString(): string } }).color.getHexString()).toBe(
      BALL_COLOURS.blue.slice(1),
    );
    const door = r.scene.findByProps({ name: 'door-5' }).instance as Group;
    expect(door.scale.y).toBe(1);
    // Opening: the door sinks towards the floor over a few frames, then settles.
    const world = h.store.getState().world;
    await ReactThreeTestRenderer.act(async () => {
      h.store.setState({
        world: { ...world, objects: world.objects.map((o) => (o.id === 5 ? { ...o, open: true } : o)) },
      });
      await Promise.resolve();
    });
    await r.advanceFrames(1, 0.05);
    expect(door.scale.y).toBeLessThan(1);
    expect(door.scale.y).toBeGreaterThan(0.06);
    await r.advanceFrames(40, 0.1);
    expect(door.scale.y).toBe(0.06);
    await r.unmount();
  });

  it('builds a closed outline for every symbol', () => {
    for (const symbol of ['star', 'moon', 'heart', 'sun'] as const) {
      const points = symbolShape(symbol).getPoints(8);
      expect(points.length).toBeGreaterThan(8);
      for (const p of points) expect(Math.hypot(p.x, p.y)).toBeLessThan(0.75);
    }
  });
});

describe('Brainling and Avatar', () => {
  it('animates pose, blinks, squints, thinks and celebrates', async () => {
    const h = await makeHandle();
    const r = await render(
      h,
      <>
        <Brainling />
        <Avatar />
      </>,
    );
    const root = r.scene.findByProps({ name: 'brainling' }).instance as Group;
    await r.advanceFrames(1, 0.016);
    expect(root.position.x).toBeCloseTo(toThree(10, 10)[0]);
    // Walking hop, wheel squint, thinking pupils, celebration wiggle, Try gaze.
    h.controls.press('brainling', 'forward');
    h.controls.press('avatar', 'forward');
    h.game.tick();
    h.store.setState({ wheel: true, training: true, celebrate: 1, mode: 'try' });
    await r.advanceFrames(1, 0.5);
    h.store.setState({ training: false, practicing: true });
    await r.advanceFrames(5, 0.5);
    h.store.setState({ wheel: false, training: false });
    vi.spyOn(Math, 'random').mockReturnValue(0);
    // advanceFrames never moves the r3f clock, so set it past the first blink.
    (
      root as unknown as { __r3f: { root: { getState: () => { clock: { elapsedTime: number } } } } }
    ).__r3f.root.getState().clock.elapsedTime = 10;
    await r.advanceFrames(2, 0.5);
    vi.restoreAllMocks();
    const avatar = r.scene.findByProps({ name: 'avatar' }).instance as Group;
    expect(avatar.position.x).toBeCloseTo(toThree(h.game.prev.avatar.x, 0)[0], 1);
    await r.unmount();
  });

  it('drags characters in Build mode only', async () => {
    const h = await makeHandle();
    const r = await render(h, <Brainling />);
    const node = r.scene.findByProps({ name: 'brainling' });
    const capture = vi.fn();
    const [px, pz] = toThree(6, 7);
    await r.fireEvent(node, 'onPointerMove', { ray: ray(px, pz) }); // not dragging yet
    expect(h.game.curr.brainling.x).toBe(10);
    await r.fireEvent(node, 'onPointerDown', {
      stopPropagation: vi.fn(),
      target: { setPointerCapture: capture },
      pointerId: 3,
    });
    expect(capture).toHaveBeenCalledWith(3);
    await r.fireEvent(node, 'onPointerMove', { ray: ray(px, pz) });
    expect(h.game.curr.brainling).toMatchObject({ x: 6, z: 7 });
    await r.fireEvent(node, 'onPointerMove', { ray: skyRay });
    await r.fireEvent(node, 'onPointerUp', { ray: ray(...toThree(7, 7)) });
    expect(h.game.curr.brainling.x).toBe(7);
    await r.fireEvent(node, 'onPointerUp', { ray: ray(0, 0) }); // not dragging
    h.game.setMode('teach');
    const x = h.game.curr.brainling.x;
    await r.fireEvent(node, 'onPointerDown', { stopPropagation: vi.fn(), target: null, pointerId: 1 });
    await r.fireEvent(node, 'onPointerMove', { ray: ray(0, 0) });
    expect(h.game.curr.brainling.x).toBe(x);
    expect(groundPoint({ ray: skyRay } as never)).toBeNull();
    await r.unmount();
  });
});

describe('Rays', () => {
  it('draws saliency-scaled rays only in Try with glow on', async () => {
    const h = await makeHandle();
    seedGoal(h);
    const r = await render(h, <Rays />);
    const lines = r.scene.findByProps({ name: 'rays' }).instance as LineSegments;
    await r.advanceFrames(1, 0.016);
    expect(lines.visible).toBe(false);
    await ReactThreeTestRenderer.act(async () => {
      h.game.setMode('try');
      h.game.tick();
      await Promise.resolve();
    });
    await r.advanceFrames(1, 0.016);
    expect(lines.visible).toBe(true);
    const pos = lines.geometry.getAttribute('position') as BufferAttribute;
    expect(pos.getY(0)).toBeCloseTo(0.6);
    const col = lines.geometry.getAttribute('color') as BufferAttribute;
    expect(Array.from({ length: NUM_RAYS }, (_, i) => col.getW(2 * i)).some((w) => w > 0.9)).toBe(true);
    h.game.curr = { ...h.game.curr, rays: [], saliency: [] };
    await r.advanceFrames(1, 0.016);
    await r.unmount();
  });
});

describe('Sense lines', () => {
  it('point at the nearest loose ball and the home pad, brightening with influence', async () => {
    const h = await makeHandle();
    h.store.setState({ palette: 'ball' });
    h.game.tapCell(13, 10);
    h.game.tapCell(2, 2);
    h.store.setState({ palette: 'home_pad' });
    h.game.tapCell(10, 15);
    const targets = senseTargets(h.game.curr, h.store.getState().world);
    expect(targets[0]).toMatchObject({ x: 13.5, z: 10.5 });
    expect(targets[1]).toMatchObject({ x: 10.5, z: 15.5 });
    expect(senseTargets({ ...h.game.curr, holding: 1 }, h.store.getState().world)[0]).toMatchObject({
      x: 2.5,
    });
    expect(senseTargets({ ...h.game.curr, balls: [] }, { ...h.store.getState().world, objects: [] })).toEqual(
      [null, null],
    );

    const r = await render(h, <Rays />);
    await ReactThreeTestRenderer.act(async () => {
      h.game.setMode('try');
      await Promise.resolve();
    });
    h.game.curr = { ...h.game.curr, sense: [1, 0] };
    await r.advanceFrames(1, 0.016);
    const lines = r.scene.findByProps({ name: 'senses' }).instance as LineSegments;
    expect(lines.visible).toBe(true);
    const col = lines.geometry.getAttribute('color') as BufferAttribute;
    expect(col.getW(0)).toBeCloseTo(1);
    expect(col.getW(2)).toBeCloseTo(0.45);
    h.game.curr = { ...h.game.curr, balls: [], sense: [] };
    h.store.setState({ world: { ...h.store.getState().world, objects: [] } });
    await r.advanceFrames(1, 0.016);
    const pos = lines.geometry.getAttribute('position') as BufferAttribute;
    expect(pos.getX(1)).toBeCloseTo(pos.getX(0));
    await r.unmount();
  });
});

describe('World3D', () => {
  it('ticks the game and exposes cell→screen', async () => {
    const h = await makeHandle();
    const hooks: DebugHooks = {};
    const r = await render(h, <World3D hooks={hooks} />);
    h.controls.press('brainling', 'forward');
    await r.advanceFrames(3, 0.1);
    expect(h.game.curr.brainling.x).toBeGreaterThan(10);
    const p = hooks.cellToScreen?.(10, 10);
    expect(p?.x).toEqual(expect.any(Number));
    await r.unmount();
    const r2 = await ReactThreeTestRenderer.create(withGame(h, <World3D />), { width: 400, height: 800 });
    await r2.unmount();
  });
});
