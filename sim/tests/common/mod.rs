//! Shared helpers for integration tests.

#![allow(
    dead_code,
    clippy::cast_precision_loss,
    clippy::cast_possible_truncation,
    clippy::cast_sign_loss,
    clippy::cast_possible_wrap,
    clippy::too_many_lines
)] // Grid helpers convert small cell indices.

use brainlings_sim::brainling::{wrap_angle, Action, DROP_DISTANCE, GRAB_ANGLE, GRAB_RANGE};
use brainlings_sim::world::{ObjectKind, World, PAD_HALF};
use brainlings_sim::{Session, MODE_BUILD, MODE_TEACH, MODE_TRY};

/// A fixed fetch arena: Brainling west, ball south-east, home pad north-east.
pub const FETCH_ARENA: &str = r#"{"objects":[
 {"id":1,"kind":"ball","x":10.5,"z":5.5},
 {"id":2,"kind":"home_pad","x":15.5,"z":14.5},
 {"id":3,"kind":"wall","x":3.5,"z":3.5},
 {"id":4,"kind":"spooky","x":16.5,"z":4.5}],
 "brainling":{"x":5.0,"z":10.0,"heading":0.0,"holding":null,"last_action":"wait"},
 "avatar":{"x":2.5,"z":17.5,"heading":0.0},
 "next_id":5}"#;

/// Turns toward a target angle, or returns `None` when within 10°.
fn steer(heading: f32, dx: f32, dz: f32) -> Option<Action> {
    let err = wrap_angle(libm::atan2f(dz, dx) - heading);
    if err > 10f32.to_radians() {
        Some(Action::TurnLeft)
    } else if err < -10f32.to_radians() {
        Some(Action::TurnRight)
    } else {
        None
    }
}

/// Hand-coded fetch expert: turn to ball → approach → grab → turn to home → approach → drop.
pub fn expert(world: &World) -> Action {
    let b = &world.brainling;
    let pad = world.home_pad().expect("pad");
    if b.holding.is_some() {
        let (fx, fz) = b.ahead(DROP_DISTANCE);
        if (fx - pad.x).abs() < PAD_HALF - 0.35 && (fz - pad.z).abs() < PAD_HALF - 0.35 {
            return Action::Drop;
        }
        return steer(b.heading, pad.x - b.x, pad.z - b.z).unwrap_or(Action::Forward);
    }
    let ball = world.objects.iter().find(|o| o.kind == ObjectKind::Ball).expect("ball");
    let (dx, dz) = (ball.x - b.x, ball.z - b.z);
    let dist = libm::sqrtf(dx * dx + dz * dz);
    let off = wrap_angle(libm::atan2f(dz, dx) - b.heading).abs();
    if dist <= GRAB_RANGE && off <= GRAB_ANGLE {
        return Action::Grab;
    }
    steer(b.heading, dx, dz).unwrap_or(Action::Forward)
}

/// FNV-1a over the bit patterns of a tick's state.
fn mix(hash: &mut u64, bits: u32) {
    for b in bits.to_le_bytes() {
        *hash ^= u64::from(b);
        *hash = hash.wrapping_mul(0x0100_0000_01b3);
    }
}

/// Runs the fixed 1,000-tick input script and returns the trajectory hash.
pub fn trajectory_hash(seed: u32) -> u64 {
    let mut s = Session::new(seed);
    s.load_world(FETCH_ARENA).unwrap();
    let mut hash = 0xcbf2_9ce4_8422_2325_u64;
    for tick in 0u32..1000 {
        let (b, a, mode) = match tick {
            0..=299 => (
                Some(u8::try_from(tick % 7 % 6).unwrap()),
                Some(u8::try_from(tick % 3).unwrap()),
                MODE_TEACH,
            ),
            300 => {
                s.begin_try();
                (None, None, MODE_TRY)
            }
            301..=699 => (if tick % 50 == 0 { Some(1) } else { None }, None, MODE_TRY),
            700 => {
                s.end_try();
                (None, Some(0), MODE_BUILD)
            }
            _ => (None, Some(u8::try_from(tick % 2).unwrap()), MODE_BUILD),
        };
        let r = s.step(b, a, mode).unwrap();
        for v in [
            r.brainling_x(),
            r.brainling_z(),
            r.brainling_heading(),
            r.avatar_x(),
            r.avatar_z(),
            r.avatar_heading(),
        ] {
            mix(&mut hash, v.to_bits());
        }
        for v in r.balls().iter().chain(&r.saliency()) {
            mix(&mut hash, v.to_bits());
        }
        mix(&mut hash, u32::from(r.action()));
    }
    hash
}

