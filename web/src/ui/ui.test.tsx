import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { makeHandle, seedGoal, until, withGame } from '../test/harness';
import { exportSlot } from '../storage/brainlingFile';
import { ActionBar } from './ActionBar';
import { ControlPad } from './ControlPad';
import { downloadText } from './download';
import { Confetti, Thinking } from './Overlays';
import { ParentPanel } from './ParentPanel';
import { OLD_FILE, SlotPanel } from './SlotPanel';
import { LONG_PRESS_MS, TopBar } from './TopBar';

vi.mock('./download', () => ({ downloadText: vi.fn() }));

type Handle = Awaited<ReturnType<typeof makeHandle>>;
const mount = (h: Handle, node: React.ReactNode) => render(withGame(h, node));
const file = (text: string) => new File([text], 'x.brainling', { type: 'application/json' });

describe('TopBar', () => {
  it('switches modes and toggles glow, mute and slots', async () => {
    const h = await makeHandle();
    mount(h, <TopBar />);
    fireEvent.click(screen.getByRole('button', { name: 'Teach' }));
    expect(h.store.getState().mode).toBe('teach');
    expect(screen.getByRole('button', { name: 'Teach' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Hide brain glow' }));
    expect(h.store.getState().glow).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Show brain glow' }));
    fireEvent.click(screen.getByRole('button', { name: 'Mute' }));
    expect(h.store.getState().muted).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Sound on' }));
    act(() => {
      h.store.setState({ view: { yaw: 1, pitch: 1, zoom: 0.5 } });
    });
    fireEvent.click(screen.getByRole('button', { name: 'Reset view' }));
    expect(h.store.getState().view.zoom).toBe(1);
    fireEvent.click(screen.getByRole('button', { name: 'Brainlings' }));
    expect(h.store.getState().slotsOpen).toBe(true);
    expect(screen.queryByRole('status')).toBeNull();
    act(() => {
      h.store.setState({ saveTrouble: 'offline' });
    });
    expect(screen.getByRole('status').textContent).toBe('📡 Not saved yet: trying again…');
    act(() => {
      h.store.setState({ saveTrouble: 'refused' });
    });
    expect(screen.getByRole('status').textContent).toBe("⚠️ Something couldn't be saved");
  });

  it('opens the parent panel after a 2 s long-press only', async () => {
    const h = await makeHandle();
    vi.useFakeTimers();
    mount(h, <TopBar />);
    const logo = screen.getByTestId('logo');
    fireEvent.pointerDown(logo);
    act(() => {
      vi.advanceTimersByTime(LONG_PRESS_MS - 100);
    });
    fireEvent.pointerUp(logo);
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(h.store.getState().parentOpen).toBe(false);
    fireEvent.pointerDown(logo);
    fireEvent.pointerDown(logo);
    act(() => {
      vi.advanceTimersByTime(LONG_PRESS_MS);
    });
    expect(h.store.getState().parentOpen).toBe(true);
    fireEvent.pointerLeave(logo);
    vi.useRealTimers();
  });
});

describe('ActionBar', () => {
  it('shows the palette in Build', async () => {
    const h = await makeHandle();
    mount(h, <ActionBar />);
    fireEvent.click(screen.getByRole('button', { name: 'Spooky' }));
    expect(h.store.getState().palette).toBe('spooky');
  });

  it('shows Done while recording in Teach', async () => {
    const h = await makeHandle();
    act(() => {
      h.game.setMode('teach');
    });
    mount(h, <ActionBar />);
    expect(screen.getByRole('button', { name: 'Done' })).toHaveProperty('disabled', true);
    h.controls.press('brainling', 'forward');
    act(() => {
      h.game.tick();
    });
    expect(screen.getByTitle('Recording')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(h.store.getState().recording).toBe(false);
    await until(() => !h.store.getState().training);
  });

  it('shows only Stop during a Try, captioned for help, and nothing between Tries', async () => {
    const h = await makeHandle();
    seedGoal(h);
    act(() => {
      h.game.setMode('try');
      h.game.tick();
    });
    const { container } = mount(h, <ActionBar />);
    expect(screen.getByText('Stop')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Good job!' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Go' })).toBeNull();
    h.controls.press('brainling', 'left');
    act(() => {
      h.game.tick();
    });
    expect(screen.getByText('Stop & learn my help')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(h.store.getState().tryActive).toBe(false);
    expect(container.textContent).toBe('');
    await until(() => !h.store.getState().training);
  });
});

describe('ControlPad', () => {
  it('holds directions and grabs', async () => {
    const h = await makeHandle();
    mount(
      h,
      <>
        <ControlPad who="brainling" />
        <ControlPad who="avatar" />
      </>,
    );
    const fwd = screen.getByRole('button', { name: 'brainling forward' });
    fireEvent.pointerDown(fwd);
    expect(h.controls.brainlingAction(false)).toBe(0);
    fireEvent.pointerUp(fwd);
    expect(h.controls.brainlingAction(false)).toBeNull();
    const left = screen.getByRole('button', { name: 'avatar turn left' });
    fireEvent.pointerDown(left);
    fireEvent.pointerLeave(left);
    h.controls.avatarAction();
    fireEvent.pointerDown(left);
    fireEvent.pointerCancel(left);
    h.controls.avatarAction();
    expect(h.controls.avatarAction()).toBeNull();
    fireEvent.pointerDown(screen.getByRole('button', { name: 'grab or drop' }));
    expect(h.controls.brainlingAction(false)).toBe(3);
  });
});

describe('Overlays', () => {
  it('bursts confetti on celebrate and shows the thinking shimmer', async () => {
    const h = await makeHandle();
    vi.useFakeTimers();
    mount(
      h,
      <>
        <Confetti />
        <Thinking />
      </>,
    );
    expect(screen.queryByTestId('confetti')).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
    act(() => {
      h.store.setState({ celebrate: 1, training: true });
    });
    expect(screen.getByTestId('confetti')).toBeTruthy();
    expect(screen.getByRole('status', { name: 'Thinking' })).toBeTruthy();
    act(() => {
      vi.advanceTimersByTime(2500);
    });
    expect(screen.queryByTestId('confetti')).toBeNull();
    vi.useRealTimers();
  });
});

describe('SlotPanel', () => {
  it('creates, switches, exports and closes', async () => {
    const h = await makeHandle();
    mount(h, <SlotPanel />);
    expect(screen.queryByRole('dialog')).toBeNull();
    act(() => {
      h.store.setState({ slotsOpen: true });
    });
    const name = screen.getByLabelText('Name for slot 2');
    fireEvent.submit(name.closest('form') as HTMLFormElement); // empty name: ignored
    expect(h.store.getState().slots[1]).toBeNull();
    fireEvent.change(name, { target: { value: 'Supercalifragilistic' } });
    expect((name as HTMLInputElement).value).toBe('Supercalifra');
    fireEvent.click(screen.getAllByRole('radio', { name: '#a77bff' })[0] as HTMLElement);
    fireEvent.click(screen.getAllByRole('button', { name: 'Hatch' })[0] as HTMLElement);
    expect(h.store.getState().slots[1]).toMatchObject({ name: 'Supercalifra', color: '#a77bff' });
    expect(h.store.getState().activeSlot).toBe(1);
    fireEvent.click(screen.getByRole('button', { name: 'Play with Blip' }));
    expect(h.store.getState().activeSlot).toBe(0);
    fireEvent.click(screen.getByRole('button', { name: 'Export slot 1' }));
    expect(downloadText).toHaveBeenCalledWith(
      'Blip.brainling',
      expect.stringContaining('"format":"brainling"'),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(h.store.getState().slotsOpen).toBe(false);
  });

  it('imports into empty slots and confirms replacing', async () => {
    const h = await makeHandle();
    h.store.setState({ slotsOpen: true });
    mount(h, <SlotPanel />);
    const blip = h.store.getState().slots[0];
    if (!blip) throw new Error('missing');
    const good = exportSlot({ ...blip, name: 'Imported' });

    fireEvent.change(screen.getByLabelText('Import into slot 3'), { target: { files: [file('nope')] } });
    await screen.findByText('not a Brainling file');
    fireEvent.change(screen.getByLabelText('Import into slot 3'), { target: { files: [] } });
    fireEvent.change(screen.getByLabelText('Import into slot 3'), {
      target: { files: [file(exportSlot({ ...blip, brain: 'bad' }))] },
    });
    await waitFor(() => {
      expect(screen.getAllByText(OLD_FILE)).toHaveLength(1);
    });
    fireEvent.change(screen.getByLabelText('Import into slot 3'), { target: { files: [file(good)] } });
    await waitFor(() => {
      expect(h.store.getState().slots[2]?.name).toBe('Imported');
    });

    // Replacing an existing slot asks first.
    fireEvent.change(screen.getByLabelText('Import into slot 1'), { target: { files: [file(good)] } });
    fireEvent.click(await screen.findByRole('button', { name: 'No' }));
    expect(h.store.getState().slots[0]?.name).toBe('Blip');
    fireEvent.change(screen.getByLabelText('Import into slot 1'), { target: { files: [file(good)] } });
    fireEvent.click(await screen.findByRole('button', { name: 'Yes' }));
    expect(h.store.getState().slots[0]?.name).toBe('Imported');
    fireEvent.change(screen.getByLabelText('Import into slot 1'), {
      target: { files: [file(exportSlot({ ...blip, brain: 'bad' }))] },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Yes' }));
    await screen.findByText(OLD_FILE);
    expect(h.log.all().filter((e) => e.type === 'import')).toHaveLength(2);
  });
});

describe('ParentPanel', () => {
  it('summarizes, exports and clears the log', async () => {
    const h = await makeHandle();
    h.log.log('teach_end', 0);
    h.log.log('teach_end', 2);
    mount(h, <ParentPanel />);
    expect(screen.queryByRole('dialog')).toBeNull();
    act(() => {
      h.store.setState({ parentOpen: true });
    });
    expect(screen.getByTestId('tricks').textContent).toBe('2');
    expect(screen.getByText('Blip: 1')).toBeTruthy();
    expect(screen.getByText('Slot 2: 1')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Export log' }));
    expect(downloadText).toHaveBeenCalledWith(
      expect.stringMatching(/^brainlings-log-/),
      expect.stringContaining('teach_end'),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Clear log' }));
    expect(screen.getByTestId('tricks').textContent).toBe('0');
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(h.store.getState().parentOpen).toBe(false);
  });
});
