//! The IQ test (#186): how well a Brainling does on courses it has never trained on.
//!
//! A fixed set of hidden fetch courses at rising levels (the sixth, #214: escaping a box the long way
//! round; the seventh, #223: dead-end forks, learned by exploring), made from reserved seeds so every
//! Brainling takes the same test. Each course is run exactly as a Try (or a race) runs, so IQ
//! measures how the Brainling really behaves. The score rewards completing courses, harder levels
//! more, and finishing quickly; a trap ends a run with nothing. An untrained Brainling scores about
//! 0 and a well-taught one about 100; there is no top, so new levels can raise it later.

use serde::Serialize;
use wasm_bindgen::prelude::wasm_bindgen;

use crate::course::{generate, generate_varied, solvable};
use crate::goal::{Condition, Effect, Goal, Rule};
use crate::race::Race;
use crate::rng::Pcg32;
use crate::world::{Colour, EditOp, ObjectKind, Symbol, World};

/// Levels in the test.
pub const LEVELS: usize = 8;
/// Courses per level.
pub const COURSES_PER_LEVEL: usize = 6;
/// First seed of the IQ test's courses (inside the seeds reserved for benchmarks, past the
/// "unseen" courses).
pub const IQ_SEED_START: u64 = 2_000_000_000;
/// Time limit per level, in ticks (10 per second).
pub const LIMITS: [u32; LEVELS] = [300, 400, 600, 600, 900, 600, 900, 900];
/// How much each level's courses count: how hard the skill is, not where it sits in the test.
/// Levels 1-6 count as they always did (their number); Forks count like Walls (#223): their
/// corridors guide a Brainling, so even a wanderer gets through some, and counting them as the
/// hardest level gave a Brainling that can't fetch on an open field an IQ of 96. Loops (#232) count
/// like Colours: a Brainling never taught them escapes none (#230).
pub const WEIGHTS: [f64; LEVELS] = [1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 2.0, 3.0];
/// Turns raw points into IQ: chosen so a Brainling taught and trained on five varied kid courses
/// scores about 100. Measured in `tests/iq_gate.rs` (2026-12-07, mean of four seeds): untrained 0,
/// taught 60, then trained 99; the same teaching and training in one open room 80.
pub const SCALE: f64 = 1.15;

/// How a Brainling did on the IQ test.
#[wasm_bindgen]
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
pub struct IqReport {
    /// The IQ: 0 for no skill, about 100 for a well-taught Brainling, no top.
    pub iq: u32,
    /// Courses completed, out of [`LEVELS`] × [`COURSES_PER_LEVEL`].
    pub completed: u32,
    /// Runs that ended on a trap.
    pub trapped: u32,
    #[wasm_bindgen(skip)]
    /// Courses completed at each level.
    pub levels: Vec<u32>,
}

#[wasm_bindgen]
impl IqReport {
    /// Courses completed at each level (level 1 first).
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn levels(&self) -> Vec<u32> {
        self.levels.clone()
    }
}

fn cell(rng: &mut Pcg32, z_from: u32, z_to: u32) -> (i32, i32) {
    let x = i32::try_from(rng.below(20)).unwrap_or(0);
    let z = i32::try_from(z_from + rng.below(z_to - z_from)).unwrap_or(0);
    (x, z)
}

fn far(a: (i32, i32), b: (i32, i32), at_least: i32) -> bool {
    (a.0 - b.0).abs() + (a.1 - b.1).abs() >= at_least
}

fn place(w: &mut World, kind: ObjectKind, c: (i32, i32), colour: Colour, symbol: Symbol) -> Option<u32> {
    w.edit(&EditOp::Place {
        kind,
        x: c.0,
        z: c.1,
        colour,
        symbol,
    })
    .ok()?;
    w.objects.last().map(|o| o.id)
}

#[allow(clippy::cast_precision_loss)] // Cells are below 20.
fn start_at(w: &mut World, c: (i32, i32), rng: &mut Pcg32) -> Option<()> {
    w.edit(&EditOp::MoveBrainling {
        x: c.0 as f32 + 0.5,
        z: c.1 as f32 + 0.5,
    })
    .ok()?;
    w.brainling.heading = rng.range(-std::f32::consts::PI, std::f32::consts::PI);
    Some(())
}

