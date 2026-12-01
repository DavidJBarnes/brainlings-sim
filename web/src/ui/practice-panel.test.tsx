import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { makeHandle, withGame } from '../test/harness';
import { ActionBar } from './ActionBar';
import { ResultModal } from './ResultModal';
import { TopBar } from './TopBar';

describe('PracticePanel', () => {
  it('shows progress, the trend and start/stop', async () => {
    const h = await makeHandle();
    const start = vi.spyOn(h.game, 'startPractice').mockImplementation(() => undefined);
    const stop = vi.spyOn(h.game, 'stopPractice').mockImplementation(() => undefined);
    act(() => {
      h.store.setState({ mode: 'practice' });
    });
    render(withGame(h, <ActionBar />));
    expect(screen.getByText('Ready to practice.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '▶️ Practice more' }));
    expect(start).toHaveBeenCalled();
    act(() => {
      h.store.setState({ practicing: true });
    });
    expect(screen.getByText('Warming up on new courses…')).toBeTruthy();
    expect(screen.getByText(/Blip is practicing/)).toBeTruthy();
    act(() => {
      h.store.setState({
        practiceChunks: [
          { runs: 200, success: 0.25, traps: 0.1 },
          { runs: 200, success: 0.5, traps: 0.05 },
        ],
        slots: h.store.getState().slots.map((s, i) => (i === 0 && s ? { ...s, practiced: 1200 } : s)),
      });
    });
    expect(screen.getByLabelText('Practice runs').textContent).toBe('1,200 practice runs (+400 now)');
    expect(screen.getByText('50%')).toBeTruthy();
    expect(screen.getByRole('img', { name: 'Success over practice' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '⏸ Stop practicing' }));
    expect(stop).toHaveBeenCalled();
    act(() => {
      h.store.setState({ practicing: false, slots: [null, null, null] });
    });
    expect(screen.getByText(/Your Brainling's practice/)).toBeTruthy();
    expect(screen.getByLabelText('Practice runs').textContent).toBe('0 practice runs');
  });
});

describe('Practice entry points', () => {
  it('has a Practice mode button and an Ouch result that offers Practice', async () => {
    const h = await makeHandle();
    vi.spyOn(h.game, 'startPractice').mockImplementation(() => undefined);
    render(withGame(h, <TopBar />));
    fireEvent.click(screen.getByRole('button', { name: 'Practice' }));
    expect(h.store.getState().mode).toBe('practice');
    act(() => {
      h.game.setMode('try');
    });
    render(withGame(h, <ResultModal />));
    act(() => {
      h.store.setState({
        tryActive: false,
        result: {
          delivered: false,
          helped: false,
          autonomy: 1,
          stars: 0,
          total: 0,
          timeUp: false,
          trapped: true,
          steps: 0,
          totalSteps: 1,
        },
      });
    });
    expect(screen.getByRole('dialog', { name: 'Ouch! A trap!' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '🏋️ Practice' }));
    expect(h.store.getState().mode).toBe('practice');
  });
});
