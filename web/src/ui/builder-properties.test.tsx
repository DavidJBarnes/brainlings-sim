import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makeHandle, withGame } from '../test/harness';
import { ActionBar } from './ActionBar';

describe('Build palette: colours, symbols and doors', () => {
  it('offers ball colours and home symbols for the selected tool', async () => {
    const h = await makeHandle();
    render(withGame(h, <ActionBar />));
    // Ball is selected by default: its colours show, symbols don't.
    expect(screen.getByRole('group', { name: 'Ball colour' })).toBeTruthy();
    expect(screen.queryByRole('group', { name: 'Home symbol' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Blue ball' }));
    expect(h.store.getState().ballColour).toBe('blue');
    expect(screen.getByRole('button', { name: 'Blue ball' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'Ball' }).textContent).toContain('🔵');
    fireEvent.click(screen.getByRole('button', { name: 'Home' }));
    expect(screen.queryByRole('group', { name: 'Ball colour' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Moon home' }));
    expect(h.store.getState().padSymbol).toBe('moon');
    fireEvent.click(screen.getByRole('button', { name: 'Door' }));
    expect(h.store.getState().palette).toBe('door');
    expect(screen.queryByRole('group', { name: 'Home symbol' })).toBeNull();
    // An unknown colour still shows a ball.
    act(() => {
      h.store.setState({ palette: 'ball', ballColour: 'purple' as never });
    });
    expect(screen.getByRole('button', { name: 'Ball' }).textContent).toContain('🔴');
  });

  it('places coloured balls, symbol pads and doors; tapping restyles or removes', async () => {
    const h = await makeHandle();
    const { game, store } = h;
    const at = (x: number, z: number) =>
      store.getState().world.objects.find((o) => Math.floor(o.x) === x && Math.floor(o.z) === z);
    store.setState({ palette: 'ball', ballColour: 'green' });
    game.tapCell(2, 2);
    expect(at(2, 2)).toMatchObject({ kind: 'ball', colour: 'green' });
    // Another colour selected: tapping recolours.
    store.setState({ ballColour: 'yellow' });
    game.tapCell(2, 2);
    expect(at(2, 2)).toMatchObject({ kind: 'ball', colour: 'yellow' });
    expect(store.getState().layout).toContain('"colour":"yellow"');
    // Same colour: tapping removes.
    game.tapCell(2, 2);
    expect(at(2, 2)).toBeUndefined();

    store.setState({ palette: 'home_pad', padSymbol: 'heart' });
    game.tapCell(5, 5);
    expect(at(5, 5)).toMatchObject({ kind: 'home_pad', symbol: 'heart' });
    store.setState({ padSymbol: 'sun' });
    game.tapCell(5, 5);
    expect(at(5, 5)).toMatchObject({ symbol: 'sun' });
    game.tapCell(5, 5);
    expect(at(5, 5)).toBeUndefined();

    // A different tool over a ball removes it, whatever the colour.
    store.setState({ palette: 'ball', ballColour: 'red' });
    game.tapCell(7, 7);
    store.setState({ palette: 'wall' });
    game.tapCell(7, 7);
    expect(at(7, 7)).toBeUndefined();

    store.setState({ palette: 'door' });
    game.tapCell(14, 3);
    expect(at(14, 3)).toMatchObject({ kind: 'door', open: false });
    const ops = h.log
      .all()
      .filter((e) => e.type === 'world_edit')
      .map((e) => (e.data as { op: string }).op);
    expect(ops).toEqual([
      'place',
      'restyle',
      'remove',
      'place',
      'restyle',
      'remove',
      'place',
      'remove',
      'place',
    ]);
  });
});