/// The trajectory hash shared by the native and WASM determinism tests.
// #239: the bump and sweep rules (and pauses not ending a spin) change what a Brainling does.
pub const EXPECTED_HASH: u64 = 0x5a2c_5491_f6e0_54ff;

/// Playtest course A: home in a pocket behind a wall row, ball in a corridor between walls.
pub const WALLED_ARENA: &str = r#"{"objects":[
 {"id":1,"kind":"wall","x":7.5,"z":12.5},{"id":2,"kind":"wall","x":8.5,"z":12.5},
 {"id":3,"kind":"wall","x":9.5,"z":12.5},{"id":4,"kind":"wall","x":10.5,"z":12.5},
 {"id":5,"kind":"wall","x":13.5,"z":12.5},{"id":6,"kind":"wall","x":14.5,"z":12.5},
 {"id":7,"kind":"wall","x":12.5,"z":7.5},{"id":8,"kind":"wall","x":13.5,"z":7.5},
 {"id":9,"kind":"wall","x":14.5,"z":7.5},{"id":10,"kind":"wall","x":14.5,"z":6.5},
 {"id":11,"kind":"wall","x":14.5,"z":5.5},
 {"id":12,"kind":"home_pad","x":12.5,"z":5.5},
 {"id":13,"kind":"ball","x":13.5,"z":10.5}],
 "brainling":{"x":10.0,"z":10.0,"heading":0.0,"holding":null,"last_action":"wait"},
 "avatar":{"x":3.0,"z":17.0,"heading":0.0},
 "next_id":14}"#;

/// Grid cells (20 × 20) that a wall or spooky block overlaps.
fn blocked_cells(world: &World) -> [[bool; 20]; 20] {
    let mut blocked = [[false; 20]; 20];
    for o in world
        .objects
        .iter()
        .filter(|o| matches!(o.kind, ObjectKind::Wall | ObjectKind::Spooky))
    {
        for (cx, column) in blocked.iter_mut().enumerate() {
            for (cz, cell) in column.iter_mut().enumerate() {
                let (x0, z0) = (cx as f32, cz as f32);
                *cell |=
                    (o.x - 0.5).max(x0) < (o.x + 0.5).min(x0 + 1.0) && (o.z - 0.5).max(z0) < (o.z + 0.5).min(z0 + 1.0);
            }
        }
    }
    blocked
}

/// The grid cell containing a point, if inside the arena.
fn cell_of(x: f32, z: f32) -> Option<(usize, usize)> {
    ((0.0..20.0).contains(&x) && (0.0..20.0).contains(&z)).then(|| (x.floor() as usize, z.floor() as usize))
}

/// The centre of a grid cell.
fn center(c: (usize, usize)) -> (f32, f32) {
    (c.0 as f32 + 0.5, c.1 as f32 + 0.5)
}

/// 4-way grid path (no diagonals) from `from` to `to`, avoiding blocked cells.
fn path4(blocked: &[[bool; 20]; 20], from: (usize, usize), to: (usize, usize)) -> Option<Vec<(usize, usize)>> {
    if blocked[from.0][from.1] || blocked[to.0][to.1] {
        return None;
    }
    let mut prev = [[None::<(usize, usize)>; 20]; 20];
    let mut seen = [[false; 20]; 20];
    let mut q = std::collections::VecDeque::from([from]);
    seen[from.0][from.1] = true;
    while let Some(c) = q.pop_front() {
        if c == to {
            let mut out = vec![c];
            let mut cur = c;
            while let Some(p) = prev[cur.0][cur.1] {
                out.push(p);
                cur = p;
            }
            out.reverse();
            return Some(out);
        }
        for (dx, dz) in [(1i32, 0i32), (-1, 0), (0, 1), (0, -1)] {
            let nx = c.0 as i32 + dx;
            let nz = c.1 as i32 + dz;
            if !(0..20).contains(&nx) || !(0..20).contains(&nz) {
                continue;
            }
            let (nx, nz) = (nx as usize, nz as usize);
            if seen[nx][nz] || blocked[nx][nz] {
                continue;
            }
            seen[nx][nz] = true;
            prev[nx][nz] = Some(c);
            q.push_back((nx, nz));
        }
    }
    None
}