/// Level 1 (an open field) and level 2 (one or two walls): a red ball and the star pad.
fn simple(rng: &mut Pcg32, walls: u32) -> Option<World> {
    let mut w = World::default();
    w.edit(&EditOp::MoveAvatar { x: 1.0, z: 19.0 }).ok()?;
    for _ in 0..walls {
        let (mut x, mut z) = cell(rng, 0, 20);
        let (dx, dz) = if rng.next_f32() < 0.5 { (1, 0) } else { (0, 1) };
        for _ in 0..3 + rng.below(4) {
            let _ = place(&mut w, ObjectKind::Wall, (x, z), Colour::Red, Symbol::Star);
            x += dx;
            z += dz;
        }
    }
    let home = cell(rng, 0, 20);
    let ball = cell(rng, 0, 20);
    let start = cell(rng, 0, 20);
    if !far(ball, home, 5) || !far(start, ball, 4) {
        return None;
    }
    place(&mut w, ObjectKind::HomePad, home, Colour::Red, Symbol::Star)?;
    place(&mut w, ObjectKind::Ball, ball, Colour::Red, Symbol::Star)?;
    start_at(&mut w, start, rng)?;
    solvable(&w).then_some(w)
}

/// Level 5: two steps. A wall crosses the field with a door in it; the red ball on the star pad
/// (this side) opens the door, then the blue ball (the far side) on the moon pad completes it.
fn doors(rng: &mut Pcg32) -> Option<World> {
    let mut w = World::default();
    w.edit(&EditOp::MoveAvatar { x: 1.0, z: 19.0 }).ok()?;
    // The Brainling first (it starts mid-field, where the wall goes).
    let start = cell(rng, 0, 9);
    start_at(&mut w, start, rng)?;
    let gap = i32::try_from(2 + rng.below(16)).unwrap_or(10);
    for x in 0..20 {
        if x != gap {
            place(&mut w, ObjectKind::Wall, (x, 10), Colour::Red, Symbol::Star)?;
        }
    }
    let door = place(&mut w, ObjectKind::Door, (gap, 10), Colour::Red, Symbol::Star)?;
    let (pad1, ball1) = (cell(rng, 0, 10), cell(rng, 0, 10));
    let (pad2, ball2) = (cell(rng, 11, 20), cell(rng, 11, 20));
    if !far(ball1, pad1, 4) || !far(start, ball1, 3) || !far(ball2, pad2, 4) {
        return None;
    }
    place(&mut w, ObjectKind::HomePad, pad1, Colour::Red, Symbol::Star)?;
    place(&mut w, ObjectKind::Ball, ball1, Colour::Red, Symbol::Star)?;
    place(&mut w, ObjectKind::HomePad, pad2, Colour::Red, Symbol::Moon)?;
    place(&mut w, ObjectKind::Ball, ball2, Colour::Blue, Symbol::Star)?;
    w.goal = Some(Goal {
        rules: vec![
            Rule {
                when: vec![Condition::BallOnPad {
                    colour: Colour::Red,
                    symbol: Symbol::Star,
                }],
                then: Effect::OpenDoor { door },
            },
            Rule {
                when: vec![Condition::BallOnPad {
                    colour: Colour::Blue,
                    symbol: Symbol::Moon,
                }],
                then: Effect::Complete,
            },
        ],
    });
    // Both steps can be done: the first now, the second once the door is open.
    let mut after = w.clone();
    after.progress = 1;
    for o in &mut after.objects {
        o.open = o.kind == ObjectKind::Door;
    }
    (w.validate().is_ok() && solvable(&w) && solvable(&after)).then_some(w)
}

fn place_at(w: &mut World, kind: ObjectKind, x: i32, z: i32) -> bool {
    w.edit(&EditOp::Place {
        kind,
        x,
        z,
        colour: Colour::Red,
        symbol: Symbol::Star,
    })
    .is_ok()
}

