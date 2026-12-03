# Brainlings POC: the teach-a-trick loop

This POC tests one hypothesis: **a 7–12 year old can teach a Brainling a trick in under a minute, and then wants to teach it another one.**

The loop:

1. **Build**: place walls, balls, home pads (up to 3) and spooky blocks in a 20 × 20 arena. In the simulation, balls carry a colour (red, blue, green or yellow) and home pads a symbol (star, moon, heart or sun), so goals can name them; old courses load as red balls and star pads. The simulation also has doors (up to 6): solid and seen as walls while closed, passable once a goal rule opens them. In Build, picking 🔴 Ball shows four colours and 🏠 Home four symbols; tapping a placed ball or pad with a different colour or symbol selected restyles it, and tapping it again removes it. 🚪 Door places a teal door, which sinks into the floor when it opens.

   **Goals** are set per course as ordered rules, "when ⟨conditions⟩, then ⟨effect⟩": for example "when a red ball is on the star pad, open the door", then "when a blue ball is on the moon pad, the course is complete". Conditions name objects by colour and symbol, never by position, so a goal means the same on any layout. Rules fire once each, in order, while playing (never while building). A course without a goal uses the default, "a red ball on the star pad completes it", which is the original fetch. The goal is stored in the course and shown as a chip under the logo (for example 🎯 🔵→🌙 🏆); during a Try, done steps get a ✅. A Try succeeds when the goal is complete (_Goal reached!_), and doors open as their steps are done. When time runs out on a goal with several steps, the result says how many were done. If the course lacks what its goal needs (for example, the default red-ball-on-star goal on a course with only a blue ball), 🚀 Try asks you to set a goal first.

   **🗺️ Courses:** the library in the top bar saves the current course (layout and goal) under a name, and loads, renames or deletes saved ones; loading makes it the current course in Build. Two starter courses are always there: _Fetch_, and an _Escape room_ (bring the red ball to the star to open the door, then the blue ball to the moon).

   **🎯 Set goal:** in Build, press 🎯 and drive the Brainling through the task once (it switches to Teach). Doors open as you go, so you can finish an escape room. Press ✅ _That's the goal!_ and the goal appears in plain words, e.g. "Step 1: 🔴 Red ball on the ⭐ Star home → 🚪 opens door 1. Step 2: 🔵 Blue ball on the 🌙 Moon home → 🏆 You win!". Remove a step with 🗑️, pick _another door_ or _no door_ (joins the step with the next), _Show it again_, or ✅ _Save goal_. The demonstration also counts as a Teach lesson.

   **Recording a goal:** the simulation can record a goal from one demonstration. It watches the world, not the path: each time a ball comes to rest on a drop point, "a ⟨colour⟩ ball on the ⟨symbol⟩ pad" becomes a step, and at the end the steps still true are proposed in the order they last became true. Steps without a door between them are grouped into one rule, so two balls on two pads is a single rule. In an escape room the kid could not finish the demonstration with the door shut, so when a step happens the recorder opens the nearest closed door on the edge of that step's room, and the step becomes "… then open that door". When recording stops, the course goes back to how it was built.