/// Walks cell centre to cell centre along axis-aligned segments (keeping 0.5 clearance from
/// walls), heading straight for the target only on the last cell.
pub fn path_step(world: &World, tx: f32, tz: f32) -> Action {
    let b = &world.brainling;
    let blocked = blocked_cells(world);
    let route = cell_of(b.x, b.z)
        .zip(cell_of(tx, tz))
        .and_then(|(a, c)| path4(&blocked, a, c));
    let (wx, wz) = match route {
        Some(p) if p.len() > 2 => {
            let (cx, cz) = center(p[1]);
            let (hx, hz) = center(p[0]);
            // Off the line to the next centre: first return to this cell's centre.
            if (cx - b.x).abs() > 0.2 && (cz - b.z).abs() > 0.2 {
                (hx, hz)
            } else {
                (cx, cz)
            }
        }
        _ => (tx, tz),
    };
    let err = wrap_angle(libm::atan2f(wz - b.z, wx - b.x) - b.heading);
    if err > 8f32.to_radians() {
        Action::TurnLeft
    } else if err < -8f32.to_radians() {
        Action::TurnRight
    } else {
        Action::Forward
    }
}

/// Path-following fetch expert: like `expert`, but walks cell to cell around walls.
pub fn path_expert(world: &World) -> Action {
    let b = &world.brainling;
    let pad = world.home_pad().expect("pad");
    if b.holding.is_some() {
        let (fx, fz) = b.ahead(DROP_DISTANCE);
        if (fx - pad.x).abs() < PAD_HALF - 0.35 && (fz - pad.z).abs() < PAD_HALF - 0.35 {
            return Action::Drop;
        }
        return path_step(world, pad.x, pad.z);
    }
    let ball = world.objects.iter().find(|o| o.kind == ObjectKind::Ball).expect("ball");
    let (dx, dz) = (ball.x - b.x, ball.z - b.z);
    let dist = libm::sqrtf(dx * dx + dz * dz);
    let off = wrap_angle(libm::atan2f(dz, dx) - b.heading).abs();
    if dist <= GRAB_RANGE && off <= GRAB_ANGLE {
        return Action::Grab;
    }
    path_step(world, ball.x, ball.z)
}