/// A walled box around the start, one 2-cell opening on the side facing away from the star pad
/// (outside, behind the opposite wall); the ball is inside with the Brainling.
#[allow(clippy::cast_precision_loss, clippy::cast_possible_wrap, clippy::cast_sign_loss)] // Small cell counts.
fn try_box(rng: &mut Pcg32) -> Option<World> {
    let mut w = World::default();
    w.edit(&EditOp::MoveAvatar { x: 0.5, z: 19.5 }).ok()?;
    let s = 6 + rng.below(4) as i32; // box side 6..9 cells (outer)
    let x0 = 4 + rng.below((12 - s + 1).max(1) as u32) as i32;
    let z0 = 4 + rng.below((12 - s + 1).max(1) as u32) as i32;
    let (x1, z1) = (x0 + s - 1, z0 + s - 1);
    // Start inside first (the default start may sit on a wall).
    let sx = x0 + 1 + rng.below((s - 2) as u32) as i32;
    let sz = z0 + 1 + rng.below((s - 2) as u32) as i32;
    w.edit(&EditOp::MoveBrainling {
        x: sx as f32 + 0.5,
        z: sz as f32 + 0.5,
    })
    .ok()?;
    w.brainling.heading = rng.range(-std::f32::consts::PI, std::f32::consts::PI);
    let side = rng.below(4); // 0: opening at -x (pad at +x), 1: +x, 2: -z, 3: +z
    let mid = s / 2;
    for i in 0..s {
        for (x, z, wall_side) in [(x0, z0 + i, 0), (x1, z0 + i, 1), (x0 + i, z0, 2), (x0 + i, z1, 3)] {
            let gap = wall_side == side && (i == mid || i == mid - 1);
            if !gap {
                place_at(&mut w, ObjectKind::Wall, x, z);
            }
        }
    }
    let (px, pz) = match side {
        0 => (x1 + 2, z0 + mid),
        1 => (x0 - 2, z0 + mid),
        2 => (x0 + mid, z1 + 2),
        _ => (x0 + mid, z0 - 2),
    };
    let pad = (0..20).contains(&px) && (0..20).contains(&pz) && place_at(&mut w, ObjectKind::HomePad, px, pz);
    let bx = x0 + 1 + rng.below((s - 2) as u32) as i32;
    let bz = z0 + 1 + rng.below((s - 2) as u32) as i32;
    let ball = pad && place_at(&mut w, ObjectKind::Ball, bx, bz);
    (ball && crate::course::solvable(&w)).then_some(w)
}

/// A box course for `seed` (level 6, #214; also the #212 experiment's courses).
#[must_use]
pub fn box_course(seed: u64) -> World {
    // The first layout that works (almost always the first try).
    (0..)
        .find_map(|attempt| try_box(&mut Pcg32::with_stream(seed, 77_000 + attempt)))
        .unwrap_or_default()
}

/// A fork course and where its dead end is.
pub struct Fork {
    /// The course.
    pub world: World,
    /// The correct branch is the left one.
    pub left_open: bool,
    /// The centre of the left branch's top (the dead end when the right is open).
    pub left_top: (f32, f32),
}

/// A dead-end fork for `seed` (level 7, #223; also the #218 experiment's courses): the Brainling
/// starts by the ball in a corridor; the star pad is straight ahead behind a wall; at a junction two
/// identical branches go left and right and turn up, and only one (at random) reaches the pad.
///
/// # Panics
/// Never: every cell it touches is inside the 20 × 20 field.
#[must_use]
#[allow(clippy::cast_possible_wrap, clippy::cast_sign_loss, clippy::cast_precision_loss)] // Cells below 20.
pub fn fork(seed: u64) -> Fork {
    fork_open(seed, None)
}