2. **Teach**: drive the Brainling to show it a trick. Recording starts on your first Brainling input and stops on ✅ Done, which also trains. Each demo starts from a slightly shuffled copy of your Build layout (the same jitter as Try), so a few demos cover a few different starting positions. Idle ticks between your last input and Done are dropped so the Brainling doesn't learn to sit still at the end.
3. **Think**: the Brainling's neural network (299 → 48 → 48 → 6, Adam at learning rate 1e-3) trains in a Web Worker for up to 1.5 s.
   3½. ~~🏋️ Train~~: removed (#112). Training happens where the kid can see it: in Teach, and by taking the wheel and saying Good job in Try. The simulation still has a trial-and-error practice engine (course sets, shake-ups, lessons mixed in) behind the Phase 2 benchmarks, but the game no longer trains out of sight.
4. **Try**: the Brainling performs on its own in a slightly shuffled arena. Entering 🚀 Try starts a Try, and during it the bottom bar shows only ⏹ **Stop**. A countdown ring beside Stop shows the time left: 60 s by default, saved with the course. It turns amber, then red and pulsing, near the end, and ticks softly in the last 5 s. The clock pauses (⏸) while you have the wheel. A Try ends when the time runs out (_Time's up!_) or one second after a ball lands on a home pad. Touching a spooky block is a trap: it ends the Try with _Ouch! A trap!_
   Every Try ends in a small modal that holds all the next steps, each with one big button and small links:
   - **Trick completed!** (solo, ⭐⭐⭐): the big button is **⭐ Good job! Try again**. It praises the Try, waits while the Brainling learns (🧠 Learning…), then starts the next Try with the updated brain. The small links are _Try again without praising_ and _Teach more_.
   - **Trick completed!** with your help (⭐⭐ when the Brainling made at least half the moves, ⭐ otherwise), **Thanks for helping!** (you helped, no delivery), or **Not quite yet** (no help, no delivery): the big button is **▶️ Try again**, and the link is _Teach more_.
   - Stars add up per Brainling and are shown in the slot panel.
5. **Take the wheel**: any Brainling input during a Try overrides it. Those frames become corrections with 3× weight, and the Brainling learns from them when the Try ends. The Stop caption changes to _Stop & learn my help_. Control returns after 1.5 s with no input.
6. **⭐ Good job!**: only offered in the modal after a solo trick. It turns the Brainling's own moves in that Try into training data. Tries with help are learned from your corrections instead, so they are never praised; praising them would reward the mistake you stepped in to fix.

There are no levels or predefined tasks. The kid's demonstrations define the trick.

## Screenshots

| Build                                            | Teach (recording)                          |
| ------------------------------------------------ | ------------------------------------------ |
| ![Build mode](docs/screenshots/build.png)        | ![Teach mode](docs/screenshots/teach.png)  |
| **Try with brain glow**                          | **Brainling slots**                        |
| ![Try mode](docs/screenshots/try-brain-glow.png) | ![Slot picker](docs/screenshots/slots.png) |

On a tablet (iPad portrait), open the **🎮 Show controls** footer; its pads drive the avatar (left) and the Brainling (right):

<img src="docs/screenshots/ipad.png" alt="iPad portrait" width="360">

## Backend

The `server/` crate is the Brainlings backend (Phase 3, epic #100): a Rust (axum + Postgres) server that serves the web app and the API, and runs the same simulation crate as the tablets, so anything it decides matches what a tablet would compute. It reads `DATABASE_URL`, `PORT` (8080), `WEB_DIR` (`web/dist`) and `PUBLIC_URL` (the site's address; the only place the domain lives) from the environment, and applies database migrations (`server/migrations/`) on start. `GET /api/health` reports the database and the simulation's brain input size.

**Database** (`server/migrations/0002_schema.sql`, #103): typed columns throughout, no JSON. A **family** is one parent's email; its **profiles** are the kids (a name, a colour, a hashed picture code; no email or password). A profile owns **brainlings** (name, colour, stars, lessons taught, training runs, and the brain's weights as one binary `bytea`) with their **lesson_samples** (one row per sample: action, weight, observation as `real[]`), and **courses** (name, Try length, start poses) with their **course_objects** (the simulation's object id, kind, position, colour, symbol, open) and goal as **goal_rules** (in order: open a door or complete) and **goal_conditions** (ball colour on pad symbol). A course with no rules uses the default goal. Deleting a family deletes everything in it. `server/src/store.rs` converts between these rows and the simulation's types, and tests check courses and Brainlings come back exactly as saved.

**Sign-in** (#104): a parent requests a one-time link (`POST /api/auth/request {email}`, 5 per hour per email, valid 15 minutes). The link opens the web app's `/sign-in?token=…` page, which confirms with `POST /api/auth/verify {token}` (a page rather than a direct link, so email scanners can't use the link up). That signs the device in to the family (an HttpOnly `bl_device` cookie for 400 days; the family is created on first sign-in). On a signed-in device the parent manages kids (`POST /api/profiles {name, colour, picture_code}`, `PATCH`/`DELETE /api/profiles/{id}`), a kid picks their profile with their 3-picture code (`POST /api/profiles/{id}/unlock`, which sets `bl_kid` for that device only) and stops with `POST /api/profiles/lock`; `GET /api/family` and `GET /api/me` say who is here; `POST /api/auth/sign-out` signs the device out. Only hashes of tokens and picture codes are stored. `MAILER=log` (default) writes sign-in links to the server log for local development; `MAILER=capture` keeps them for tests and `GET /api/dev/mail?to=`; Amazon SES comes with #106.

**Play API** (#105): everything a kid plays with lives in their account, scoped to the kid playing on this device (both cookies; anything else is 401, and another kid's rows are 404). Brainlings: `GET`/`POST /api/brainlings`, `GET`/`PATCH`/`DELETE /api/brainlings/{id}` (brain and lessons in the simulation's base64 formats, checked by the simulation on the way in); lessons are appended with `POST /api/brainlings/{id}/lessons` (so a lesson uploads only what's new) or replaced with `PUT`, and kept to the newest 20,000, dropping old demonstrations before corrections. Courses: `GET`/`POST /api/courses`, `GET`/`PUT`/`DELETE /api/courses/{id}` (saved as built: nothing held, goal progress reset). What the kid is in the middle of: `GET /api/current` (settings and the course on the arena), `PUT /api/current/settings {muted, glow, pads, active_brainling}`, `PUT /api/current/course` (kept out of the library).

**Privacy** (#107): the players are children, so Brainlings keeps only the parent's email, each kid's nickname and colour, a hashed picture code, and what kids make in the game (inventory and checklist in epic #100). The plain-language page is `web/public/privacy.html`, served at `/privacy.html` and linked from sign-in and the grown-ups area. In the grown-ups area a parent can download everything (`GET /api/family/export`, JSON) or permanently delete the family (`POST /api/family/delete {email}`, which must match the family's email); deletion removes every row for the family, including sign-in links sent to that email, and backups expire within 14 days. Production logs hold no personal data, and container logs rotate.

**Cloud saves** (#119): nothing about the game is kept on the device. Once a kid picks their profile the game loads their Brainlings, courses, the course on the arena and settings from the play API, and saves every change as it happens (`web/src/cloud/saver.ts` watches the store and sends the smallest request: a lesson appends only its new samples). Saves go one at a time, in order; while the connection is down the top bar says "Not saved yet: trying again…" and the saver keeps retrying (backing off to 15 s), so nothing is lost while the page is open. There is no offline play. The playtest log stays in memory for the grown-ups' panel. "Reset everything" erases the kid's Brainlings, courses and settings from their account.

**Signing in, in the game** (#110): the game sits behind the family sign-in. A parent enters their email and opens the link (a page that asks "Sign in on this device?"); then "Who's playing?" shows the family's kids as tiles, and a kid taps theirs and enters their 3-picture code. "Grown-ups" (a plain button; a family with no players sees "➕ Add a player") adds, renames, recodes or removes kids, and signs the device out. **Kids' tablets** (#130) never need the parent's email: after adding a kid, Grown-ups shows a QR code and a short one-time code (`POST /api/pairings`, 10 minutes, stored hashed, wrong guesses throttled site-wide); the tablet scans it (opening `/pair?code=…`) or types it ("Enter a family code"), and joins as a kid's device (`POST /api/pairings/claim`) straight into that kid's game, or "Who's playing?" for a shared tablet. Kids' devices get 403 from every grown-up endpoint and never see the parent's email. "▶️ Play now" (`POST /api/profiles/{id}/play`) lets a parent play as a kid on their own device, with no picture code. The top bar's coloured initial switches player. For local development run the server (`docker compose up`, or `cargo run` in `server/` with a Postgres) and `pnpm dev`; Vite forwards `/api` to `localhost:8080`, and with `MAILER=log` the sign-in link appears in the server log. Playwright runs against the real stack: it starts the Rust server (release build) with `MAILER=capture` on port 4173 and needs a Postgres at `DATABASE_URL` (default `postgres://brainlings:brainlings@localhost:55432/brainlings`); each test signs a new family in through the captured link.

Run everything locally with Docker: `docker compose up --build`, then open http://localhost:8080. The one `Dockerfile` builds the simulation to WebAssembly, the web app, and the server. Server tests need a Postgres: `docker run -d -p 55432:5432 -e POSTGRES_USER=brainlings -e POSTGRES_PASSWORD=brainlings -e POSTGRES_DB=brainlings postgres:16-alpine`, then `DATABASE_URL=postgres://brainlings:brainlings@localhost:55432/brainlings cargo test --manifest-path server/Cargo.toml`.

## Layout

| Path   | What                                                                                                                             |
| ------ | -------------------------------------------------------------------------------------------------------------------------------- |
| `sim/` | Rust crate compiled to WASM (`wasm-bindgen`) and native for tests: world, sensors, MLP + Adam, trainer, saliency, serialization. |
| `web/` | React + TypeScript + Vite + Tailwind + `@react-three/fiber` app, zustand store, cloud saves (`src/cloud`), training worker.      |

The simulation is deterministic: 10 ticks/s, seeded PCG32, `libm` math. A native test and a `wasm-bindgen-test` check that the same seed and inputs produce the same 1,000-tick trajectory hash.

## Develop

Prerequisites: Rust stable with the `wasm32-unknown-unknown` target, [`wasm-pack`](https://rustwasm.github.io/wasm-pack/), Node 22, and pnpm 9.

```sh
pnpm install
pnpm dev        # builds the WASM package, then starts Vite on http://localhost:5173
pnpm build      # production build in web/dist
pnpm test       # Rust tests (except the falsification test) + WASM build + Vitest with coverage
pnpm test:falsification   # the scripted-expert fetch test (release mode)
pnpm --filter web e2e     # Playwright smoke test (run `pnpm build` first)
```

## Controls

| Who       | Keyboard                                   | Touch                                |
| --------- | ------------------------------------------ | ------------------------------------ |
| Brainling | ↑ forward, ← → turn, **Space** grab / drop | right pad (↺ ⬆ ↻) and the ✋ button |
| Avatar    | **W** forward, **A** / **D** turn          | left pad                             |

The touch pads live in a footer that is hidden by default. Tap **🎮 Show controls ▲** at the bottom of the screen to open it, and **Hide controls ▼** to close it. The app remembers your choice. Keyboard controls work either way.

**Camera.** In Build the camera frames the whole arena. In Teach and Try it moves closer and follows the Brainling. Scroll or pinch to zoom, and right-drag (mouse) or two-finger drag (touch) to turn and tilt the view. 🎥 resets it. Any wall that hides the Brainling turns see-through, and the Brainling shows a tinted outline. The controls don't depend on the camera, because "forward" is always the way the Brainling faces.

**Grabbing.** Grab picks up a ball within 0.8 units and 45° of straight ahead, or one directly under the Brainling, whichever way it faces. The spec's 30° proved too finicky in playtests.

Every button has a popover saying what it does. With a mouse it appears on hover; on touch it appears for a moment after a tap. The drive pads show theirs on hover only.

**No dithering:** after a few left/right alternations of its own turns, the Brainling can't turn back the other way, so it keeps turning or moves on (#53). Kids aim by tapping ← → and overshooting; copied, that became an endless left-right-left loop.

**Boredom:** after about 1 s of its own waiting, the Brainling must do something else (#49). Pauses in demos are recorded as Wait, and without this rule a single Wait could snowball into sitting still for good.

**Walking over a ball picks it up:** when the empty-handed Brainling's body passes over a loose ball, it picks it up automatically (#51). On a course with a goal set, a ball already where the goal wants it stays put, and a ball on the wrong pad can be picked up again and moved (#114). Learned Brainlings often circled over a ball without grabbing, because demos only grab a ball just in front. A ball already resting on a home pad stays put. **Space** still grabs a ball in front.

**Home catches the ball:** carrying a ball onto a home pad sets it down there automatically (#44); on a course with a goal set, only a pad the goal wants that ball on catches it, so a wrong pad lets it pass (#114). Without a goal (and while demonstrating one) every pad catches every ball. Learned Brainlings almost never chose Drop once they were standing on the pad, so they spun; **Space** still drops a ball anywhere else.

Movement slides along walls: a step that would clip a wall or block keeps whatever part of the movement is free, so the Brainling and your avatar glide past corners instead of stopping dead (#41; the original spec rejected the whole step).

In Build, tap a cell to place the selected object, tap an object to remove it, and drag the Brainling or the avatar to move them. The colored circle button opens the three Brainling slots. There you can hatch a new one (name up to 12 characters, 6 colors), switch between them, and export or import `.brainling` files. 👁️ toggles the brain glow: in Try, each of the 32 sensor rays glows with how much it influenced the chosen action, and a gold line to what the current goal step needs (its nose) brightens when that mattered. 🔊 mutes everything: the sound effects, the soft background tune that plays during a Try, and the Brainling's own little noises. Those are a thud and "oof" when it bumps into something, quiet footsteps, a "hmph" when it grabs at nothing or has no room to drop, and a puzzled "hm?" when it has been going nowhere on its own for a few seconds. Reaching a goal step (a ball where the goal wants it, a door opening) rings a cash-register "cha-ching"; completing the whole goal plays applause and a little cheering (#115). All audio is synthesized with Web Audio; there are no audio files.

## Parent panel

Long-press the **🧠 Brainlings** logo for 2 seconds. The panel shows a session summary: event counts per type and tricks taught (Teach sessions) per Brainling. It has three buttons:

- **Export log** downloads the playtest log as JSON.
- **Clear log** deletes only the log.
- **Reset everything** asks for confirmation, then deletes every Brainling (brains and training data), the world, settings and the log, and reloads into a fresh game.

Every log event has `ts`, `sessionId` (a UUID per page load), `slotId`, `type` and `data`. The event types are `session_start`, `mode_change`, `world_edit`, `slot_created`, `slot_switched`, `teach_start`, `teach_end`, `train_complete`, `try_start`, `try_end`, `take_wheel`, `good_job`, `export` and `import`. In dev builds, events are also mirrored to the console.

## `.brainling` format

```json
{
  "format": "brainling",
  "version": 1,
  "name": "Blip",
  "color": "#3fa7ff",
  "brain": "<base64>",
  "dataset": "<base64>",
  "createdAt": "<ISO>"
}
```

- `brain`: little-endian binary, base64. Layout: `u32 version (1)`, `u32 layer count`, `u32` layer sizes (`299, 48, 48, 6`), then every weight and bias as `f32`, layer by layer (row-major `[out][in]` weights, then biases).
- `dataset`: little-endian binary, base64. Layout: `u32 version (1)`, `u32 observation size (299)`, `u32 count`, then per sample `299 × f32` observation, `u8` action (Forward, TurnLeft, TurnRight, Grab, Drop, Wait) and `f32` weight. An empty string is an empty dataset.

The Brainling sees with 32 rays (one every 11.25°). Each ray has a one-hot hit class (none, wall, ball, home pad, spooky, avatar, closed door), a proximity value, and a _wanted_ bit: whether what it hit is what the current goal step needs (a ball of a colour the step still needs moved, or, while carrying one, a pad it belongs on). That bit is the goal sense: one brain can serve any goal, because it learns "go to what's wanted" rather than "go to the red ball". With _holding_, _holding something wanted_, a one-hot last action and the nose, that gives 299 inputs (#82). The spec started with 16 rays, but playtests and the scripted fetch benchmark showed perception was the main bottleneck (#30, #32). The sense of direction (#38) took scripted fetch from 81% to 99% with 10 demos, and from 26% to 66% with only 3. It used to point at the nearest ball and the home pad, which wired fetch into the senses; since #82 a single _nose_ points at the nearest wanted thing instead (bearing and proximity, through walls). Measured with the scripted-expert benchmarks: the nose beat the old compass (walled fetch 48/50 vs 38/50; unseen courses from demos alone 54% vs 39%, after practice 70% for both), while no direction sense at all fell apart (unseen courses 18% after practice). When the Brainling picks its own move it never chooses one that can't do anything (Drop with empty hands, Grab while already holding); otherwise one empty Drop tends to snowball into hundreds (#34). Brains and `.brainling` files made before an input change can't be loaded: saved Brainlings are given fresh brains on first load, keeping their name, color and stars.

Imports are validated with zod and by decoding the brain and dataset. Exported brains round-trip byte for byte.

## CI and deploy

`.github/workflows/ci.yml` runs on every push and PR:

- **rust**: fmt, clippy (pedantic, `-D warnings`), tests, `cargo llvm-cov` with a 100% line gate, `wasm-pack test --node`.
- **falsification**: the scripted-expert fetch test (≥ 80% of 50 shuffled Tries after 10 demonstrations). It runs as its own job so its result is visible on its own.
- **web**: lint (ESLint strict-type-checked + Prettier), typecheck, Vitest with a 100% line gate, build, and the Playwright smoke test in Chromium.
- **server**: fmt, clippy (pedantic), tests against Postgres with a 100% line gate.
- **image**: builds the production image for linux/arm64 on a native ARM runner, so platform-only breaks show before merge.
- **deploy**: on pushes to `main`, once every other job passes: builds the arm64 image on a native ARM runner, pushes it to ECR, and runs `deploy/host.sh` on the EC2 instance through SSM, then checks https://brainlings.davidjbarnes.com/api/health. A run on `main` is never cancelled by a newer push, and deploys queue one at a time.

Repository variables (not secrets): `AWS_DEPLOY_ROLE` (the IAM role GitHub assumes by OIDC, allowed only for `main`) and `EC2_INSTANCE_ID`.

### Production (#106)

One ARM EC2 instance (t4g.small, Amazon Linux 2023, us-west-2) runs `deploy/docker-compose.prod.yml`: Caddy (HTTPS from Let's Encrypt), the app, and Postgres 16. Only ports 80 and 443 are open; there is no SSH (use SSM Session Manager). Postgres is never published; its data is on the instance's encrypted EBS volume, and its password is the SecureString parameter `/brainlings/db-password`. Sign-in emails go through Amazon SES from `hello@brainlings.davidjbarnes.com` (DKIM and DMARC records in Route 53; bounces and complaints go on SES's suppression list), using the instance role: no AWS keys are stored anywhere.

- **Deploy**: `deploy/host.sh <image>` (what CI runs): non-destructive steps first, then `docker compose up`; if the new app fails its health check it rolls back to the previous image.
- **Backups**: a systemd timer runs `/opt/brainlings/backup.sh` nightly at 10:00 UTC: `pg_dump` to the private, encrypted bucket `brainlings-backups-<account>-usw2`, kept 14 days. `/opt/brainlings/restore.sh --check` restores the newest backup into a scratch database and counts rows (production untouched); `restore.sh [key]` restores for real.
- **Moving domains**: change the site address in `deploy/Caddyfile` and `PUBLIC_URL`/`MAIL_FROM` in `deploy/docker-compose.prod.yml`, add the DNS record, and verify the new domain in SES.