/// Trains on `demos` expert demonstrations in `arena` (shuffled per demo), then counts successful
/// deliveries in `tries` shuffled autonomous Tries. Returns (successes, expert demos that failed).
pub fn fetch_rate(arena: &str, expert_fn: fn(&World) -> Action, demos: u32, tries: u32, seed: u32) -> (u32, u32) {
    use brainlings_sim::{dataset_append, fresh_brain, Trainer};
    let mut dataset = String::new();
    let mut failed_demos = 0;
    for demo in 0..demos {
        let mut s = Session::new(1000 + demo);
        s.load_world(arena).unwrap();
        s.begin_try();
        let (mut obs, mut actions, mut ok) = (Vec::new(), Vec::new(), false);
        for _ in 0..600 {
            let world = World::from_json(&s.world_json()).unwrap();
            let a = expert_fn(&world).index();
            let r = s.step(Some(a), None, MODE_TEACH).unwrap();
            obs.extend(r.observation());
            actions.push(a);
            if r.delivered() {
                ok = true;
                break;
            }
        }
        if ok {
            dataset = dataset_append(&dataset, &obs, &actions, 0).unwrap();
        } else {
            failed_demos += 1;
        }
    }
    let brain = Trainer::new(seed)
        .train(&fresh_brain(seed), &dataset, f64::INFINITY)
        .unwrap()
        .brain();
    let mut successes = 0;
    let (mut spin, mut pinned, mut other, mut stalls, mut dithers) = (0, 0, 0, 0, 0);
    for t in 0..tries {
        let mut s = Session::new(5000 + t);
        s.load_world(arena).unwrap();
        s.brain_load(&brain).unwrap();
        s.begin_try();
        let (mut ok, mut spin_run, mut max_spin, mut blocked_fwd) = (false, 0, 0, 0);
        let (mut wait_run, mut longest_wait) = (0u32, 0u32);
        let (mut dither_run, mut dither_flips, mut prev_turn, mut dithered) = (0u32, 0u32, 0u8, false);
        let mut last = (f32::NAN, f32::NAN);
        for _ in 0..600 {
            let r = s.step(None, None, MODE_TRY).unwrap();
            let turning = r.policy() && (r.action() == 1 || r.action() == 2);
            if turning && (r.brainling_x(), r.brainling_z()) == last {
                dither_run += 1;
                if r.action() != prev_turn && prev_turn != 0 {
                    dither_flips += 1;
                }
                prev_turn = r.action();
                if dither_run >= 30 && dither_flips >= 4 {
                    dithered = true;
                }
            } else if !turning {
                dither_run = 0;
                dither_flips = 0;
                prev_turn = 0;
            }
            if r.policy() && r.action() == 5 {
                wait_run += 1;
                longest_wait = longest_wait.max(wait_run);
            } else {
                wait_run = 0;
            }
            let pos = (r.brainling_x(), r.brainling_z());
            let w = World::from_json(&s.world_json()).unwrap();
            let near_ball = w.objects.iter().any(|o| {
                o.kind == ObjectKind::Ball
                    && Some(o.id) != w.brainling.holding
                    && (o.x - pos.0).hypot(o.z - pos.1) < 1.0
            });
            if r.holding().is_none() && near_ball && (r.action() == 1 || r.action() == 2) {
                spin_run += 1;
                max_spin = max_spin.max(spin_run);
            } else if r.action() != 3 {
                spin_run = 0;
            }
            if r.action() == 0 && pos == last {
                blocked_fwd += 1;
            }
            last = pos;
            if r.delivered() {
                ok = true;
                break;
            }
        }
        if longest_wait >= 30 {
            stalls += 1;
        }
        if dithered {
            dithers += 1;
        }
        if ok {
            successes += 1;
        } else if max_spin >= 24 {
            spin += 1;
        } else if blocked_fwd >= 60 {
            pinned += 1;
        } else {
            other += 1;
        }
    }
    if std::env::var("BRAINLINGS_FAILS").is_ok() {
        println!("failures: spinning at ball {spin}, pinned on a wall {pinned}, other {other}; tries with a 3 s+ wait stall: {stalls}; dither stalls: {dithers}");
    }
    (successes, failed_demos)
}

thread_local! {
    static PAUSE: std::cell::RefCell<(brainlings_sim::rng::Pcg32, u32)> =
        std::cell::RefCell::new((brainlings_sim::rng::Pcg32::new(99), 0));
}

/// The open-course expert, but it pauses like a person: about every 2-3 s on average it stops
/// for 0.3-1 s (recorded as Wait).
pub fn pausing_expert(world: &World) -> Action {
    PAUSE.with(|p| {
        let (rng, left) = &mut *p.borrow_mut();
        if *left > 0 {
            *left -= 1;
            return Action::Wait;
        }
        if rng.next_f32() < 0.04 {
            *left = 3 + rng.below(8);
            return Action::Wait;
        }
        expert(world)
    })
}

thread_local! {
    static AIM: std::cell::RefCell<brainlings_sim::rng::Pcg32> = std::cell::RefCell::new(brainlings_sim::rng::Pcg32::new(123));
}

/// The open-course expert, but it aims like a person: when nearly lined up it sometimes taps an
/// extra turn and overshoots, then corrects (left-right-left patterns).
pub fn jittery_expert(world: &World) -> Action {
    let a = expert(world);
    if a != Action::Forward {
        return a;
    }
    AIM.with(|r| {
        let rng = &mut *r.borrow_mut();
        if rng.next_f32() < 0.3 {
            if rng.next_f32() < 0.5 {
                Action::TurnLeft
            } else {
                Action::TurnRight
            }
        } else {
            a
        }
    })
}