/// A dead-end fork for `seed`, open on the left, the right, or either (`None`, at random).
///
/// # Panics
/// Never: every cell it touches is inside the 20 × 20 field.
#[must_use]
#[allow(clippy::cast_possible_wrap, clippy::cast_sign_loss, clippy::cast_precision_loss)] // Cells below 20.
pub fn fork_open(seed: u64, left: Option<bool>) -> Fork {
    let mut rng = Pcg32::with_stream(seed, 88_000);
    let mut open = [[false; 20]; 20];
    let mut carve = |x0: i32, x1: i32, z0: i32, z1: i32| {
        for x in x0..=x1 {
            for z in z0..=z1 {
                open[x as usize][z as usize] = true;
            }
        }
    };
    let sx = 8 + rng.below(3) as i32; // stem columns sx, sx+1
    let jz = 9 + rng.below(3) as i32; // junction rows jz, jz+1
    let lx = 2 + rng.below(3) as i32; // left branch columns
    let rx = 14 + rng.below(3) as i32; // right branch columns
    let coin = rng.below(2) == 0;
    let left_open = left.unwrap_or(coin);
    carve(sx, sx + 1, jz, 18); // stem
    carve(lx, rx + 1, jz, jz + 1); // junction
    let (good, bad) = if left_open { (lx, rx) } else { (rx, lx) };
    carve(good, good + 1, 1, jz); // the open branch reaches the top corridor
    carve(bad, bad + 1, 4, jz); // the dead end stops short of it
    let (a, b) = if left_open { (lx, sx + 1) } else { (sx, rx + 1) };
    carve(a, b, 1, 2); // top corridor, from the open branch to the pad
    let mut w = World::default();
    let _ = w.edit(&EditOp::MoveAvatar { x: 19.5, z: 19.5 });
    w.edit(&EditOp::MoveBrainling {
        x: sx as f32 + 1.0,
        z: 17.0,
    })
    .unwrap();
    w.brainling.heading = -std::f32::consts::FRAC_PI_2;
    for x in 0..20 {
        for z in 0..20 {
            let near = (-1..=1).any(|dx| {
                (-1..=1).any(|dz| {
                    let (nx, nz) = (x + dx, z + dz);
                    (0..20).contains(&nx) && (0..20).contains(&nz) && open[nx as usize][nz as usize]
                })
            });
            if near && !open[x as usize][z as usize] {
                let _ = w.edit(&EditOp::Place {
                    kind: ObjectKind::Wall,
                    x,
                    z,
                    colour: Colour::Red,
                    symbol: Symbol::Star,
                });
            }
        }
    }
    w.edit(&EditOp::Place {
        kind: ObjectKind::HomePad,
        x: sx,
        z: 1,
        colour: Colour::Red,
        symbol: Symbol::Star,
    })
    .unwrap();
    w.edit(&EditOp::Place {
        kind: ObjectKind::Ball,
        x: sx,
        z: 15,
        colour: Colour::Red,
        symbol: Symbol::Star,
    })
    .unwrap();
    Fork {
        world: w,
        left_open,
        left_top: (lx as f32 + 1.0, 4.5),
    }
}

/// A loop course and its corridor's shape.
pub struct Ring {
    /// The course.
    pub world: World,
    /// The corridor's corners, clockwise: top-left, top-right, bottom-right, bottom-left.
    pub corners: [(f32, f32); 4],
    /// The side the exit is on (0 top, 1 right, 2 bottom, 3 left).
    pub exit: usize,
    /// The side the Brainling starts on (opposite the exit).
    pub start: usize,
    /// The island's centre.
    pub centre: (f32, f32),
}

/// A loop course for `seed` (level 8, #232; also the #230 experiment's courses): the Brainling
/// starts in a corridor that loops round a solid island, facing the outer wall; the star pad is
/// just outside that wall; the only exit is on the far side, hidden behind the island.
#[must_use]
pub fn ring(seed: u64) -> Ring {
    ring_exit(seed, None)
}

