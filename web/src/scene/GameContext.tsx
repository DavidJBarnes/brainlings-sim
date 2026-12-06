import type { Sfx } from '../audio/sfx';
import { createContext, useContext } from 'react';
import { useStore } from 'zustand';
import type { Controls } from '../input/controls';
import type { EventLog } from '../log/events';
import type { Game } from '../state/game';
import type { AppStore, UiState } from '../state/store';

/** What scene and UI components need: the game and its store. */
export interface GameHandle {
  /** The game controller. */
  game: Game;
  /** The UI store. */
  store: AppStore;
  /** The playtest event log. */
  log: EventLog;
  /** Keyboard and touch input. */
  controls: Controls;
  /** Erases the kid's Brainlings, courses and settings from their account, then reloads. */
  reset: () => Promise<void>;
  /** A library course's id on the server, once it's saved there (null: not saved). A new course
   *  has a device-made id until its save comes back (#168). */
  courseOnServer?: (id: string) => Promise<string | null>;
  /** Brings in the family's latest courses (#178). */
  refreshCourses?: () => Promise<boolean>;
  /** Sound player (the app's; absent in some tests). */
  sfx?: Sfx;
}

/** React context carrying the game handle. */
export const GameContext = createContext<GameHandle | null>(null);

/** Returns the game handle; throws outside a provider. */
export function useGame(): GameHandle {
  const handle = useContext(GameContext);
  if (!handle) throw new Error('useGame outside GameContext');
  return handle;
}

/** Selects a slice of UI state. */
export function useUi<T>(selector: (s: UiState) => T): T {
  return useStore(useGame().store, selector);
}
