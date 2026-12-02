import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  retries: process.env.CI ? 1 : 0,
  use: { baseURL: 'http://localhost:4173', trace: 'retain-on-failure' },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        launchOptions: { args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] },
      },
    },
  ],
  // The real stack: the Rust server serves the built game and the API, with the test mailer so
  // tests can read sign-in links. It needs a Postgres at DATABASE_URL (CI: a service container;
  // locally e.g. `docker run -p 55432:5432 ... postgres:16-alpine`).
  webServer: {
    command: 'cargo run --release --manifest-path ../server/Cargo.toml',
    url: 'http://localhost:4173/api/health',
    env: {
      PORT: '4173',
      WEB_DIR: 'dist',
      MAILER: 'capture',
      PUBLIC_URL: 'http://localhost:4173',
      DATABASE_URL: process.env.DATABASE_URL ?? 'postgres://brainlings:brainlings@localhost:55432/brainlings',
    },
    reuseExistingServer: !process.env.CI,
    timeout: 600_000,
  },
});