/// A loop course for `seed`, its exit on side `exit` (0 top, 1 right, 2 bottom, 3 left) or at
/// random (`None`).
///
/// # Panics
/// Never: every cell it touches is inside the 20 × 20 field.
#[must_use]
#[allow(
    clippy::cast_possible_wrap,
    clippy::cast_sign_loss,
    clippy::cast_precision_loss,
    clippy::many_single_char_names
)] // Cells below 20; short names for the geometry.
pub fn ring_exit(seed: u64, exit: Option<usize>) -> Ring {
    let mut rng = Pcg32::with_stream(seed, 99_000);
    let island = 4 + rng.below(3) as i32;
    let side = island + 6; // the outer square, walls included
    let ox = 3 + rng.below((20 - side - 6 + 1) as u32) as i32;
    let oz = 3 + rng.below((20 - side - 6 + 1) as u32) as i32;
    let random = rng.below(4) as usize;
    let exit = exit.unwrap_or(random) % 4;
    let start = (exit + 2) % 4;
    let mut w = World::default();
    let _ = w.edit(&EditOp::MoveAvatar { x: 19.5, z: 19.5 });
    let mid = side / 2;
    // The start, in the middle of the corridor on its side, facing the outer wall (and the star).
    let (sx, sz, heading) = match start {
        0 => (ox + mid, oz + 1, -std::f32::consts::FRAC_PI_2),
        1 => (ox + side - 2, oz + mid, 0.0),
        2 => (ox + mid, oz + side - 2, std::f32::consts::FRAC_PI_2),
        _ => (ox + 1, oz + mid, std::f32::consts::PI),
    };
    let _ = w.edit(&EditOp::MoveBrainling {
        x: sx as f32 + 0.5,
        z: sz as f32 + 0.5,
    });
    w.brainling.heading = heading;
    let wall = |w: &mut World, x: i32, z: i32| {
        let _ = w.edit(&EditOp::Place {
            kind: ObjectKind::Wall,
            x,
            z,
            colour: Colour::Red,
            symbol: Symbol::Star,
        });
    };
    for i in 0..side {
        for (x, z, s) in [
            (ox + i, oz, 0),
            (ox + side - 1, oz + i, 1),
            (ox + i, oz + side - 1, 2),
            (ox, oz + i, 3),
        ] {
            if !(s == exit && (i == mid || i == mid - 1)) {
                wall(&mut w, x, z);
            }
        }
    }
    for x in ox + 3..ox + 3 + island {
        for z in oz + 3..oz + 3 + island {
            wall(&mut w, x, z);
        }
    }
    // The ball beside the start, in the corridor; the star outside, past the start side's wall.
    let (bx, bz) = match start {
        0 | 2 => (sx - 2, sz),
        _ => (sx, sz - 2),
    };
    let _ = w.edit(&EditOp::Place {
        kind: ObjectKind::Ball,
        x: bx,
        z: bz,
        colour: Colour::Red,
        symbol: Symbol::Star,
    });
    let (px, pz) = match start {
        0 => (ox + mid, oz - 2),
        1 => (ox + side + 1, oz + mid),
        2 => (ox + mid, oz + side + 1),
        _ => (ox - 2, oz + mid),
    };
    let _ = w.edit(&EditOp::Place {
        kind: ObjectKind::HomePad,
        x: px,
        z: pz,
        colour: Colour::Red,
        symbol: Symbol::Star,
    });
    let (a, b) = (ox as f32 + 2.0, (ox + side) as f32 - 2.0);
    let (c, d) = (oz as f32 + 2.0, (oz + side) as f32 - 2.0);
    Ring {
        world: w,
        corners: [(a, c), (b, c), (b, d), (a, d)],
        exit,
        start,
        centre: (f32::midpoint(a, b), f32::midpoint(c, d)),
    }
}

/// The test course `index` (0-based) of `level` (1-based).
#[must_use]
pub fn test_course(level: usize, index: usize) -> World {
    let seed = IQ_SEED_START + (level * 1000 + index) as u64;
    match level {
        3 => generate(seed),
        4 => generate_varied(seed),
        6 => box_course(seed),
        // Half open on each side, so a Brainling that always turns one way can't score by luck.
        7 => fork_open(seed, Some(index.is_multiple_of(2))).world,
        // An exit on every side, so no one way round is always shorter.
        8 => ring_exit(seed, Some(index % 4)).world,
        _ => {
            let mut attempt = 0;
            loop {
                let mut rng = Pcg32::with_stream(seed, 9000 + attempt);
                attempt += 1;
                let made = match level {
                    1 => simple(&mut rng, 0),
                    2 => {
                        let walls = 1 + rng.below(2);
                        simple(&mut rng, walls)
                    }
                    _ => doors(&mut rng),
                };
                if let Some(w) = made {
                    return w;
                }
            }
        }
    }
}

/// Points for one run: completing scores the level (harder levels more), plus up to half again for
/// speed; a two-step course half done scores a little. A trap scores nothing.
#[allow(clippy::cast_precision_loss)]
fn points(level: usize, complete: bool, progress: u32, steps: usize, ticks: u32, limit: u32) -> f64 {
    let weight = WEIGHTS.get(level - 1).copied().unwrap_or(0.0);
    if complete {
        weight * (1.0 + 0.5 * (1.0 - f64::from(ticks) / f64::from(limit.max(1))))
    } else {
        weight * 0.5 * f64::from(progress) / steps.max(1) as f64
    }
}

