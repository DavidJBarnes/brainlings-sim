import ReactThreeTestRenderer from '@react-three/test-renderer';
import { act } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { makeHandle, withGame } from '../test/harness';
import { cellsBetween } from '../state/game';
import { Arena } from './Arena';
import { toThree } from './coords';

const walls = (h: Awaited<ReturnType<typeof makeHandle>>) =>
  h.store
    .getState()
    .world.objects.filter((o) => o.kind === 'wall')
    .map((o) => [Math.floor(o.x), Math.floor(o.z)])
    .sort((a, b) => (a[0] ?? 0) - (b[0] ?? 0) || (a[1] ?? 0) - (b[1] ?? 0));

describe('Cells between two points', () => {
  it('steps edge to edge, never corner to corner', () => {
    expect(cellsBetween([2, 2], [2, 2])).toEqual([]);
    expect(cellsBetween([2, 2], [5, 2])).toEqual([
      [3, 2],
      [4, 2],
      [5, 2],
    ]);
    expect(cellsBetween([5, 5], [5, 3])).toEqual([
      [5, 4],
      [5, 3],
    ]);
    const diagonal = cellsBetween([0, 0], [3, 3]);
    expect(diagonal).toHaveLength(6);
    expect(diagonal.at(-1)).toEqual([3, 3]);
    const all: [number, number][] = [[0, 0], ...diagonal];
    expect(
      all
        .slice(1)
        .every((c, i) => Math.abs(c[0] - (all[i]?.[0] ?? 0)) + Math.abs(c[1] - (all[i]?.[1] ?? 0)) === 1),
    ).toBe(true);
  });
});

describe('Drawing walls by dragging', () => {
  it('draws through empty cells, skips other things, erases when started on a wall, and logs one edit', async () => {
    const h = await makeHandle();
    h.store.setState({ palette: 'ball' });
    h.game.tapCell(4, 2);
    h.store.setState({ palette: 'wall' });
    h.game.paintStart(2, 2);
    h.game.paintTo(6, 2);
    h.game.paintEnd();
    expect(walls(h)).toEqual([
      [2, 2],
      [3, 2],
      [5, 2],
      [6, 2],
    ]);
    expect(h.store.getState().world.objects.find((o) => o.kind === 'ball')).toBeTruthy();
    const edits = h.log.all().filter((e) => e.type === 'world_edit' && e.data.op === 'paint');
    expect(edits.map((e) => e.data)).toEqual([{ op: 'paint', kind: 'wall', erase: false, count: 4 }]);
    // Starting on a wall erases walls.
    h.game.paintStart(3, 2);
    h.game.paintTo(5, 2);
    h.game.paintEnd();
    expect(walls(h)).toEqual([
      [2, 2],
      [6, 2],
    ]);
    // Without a stroke, or outside the Wall tool or Build, nothing happens; an empty stroke logs nothing.
    h.game.paintTo(9, 9);
    h.game.paintEnd();
    h.store.setState({ palette: 'ball' });
    h.game.paintStart(9, 9);
    h.game.paintTo(9, 9);
    h.store.setState({ palette: 'wall' });
    h.game.setMode('teach');
    h.game.paintStart(9, 9);
    expect(walls(h)).toHaveLength(2);
    h.game.setMode('build');
    h.game.paintStart(2, 2); // erase stroke ...
    h.game.paintTo(2, 4); // ... over empty cells: nothing more to erase
    h.game.paintEnd();
    expect(h.log.all().filter((e) => e.type === 'world_edit' && e.data.op === 'paint')).toHaveLength(3);
  });

  it('turns pointer presses and drags on the ground into taps and strokes', async () => {
    const h = await makeHandle();
    h.store.setState({ palette: 'wall' });
    const r = await ReactThreeTestRenderer.create(withGame(h, <Arena />));
    const ground = r.scene.findByProps({ name: 'ground' });
    const at = (cx: number, cz: number) => {
      const [x, z] = toThree(cx + 0.5, cz + 0.5);
      return { point: { x, z } };
    };
    const stop = vi.fn();
    const down = (id: number, cx: number, cz: number, button = 0) =>
      r.fireEvent(ground, 'onPointerDown', { ...at(cx, cz), pointerId: id, button, stopPropagation: stop });
    const move = (id: number, cx: number, cz: number) =>
      r.fireEvent(ground, 'onPointerMove', { ...at(cx, cz), pointerId: id });
    const up = (id: number, type = 'pointerup') => {
      act(() => {
        window.dispatchEvent(Object.assign(new Event(type), { pointerId: id }));
      });
    };
    // A tap places one wall (the click handler leaves the Wall tool alone).
    await down(1, 1, 1);
    await move(1, 1, 1);
    up(1);
    await r.fireEvent(ground, 'onClick', { ...at(1, 1), delta: 0, stopPropagation: stop });
    expect(walls(h)).toEqual([[1, 1]]);
    // A drag draws a line.
    await down(2, 3, 5);
    await move(2, 6, 5);
    await move(7, 9, 9); // another pointer's moves are ignored
    up(7);
    up(2);
    expect(walls(h)).toHaveLength(5);
    // A second finger cancels a stroke that hasn't drawn yet, and ends one that has.
    await down(3, 10, 10);
    await down(4, 12, 12);
    up(4);
    up(3);
    await down(5, 14, 14);
    await move(5, 15, 14);
    await down(6, 16, 16);
    await move(5, 17, 14);
    up(6);
    up(5, 'pointercancel');
    expect(walls(h)).toHaveLength(7);
    // The right button turns the view, and other tools or modes don't draw.
    await down(8, 18, 18, 2);
    await move(8, 19, 18);
    up(8);
    await ReactThreeTestRenderer.act(() => {
      h.store.setState({ palette: 'ball' });
      return Promise.resolve();
    });
    await r.fireEvent(ground, 'onClick', { ...at(0, 19), delta: 0, stopPropagation: stop });
    expect(h.store.getState().world.objects.filter((o) => o.kind === 'ball')).toHaveLength(1);
    expect(walls(h)).toHaveLength(7);
    await r.unmount();
  });
});