/// Scripted expert for any goal: walks over the nearest ball the goal wants (picking it up), then
/// to a pad it belongs on (which catches it). Waits when nothing is wanted.
pub fn goal_expert(world: &World) -> Action {
    let want = brainlings_sim::goal::wanted(world);
    let ids = if want.holding { &want.pads } else { &want.balls };
    let b = &world.brainling;
    let target = world.objects.iter().filter(|o| ids.contains(&o.id)).min_by(|p, q| {
        let d = |o: &&brainlings_sim::world::Object| (o.x - b.x).powi(2) + (o.z - b.z).powi(2);
        d(p).total_cmp(&d(q))
    });
    match target {
        Some(t) => path_step(world, t.x, t.z),
        None => Action::Wait,
    }
}

/// Records `n` successful `goal_expert` demonstrations on shaken-up copies of `course`.
pub fn goal_demos(course: &World, n: u32, seed: u64) -> brainlings_sim::train::Dataset {
    use brainlings_sim::shake::{shake_up, Shake};
    let mut rng = brainlings_sim::rng::Pcg32::new(seed);
    let mut data = brainlings_sim::train::Dataset::default();
    let mut done = 0;
    for _ in 0..n * 5 {
        if done == n {
            break;
        }
        let mut w = shake_up(course, Shake::Full, &mut rng);
        let mut frames = Vec::new();
        for _ in 0..600 {
            let (obs, _) = brainlings_sim::sensors::observe(&w);
            let a = goal_expert(&w);
            brainlings_sim::brainling::apply(&mut w, a);
            brainlings_sim::goal::advance(&mut w);
            frames.push((obs, a));
            if w.complete() {
                break;
            }
        }
        if w.complete() {
            for (obs, a) in &frames {
                data.push(obs, *a, brainlings_sim::train::SampleKind::Demo);
            }
            done += 1;
        }
    }
    data
}

/// A race on a generated course with a fresh brain, hashed tick by tick (positions and outcome):
/// the same on the server (native) and on the tablets (WASM), #166.
#[allow(dead_code)] // Used by the race tests natively and in WASM.
pub fn race_hash(seed: u32) -> u64 {
    use brainlings_sim::mlp::{Mlp, ARCHITECTURE};
    use brainlings_sim::race::Race;
    use brainlings_sim::rng::Pcg32;
    use brainlings_sim::serialize::brain_to_b64;
    let brain = brain_to_b64(&Mlp::new(&ARCHITECTURE, &mut Pcg32::new(u64::from(seed))));
    let course = brainlings_sim::course::generate(u64::from(seed)).to_json();
    let mut race = Race::new(&course, &brain, seed, 200).unwrap();
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    let mut mix = |v: u32| {
        hash ^= u64::from(v);
        hash = hash.wrapping_mul(0x0100_0000_01b3);
    };
    while let Some(r) = race.step() {
        mix(r.brainling_x().to_bits());
        mix(r.brainling_z().to_bits());
        mix(r.brainling_heading().to_bits());
        mix(u32::from(r.action()));
    }
    let o = race.outcome();
    mix(o.ticks);
    mix(o.progress);
    mix(u32::from(o.complete));
    mix(u32::from(o.trapped));
    hash
}

/// The race hash shared by the native and WASM race tests (#166).
#[allow(dead_code)]
pub const RACE_HASH: u64 = 0xccf5_f5d1_a86d_6e89;

