import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { AccountApi } from './account/api';
import { AccountGate } from './account/Gate';
import { App } from './App';
import { browserAudio } from './audio/sfx';
import { bootstrap } from './bootstrap';
import type { DebugHooks } from './scene/World3D';
import { createTrainerWorker } from './sim/trainerClient';
import { idbKV } from './storage/kv';
import './index.css';

const root = createRoot(document.getElementById('root') as HTMLElement);
const hooks: DebugHooks = {};

void bootstrap({
  kv: idbKV,
  makeWorker: createTrainerWorker,
  audio: browserAudio,
  dev: import.meta.env.DEV,
  uuid: () => crypto.randomUUID(),
  random: Math.random,
  reload: () => {
    window.location.reload();
  },
}).then((handle) => {
  (window as unknown as { __brainlings: unknown }).__brainlings = {
    events: () => handle.log.all(),
    pose: () => handle.game.curr.brainling,
    world: () => handle.store.getState().world,
    hooks,
  };
  root.render(
    <StrictMode>
      <AccountGate api={new AccountApi((url, init) => fetch(url, init))}>
        <App handle={handle} hooks={hooks} />
      </AccountGate>
    </StrictMode>,
  );
});
