import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { AccountApi } from './account/api';
import { AccountGate, useAccount } from './account/Gate';
import { browserAudio } from './audio/sfx';
import type { AppHandle, Env } from './bootstrap';
import { PlayApi } from './cloud/backend';
import { Playing } from './Playing';
import { RaceApi, RaceContext } from './race/api';
import type { DebugHooks } from './scene/World3D';
import { createTrainerWorker } from './sim/trainerClient';
import './index.css';

const root = createRoot(document.getElementById('root') as HTMLElement);
const hooks: DebugHooks = {};
const fetcher = (url: string, init?: RequestInit) => fetch(url, init);

const races = new RaceApi(fetcher);

const env: Env = {
  play: new PlayApi(fetcher),
  makeWorker: createTrainerWorker,
  audio: browserAudio,
  dev: import.meta.env.DEV,
  uuid: () => crypto.randomUUID(),
  random: Math.random,
  reload: () => {
    window.location.reload();
  },
  wait: (ms) => new Promise((r) => setTimeout(r, ms)),
};

const debug = (handle: AppHandle) => {
  (window as unknown as { __brainlings: unknown }).__brainlings = {
    events: () => handle.log.all(),
    pose: () => handle.game.curr.brainling,
    world: () => handle.store.getState().world,
    slots: () =>
      handle.store
        .getState()
        .slots.map((s) => s && { name: s.name, teaches: s.teaches, lessons: s.dataset.length }),
    saved: () => handle.saved(),
    hooks,
  };
};

/** The game for the kid playing (a fresh one per kid). */
function Game() {
  const account = useAccount();
  return <Playing key={account?.profile.id} env={env} hooks={hooks} onReady={debug} />;
}

root.render(
  <StrictMode>
    <AccountGate api={new AccountApi(fetcher)}>
      <RaceContext.Provider value={races}>
        <Game />
      </RaceContext.Provider>
    </AccountGate>
  </StrictMode>,
);