/// Runs the IQ test on a brain (base64, as saved).
///
/// # Errors
/// Returns a message when the brain can't be read.
pub fn iq_test(brain_b64: &str) -> Result<IqReport, String> {
    let mut report = IqReport {
        levels: vec![0; LEVELS],
        ..IqReport::default()
    };
    let mut raw = 0.0;
    for level in 1..=LEVELS {
        let limit = LIMITS[level - 1];
        for index in 0..COURSES_PER_LEVEL {
            let course = test_course(level, index);
            let steps = course.goal_or_default().rules.len();
            let seed = u32::try_from(level * 100 + index).unwrap_or(0);
            let o = Race::new(&course.to_json(), brain_b64, seed, limit)?.run();
            if o.complete {
                report.completed += 1;
                report.levels[level - 1] += 1;
            }
            if o.trapped {
                report.trapped += 1;
            } else {
                raw += points(level, o.complete, o.progress, steps, o.ticks, limit);
            }
        }
    }
    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)] // Small and positive.
    let iq = (raw * SCALE).round() as u32;
    report.iq = iq;
    Ok(report)
}

/// The IQ test, for the tablet.
///
/// # Errors
/// Returns a message when the brain can't be read.
#[wasm_bindgen(js_name = iq_test)]
pub fn iq_test_wasm(brain_b64: &str) -> Result<IqReport, String> {
    iq_test(brain_b64)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mlp::{Mlp, ARCHITECTURE};
    use crate::serialize::brain_to_b64;

    #[test]
    fn every_test_course_is_solvable_and_fixed() {
        for level in 1..=LEVELS {
            for index in 0..COURSES_PER_LEVEL {
                let c = test_course(level, index);
                assert!(solvable(&c), "level {level} course {index}");
                assert_eq!(c.to_json(), test_course(level, index).to_json());
            }
        }
        let door = test_course(5, 0);
        assert_eq!(door.goal_or_default().rules.len(), 2);
        assert!(door.objects.iter().any(|o| o.kind == ObjectKind::Door));
        assert!(test_course(1, 0).objects.iter().all(|o| o.kind != ObjectKind::Wall));
    }

    #[test]
    fn box_courses_need_the_long_way_round() {
        use crate::course::{blocked_cells, cell_of, distance_field};
        for index in 0..COURSES_PER_LEVEL {
            let c = test_course(6, index);
            let ball = c.objects.iter().find(|o| o.kind == ObjectKind::Ball).unwrap();
            let pad = c.objects.iter().find(|o| o.kind == ObjectKind::HomePad).unwrap();
            let (b, p) = (cell_of(ball.x, ball.z), cell_of(pad.x, pad.z));
            let walk = distance_field(&blocked_cells(&c), p)[b.0][b.1];
            #[allow(clippy::cast_precision_loss)] // Cells below 20.
            let straight = (b.0.abs_diff(p.0) + b.1.abs_diff(p.1)) as f32;
            assert!(
                walk >= straight + 4.0,
                "course {index}: walk {walk} vs straight {straight}"
            );
        }
    }

    #[test]
    fn random_rings_exit_on_every_side_and_can_be_done() {
        let rings: Vec<Ring> = (0..40).map(ring).collect();
        assert!((0..4).all(|e| rings.iter().any(|r| r.exit == e && r.start == (e + 2) % 4)));
        assert!(rings.iter().all(|r| solvable(&r.world)));
    }

    #[test]
    fn random_forks_open_on_either_side_and_can_be_done() {
        let forks: Vec<Fork> = (0..20).map(fork).collect();
        assert!(forks.iter().any(|f| f.left_open) && forks.iter().any(|f| !f.left_open));
        assert!(forks.iter().all(|f| solvable(&f.world)));
    }

    #[test]
    fn scoring_rewards_harder_faster_and_half_done() {
        assert!(points(3, true, 1, 1, 100, 600) > points(1, true, 1, 1, 100, 300));
        assert!(points(1, true, 1, 1, 50, 300) > points(1, true, 1, 1, 250, 300));
        assert!((points(5, false, 1, 2, 900, 900) - 1.25).abs() < 1e-9);
        assert!(points(2, false, 0, 1, 400, 400).abs() < 1e-9);
    }

    #[test]
    fn same_brain_same_iq_and_bad_brains_refused() {
        let b = brain_to_b64(&Mlp::new(&ARCHITECTURE, &mut Pcg32::new(3)));
        let r = iq_test(&b).unwrap();
        assert_eq!(r, iq_test(&b).unwrap());
        assert_eq!(r.levels().len(), LEVELS);
        assert_eq!(r.levels.iter().sum::<u32>(), r.completed);
        assert!(iq_test("nope").is_err());
        assert_eq!(iq_test_wasm(&b).unwrap(), r);
    }
}