/// A course from objects `(kind, x, z, colour, symbol)`, a start cell and a goal.
pub fn kid_course(
    objects: &[(
        brainlings_sim::world::ObjectKind,
        i32,
        i32,
        brainlings_sim::world::Colour,
        brainlings_sim::world::Symbol,
    )],
    start: (f32, f32),
    goal: &[(brainlings_sim::world::Colour, brainlings_sim::world::Symbol)],
) -> brainlings_sim::world::World {
    use brainlings_sim::goal::{Condition, Effect, Goal, Rule};
    use brainlings_sim::world::{EditOp, World};
    let mut w = World::default();
    w.edit(&EditOp::MoveBrainling { x: start.0, z: start.1 }).unwrap();
    w.edit(&EditOp::MoveAvatar { x: 1.0, z: 19.0 }).unwrap();
    for &(kind, x, z, colour, symbol) in objects {
        w.edit(&EditOp::Place {
            kind,
            x,
            z,
            colour,
            symbol,
        })
        .unwrap();
    }
    w.goal = Some(Goal {
        rules: vec![Rule {
            when: goal
                .iter()
                .map(|&(colour, symbol)| Condition::BallOnPad { colour, symbol })
                .collect(),
            then: Effect::Complete,
        }],
    });
    w.validate().unwrap();
    assert!(brainlings_sim::course::solvable(&w));
    w
}

/// Five courses a kid might build: an open room, walls, ghosts, two balls, and a decoy.
pub fn kid_courses() -> Vec<brainlings_sim::world::World> {
    use brainlings_sim::world::Colour::{Blue, Green, Red, Yellow};
    use brainlings_sim::world::ObjectKind::{Ball, HomePad, Spooky, Wall};
    use brainlings_sim::world::Symbol::{Heart, Moon, Star, Sun};
    let r = Red;
    let s = Star;
    let wall_line: Vec<_> = (5..15).map(|z| (Wall, 10, z, r, s)).collect();
    let mut walls = vec![(Ball, 4, 10, Green, s), (HomePad, 16, 10, r, Heart)];
    walls.extend(wall_line);
    vec![
        kid_course(
            &[(Ball, 14, 5, Blue, s), (HomePad, 5, 14, r, Moon)],
            (10.5, 10.5),
            &[(Blue, Moon)],
        ),
        kid_course(&walls, (4.5, 15.5), &[(Green, Heart)]),
        kid_course(
            &[
                (Ball, 15, 15, Yellow, s),
                (HomePad, 4, 4, r, Sun),
                (Spooky, 10, 10, r, s),
                (Spooky, 9, 9, r, s),
                (Spooky, 11, 11, r, s),
                (Spooky, 12, 6, r, s),
            ],
            (4.5, 15.5),
            &[(Yellow, Sun)],
        ),
        kid_course(
            &[
                (Ball, 4, 15, Red, s),
                (Ball, 15, 4, Blue, s),
                (HomePad, 4, 4, r, Star),
                (HomePad, 15, 15, r, Moon),
            ],
            (10.5, 10.5),
            &[(Red, Star), (Blue, Moon)],
        ),
        kid_course(
            &[
                (Ball, 15, 5, Red, s),
                (Ball, 5, 15, Green, s),
                (HomePad, 15, 15, r, Star),
                (HomePad, 5, 5, r, Heart),
                (Wall, 10, 8, r, s),
                (Wall, 10, 9, r, s),
                (Wall, 10, 10, r, s),
            ],
            (8.5, 10.5),
            &[(Green, Star)],
        ),
    ]
}

/// The IQ report of a fixed taught Brainling (two demonstrations on each kid course, seed 1):
/// IQ, completed, trapped, and completions per level. The same natively and in WASM.
pub fn iq_fingerprint() -> (u32, u32, u32, Vec<u32>) {
    use brainlings_sim::mlp::{Mlp, ARCHITECTURE};
    use brainlings_sim::rng::Pcg32;
    let mut lessons = brainlings_sim::train::Dataset::default();
    for (i, c) in kid_courses().iter().enumerate() {
        lessons.samples.extend(goal_demos(c, 2, 100 + i as u64).samples);
    }
    let mut net = Mlp::new(&ARCHITECTURE, &mut Pcg32::new(1));
    brainlings_sim::train::train(&mut net, &lessons, &mut Pcg32::new(1), f64::INFINITY, &mut || 0.0);
    let r = brainlings_sim::iq::iq_test(&brainlings_sim::serialize::brain_to_b64(&net)).unwrap();
    (r.iq, r.completed, r.trapped, r.levels)
}
