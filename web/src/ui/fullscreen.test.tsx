import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeHandle, withGame } from '../test/harness';
import { TopBar, canFullscreen } from './TopBar';

const doc = document as unknown as { fullscreenEnabled?: boolean; fullscreenElement: Element | null };
const setFull = (el: Element | null) => {
  Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: el });
  act(() => {
    document.dispatchEvent(new Event('fullscreenchange'));
  });
};

describe('Full screen', () => {
  afterEach(() => {
    Object.defineProperty(document, 'fullscreenEnabled', { configurable: true, value: undefined });
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: null });
  });

  it('is hidden where the browser can not go full screen', async () => {
    Object.defineProperty(document, 'fullscreenEnabled', { configurable: true, value: false });
    expect(canFullscreen()).toBe(false);
    const h = await makeHandle();
    render(withGame(h, <TopBar />));
    expect(screen.queryByRole('button', { name: 'Full screen' })).toBeNull();
  });

  it('enters full screen and back, following Esc', async () => {
    Object.defineProperty(document, 'fullscreenEnabled', { configurable: true, value: true });
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: null });
    const request = vi.fn(() => Promise.resolve());
    const exit = vi.fn(() => Promise.reject(new Error('not allowed')));
    document.documentElement.requestFullscreen = request;
    document.exitFullscreen = exit;
    const h = await makeHandle();
    const { unmount } = render(withGame(h, <TopBar />));
    fireEvent.click(screen.getByRole('button', { name: 'Full screen' }));
    expect(request).toHaveBeenCalled();
    setFull(document.documentElement);
    expect(screen.getByRole('button', { name: 'Leave full screen' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Leave full screen' }));
    expect(exit).toHaveBeenCalled(); // a refusal is quietly ignored
    await act(() => Promise.resolve());
    setFull(null); // Esc
    expect(screen.getByRole('button', { name: 'Full screen' })).toBeTruthy();
    unmount();
    expect(doc.fullscreenElement).toBeNull();
  });
});
