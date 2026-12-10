import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ProfileSchema } from '../account/api';
import { AccountContext } from '../account/Gate';
import { makeHandle, withGame } from '../test/harness';
import { SKILLS, skillStars, weakestSkill } from '../state/skills';
import { SkillsPanel } from './Skills';
import { TopBar } from './TopBar';

type Handle = Awaited<ReturnType<typeof makeHandle>>;

function setSkills(h: Handle, iq: number | undefined, levelsRecent: number[][] | undefined) {
  const s = h.store.getState().slots[0];
  if (!s) throw new Error('no slot');
  h.store.setState({ slots: [{ ...s, iq, levelsRecent }, null, null] });
}

const account = {
  profile: ProfileSchema.parse({ id: 'p1', name: 'Ava', colour: '#3fa7ff' }),
  switchPlayer: () => undefined,
  grownUp: false,
  toGrownUps: () => undefined,
};

describe('Skills (#217)', () => {
  it('turns courses completed into steady stars, and picks the skill to teach next', () => {
    // Courses completed (of 6) at each level, in the latest tests.
    expect(skillStars([[6, 4, 1, 0, 0, 0, 0, 0]])).toEqual([3, 2, 1, 0, 0, 0, 0, 0]);
    // Averaged over the latest three; older tests without the newer levels don't count against them.
    expect(
      skillStars([
        [6, 6, 6, 6, 6],
        [6, 6, 6, 6, 6, 6, 6],
        [5, 5, 5, 5, 5, 0, 3, 4],
      ]),
    ).toEqual([3, 3, 3, 3, 3, 2, 3, 2]);
    expect(skillStars([])).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
    expect(weakestSkill([3, 2, 1, 0, 0, 0, 0, 0])).toBe(3); // the easier of the weakest
    expect(weakestSkill([3, 3, 3, 3, 3, 3, 3, 3])).toBeNull();
    // The Forks hint says how to teach it: by exploring; Loops: by a steady habit.
    expect(SKILLS[6].hint).toContain('explore');
    expect(SKILLS[7].hint).toContain('same way');
  });

  it('opens from the IQ button: stars for each skill and what to teach next', async () => {
    const h = await makeHandle();
    setSkills(h, 72, [[6, 5, 4, 3, 2, 0]]);
    const name = h.store.getState().slots[0]?.name ?? '';
    render(
      <AccountContext.Provider value={account}>
        {withGame(
          h,
          <>
            <TopBar />
            <SkillsPanel />
          </>,
        )}
      </AccountContext.Provider>,
    );
    fireEvent.click(screen.getByRole('button', { name: `${name}'s IQ is 72: see skills` }));
    const panel = screen.getByRole('dialog', { name: `${name}'s skills` });
    expect(panel.textContent).toContain('IQ 72');
    expect(screen.getByLabelText('Walls: 3 of 3 stars')).toBeTruthy();
    expect(screen.getByLabelText('Boxes: 0 of 3 stars').textContent).toContain('☆☆☆');
    expect(screen.getByRole('note').textContent).toBe(
      `Next: show ${name} how to find the way out of a box! 📦`,
    );
    // Forks are taught by exploring (#223).
    expect(screen.getByLabelText('Forks: 0 of 3 stars')).toBeTruthy();
    expect(screen.getByLabelText('Loops: 0 of 3 stars')).toBeTruthy();
    // Tapping outside, or OK, closes it.
    fireEvent.click(panel);
    expect(screen.getByRole('dialog')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '👍 OK' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('cheers a Brainling with every skill, and asks for teaching before the first test', async () => {
    const h = await makeHandle();
    setSkills(h, 130, [[6, 6, 6, 6, 6, 6, 6, 6]]);
    const name = h.store.getState().slots[0]?.name ?? '';
    h.store.setState({ skillsOpen: true });
    const { unmount } = render(withGame(h, <SkillsPanel />));
    expect(screen.getByRole('note').textContent).toBe(`${name} has every skill! 🏆`);
    unmount();
    setSkills(h, undefined, undefined);
    render(withGame(h, <SkillsPanel />));
    expect(screen.getByRole('dialog').textContent).toContain('skills show up here');
    expect(screen.queryByRole('note')).toBeNull();
    // Closing from outside.
    fireEvent.click(screen.getByRole('dialog').parentElement as HTMLElement);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('shows nothing without a Brainling', async () => {
    const h = await makeHandle();
    h.store.setState({ slots: [null, null, null], skillsOpen: true });
    render(withGame(h, <SkillsPanel />));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
