import { act, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makeHandle, withGame } from '../test/harness';
import { ResultModal } from './ResultModal';
import { TopBar } from './TopBar';

describe('Modes and the trap result', () => {
  it('has Build, Teach and Try (no Train), and an Ouch result that suggests teaching', async () => {
    const h = await makeHandle();
    render(withGame(h, <TopBar />));
    const modes = screen.getByRole('navigation', { name: 'Modes' });
    expect(Array.from(modes.querySelectorAll('button')).map((b) => b.getAttribute('aria-label'))).toEqual([
      'Build',
      'Teach',
      'Try',
    ]);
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
    expect(screen.getByRole('dialog', { name: 'Ouch! A trap!' }).textContent).toContain(
      'Teach it to steer clear',
    );
    expect(screen.queryByRole('button', { name: '🏋️ Train' })).toBeNull();
  });
});
