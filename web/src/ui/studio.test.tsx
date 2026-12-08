import ReactThreeTestRenderer from '@react-three/test-renderer';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { makeHandle, withGame } from '../test/harness';
import { COLORS, DEFAULT_LOOK } from '../storage/brainlingFile';
import { Aim, Studio, StudioButton, StudioPreview } from './Studio';

vi.mock('@react-three/fiber', async (orig) => ({
  ...(await orig<typeof import('@react-three/fiber')>()),
  Canvas: () => <div data-testid="preview" />,
}));

const tap = (name: string) => {
  fireEvent.click(screen.getByRole('button', { name }));
};

describe('Brainlings Studio (#207)', () => {
  it('restyles the Brainling: each choice shows at once, Done keeps it', async () => {
    const h = await makeHandle();
    const before = h.store.getState().slots[0];
    render(
      withGame(
        h,
        <>
          <StudioButton />
          <Studio />
        </>,
      ),
    );
    expect(screen.queryByRole('dialog', { name: 'Studio' })).toBeNull();
    tap('Studio');
    expect(screen.getByTestId('preview')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Round' }).getAttribute('aria-pressed')).toBe('true');
    tap('Tall');
    tap('Wink');
    tap('Crown');
    const colour = COLORS[4];
    tap(`Colour ${colour}`);
    expect(screen.getByRole('button', { name: 'Tall' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'Round' }).getAttribute('aria-pressed')).toBe('false');
    // Nothing is saved until Done.
    expect(h.store.getState().slots[0]?.look).toBe(before?.look);
    fireEvent.change(screen.getByLabelText("Brainling's name"), { target: { value: '  Sparkle  ' } });
    tap('✅ Done');
    expect(screen.queryByRole('dialog', { name: 'Studio' })).toBeNull();
    expect(h.store.getState().slots[0]).toMatchObject({
      name: 'Sparkle',
      color: colour,
      look: { body: 'tall', eyes: 'wink', hat: 'crown' },
      brain: before?.brain,
    });
    expect(h.log.all().some((e) => e.type === 'restyle')).toBe(true);
    await h.saved();
    expect(h.env.play.calls.some(([n]) => n === 'changeBrainling')).toBe(true);
  });

  it('Cancel leaves the Brainling as it was; a blank name keeps the old one', async () => {
    const h = await makeHandle();
    const before = h.store.getState().slots[0];
    render(
      withGame(
        h,
        <>
          <StudioButton />
          <Studio />
        </>,
      ),
    );
    tap('Studio');
    tap('Party hat');
    tap('Cancel');
    expect(h.store.getState().slots[0]).toBe(before);
    tap('Studio');
    expect(screen.getByRole('button', { name: 'No hat' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.change(screen.getByLabelText("Brainling's name"), { target: { value: '   ' } });
    tap('Sleepy');
    tap('Chunky');
    tap('Happy');
    tap('Bow');
    tap('Cap');
    tap('Antenna');
    tap('Big');
    tap('✅ Done');
    expect(h.store.getState().slots[0]).toMatchObject({
      name: before?.name,
      look: { ...DEFAULT_LOOK, body: 'chunky', hat: 'antenna' },
    });
  });

  it('has no Studio button without a Brainling', async () => {
    const h = await makeHandle();
    act(() => {
      h.store.setState({ slots: [null, null, null] });
    });
    render(
      withGame(
        h,
        <>
          <StudioButton />
          <Studio />
        </>,
      ),
    );
    expect(screen.queryByRole('button', { name: 'Studio' })).toBeNull();
    act(() => {
      h.store.setState({ studioOpen: true });
    });
    expect(screen.queryByRole('dialog', { name: 'Studio' })).toBeNull();
  });

  it('spins the preview Brainling in its draft look', async () => {
    const h = await makeHandle();
    const slot = h.store.getState().slots[0];
    if (!slot) throw new Error('no slot');
    const r = await ReactThreeTestRenderer.create(
      <StudioPreview draft={{ ...slot, look: { body: 'tall', eyes: 'happy', hat: 'party' } }} />,
    );
    const root = () => r.scene.findByProps({ name: 'brainling' }).instance as { rotation: { y: number } };
    await r.advanceFrames(2, 0.1);
    const first = root().rotation.y;
    await r.advanceFrames(5, 0.1);
    expect(root().rotation.y).not.toBe(first);
    expect(r.scene.findAll((n) => n.props.name === 'hat-party')).toHaveLength(1);
    await r.unmount();
  });

  it('aims the preview camera at the Brainling', async () => {
    const r = await ReactThreeTestRenderer.create(<Aim />);
    await r.advanceFrames(1, 0.1);
    await r.unmount();
  });
});
