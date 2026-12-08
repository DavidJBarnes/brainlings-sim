//! Experiment (#230): loop mazes. The Brainling starts in a corridor that loops around a solid
//! island; the star is just outside on its side (the nose points into the wall); the only exit is
//! on the far side, hidden behind the island. Does going round need memory?
//!
//! Not part of CI: `cargo test --release --test loop_experiment -- --ignored --nocapture`

// Small cell counts and short geometry names in an experiment.
#![allow(
    clippy::cast_possible_wrap,
    clippy::cast_sign_loss,
    clippy::cast_precision_loss,
    clippy::too_many_lines,
    clippy::many_single_char_names,
    clippy::type_complexity
)]

mod common;

use brainlings_sim::brainling::{apply, Action};
use brainlings_sim::goal::advance;
use brainlings_sim::mlp::{Mlp, ARCHITECTURE};
use brainlings_sim::practice::Practicer;
use brainlings_sim::race::Race;
use brainlings_sim::rng::Pcg32;
use brainlings_sim::sensors::observe;
use brainlings_sim::serialize::brain_to_b64;
use brainlings_sim::shake::Shake;
use brainlings_sim::train::{train, Dataset, SampleKind};
use brainlings_sim::world::{Colour, EditOp, ObjectKind, Symbol, World};
use common::{goal_demos, goal_expert, kid_courses, path_step};

struct Ring {
    world: World,
    /// Corridor corners, clockwise: top-left, top-right, bottom-right, bottom-left.
    corners: [(f32, f32); 4],
    /// The side the exit is on (0 top, 1 right, 2 bottom, 3 left) and the side the start is on.
    exit: usize,
    start: usize,
    centre: (f32, f32),
}

#[allow(
    clippy::cast_possible_wrap,
    clippy::cast_sign_loss,
    clippy::cast_precision_loss,
    clippy::too_many_lines
)]
fn ring(seed: u64) -> Ring {
    let mut rng = Pcg32::with_stream(seed, 99_000);
    let is = 4 + rng.below(3) as i32; // island side
    let s = is + 6; // outer square side, walls included
    let ox = 3 + rng.below((20 - s - 6 + 1) as u32) as i32;
    let oz = 3 + rng.below((20 - s - 6 + 1) as u32) as i32;
    let exit = rng.below(4) as usize;
    let start = (exit + 2) % 4;
    let mut w = World::default();
    let _ = w.edit(&EditOp::MoveAvatar { x: 19.5, z: 19.5 });
    let mid = s / 2;
    // The start, in the corridor's middle on the start side, facing the outer wall (and the star).
    let (sx, sz, heading) = match start {
        0 => (ox + mid, oz + 1, -std::f32::consts::FRAC_PI_2),
        1 => (ox + s - 2, oz + mid, 0.0),
        2 => (ox + mid, oz + s - 2, std::f32::consts::FRAC_PI_2),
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
    for i in 0..s {
        for (x, z, side) in [
            (ox + i, oz, 0),
            (ox + s - 1, oz + i, 1),
            (ox + i, oz + s - 1, 2),
            (ox, oz + i, 3),
        ] {
            let gap = side == exit && (i == mid || i == mid - 1);
            if !gap {
                wall(&mut w, x, z);
            }
        }
    }
    for x in ox + 3..ox + 3 + is {
        for z in oz + 3..oz + 3 + is {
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
        1 => (ox + s + 1, oz + mid),
        2 => (ox + mid, oz + s + 1),
        _ => (ox - 2, oz + mid),
    };
    let _ = w.edit(&EditOp::Place {
        kind: ObjectKind::HomePad,
        x: px,
        z: pz,
        colour: Colour::Red,
        symbol: Symbol::Star,
    });
    assert!(brainlings_sim::course::solvable(&w), "ring {seed}");
    let (a, b) = (ox as f32 + 2.0, (ox + s) as f32 - 2.0);
    let (c, d) = (oz as f32 + 2.0, (oz + s) as f32 - 2.0);
    Ring {
        world: w,
        corners: [(a, c), (b, c), (b, d), (a, d)],
        exit,
        start,
        centre: (f32::midpoint(a, b), f32::midpoint(c, d)),
    }
}

/// The systematic teacher: always goes round clockwise, corner to corner, and heads for the star
/// once it reaches the exit's side.
fn systematic(r: &Ring) -> impl FnMut(&World) -> Action + '_ {
    let mut next = (r.start + 1) % 4;
    move |w: &World| {
        if w.brainling.holding.is_some() && next != r.exit {
            let (tx, tz) = r.corners[next];
            if (w.brainling.x - tx).hypot(w.brainling.z - tz) < 0.6 {
                next = (next + 1) % 4;
            } else {
                return path_step(w, tx, tz);
            }
        }
        goal_expert(w)
    }
}

fn demo(course: &World, teacher: &mut dyn FnMut(&World) -> Action) -> Option<Dataset> {
    let mut w = course.clone();
    let mut d = Dataset::default();
    for _ in 0..1500 {
        let (obs, _) = observe(&w);
        let a = teacher(&w);
        apply(&mut w, a);
        advance(&mut w);
        d.push(&obs, a, SampleKind::Demo);
        if w.complete() {
            return Some(d);
        }
    }
    None
}

fn taught(lessons: &Dataset, seed: u64) -> Mlp {
    let mut net = Mlp::new(&ARCHITECTURE, &mut Pcg32::new(seed));
    train(&mut net, lessons, &mut Pcg32::new(seed), f64::INFINITY, &mut || 0.0);
    net
}

/// On 100 unseen rings: completed, and runs that went more than a lap round without getting out.
fn on_rings(net: &Mlp) -> (u32, u32) {
    let b = brain_to_b64(net);
    let (mut done, mut circled) = (0, 0);
    for i in 0..100_u64 {
        let r = ring(7_000_000 + i);
        let mut race = Race::new(&r.world.to_json(), &b, u32::try_from(i).unwrap(), 900).unwrap();
        let (mut total, mut last) = (0.0_f32, None::<f32>);
        while let Some(t) = race.step() {
            let a = (t.brainling_z() - r.centre.1).atan2(t.brainling_x() - r.centre.0);
            if let Some(l) = last {
                let mut d = a - l;
                if d > std::f32::consts::PI {
                    d -= std::f32::consts::TAU;
                } else if d < -std::f32::consts::PI {
                    d += std::f32::consts::TAU;
                }
                total += d;
            }
            last = Some(a);
        }
        let ok = race.outcome().complete;
        done += u32::from(ok);
        circled += u32::from(!ok && total.abs() > std::f32::consts::TAU);
    }
    (done, circled)
}

#[test]
#[ignore = "experiment (#230), run by hand"]
fn loop_experiment() {
    let rings: Vec<Ring> = (0..20).map(ring).collect();
    let courses: Vec<World> = rings.iter().map(|r| r.world.clone()).collect();
    // A well-trained Brainling that never saw a ring.
    let kids = kid_courses();
    let mut kid = Dataset::default();
    for (i, c) in kids.iter().enumerate() {
        kid.samples.extend(goal_demos(c, 2, 100 + i as u64).samples);
    }
    let mut p = Practicer::with_courses(taught(&kid, 1), 1, kids, Shake::Full, kid.clone()).unwrap();
    p.run(4000);
    let (d, c) = on_rings(p.net());
    println!("(0) trained on kid courses, no rings: rings {d}/100, circled without leaving {c}");
    let results: Vec<(&str, u64, (u32, u32), (u32, u32))> = std::thread::scope(|s| {
        let handles: Vec<_> = [("(a) the shorter way", false), ("(b) always the same way round", true)]
            .into_iter()
            .flat_map(|t| [1_u64, 7].map(move |seed| (t, seed)))
            .map(|((label, system), seed)| {
                let (rings, courses) = (&rings, &courses);
                s.spawn(move || {
                    let mut l = Dataset::default();
                    for _ in 0..2 {
                        for r in rings {
                            let made = if system {
                                demo(&r.world, &mut systematic(r))
                            } else {
                                demo(&r.world, &mut goal_expert)
                            };
                            l.samples.extend(made.expect("a teacher that finishes").samples);
                        }
                    }
                    let net = taught(&l, seed);
                    let after_teaching = on_rings(&net);
                    let mut p = Practicer::with_courses(net, seed + 1, courses.clone(), Shake::None, l).unwrap();
                    p.run(4000);
                    (label, seed, after_teaching, on_rings(p.net()))
                })
            })
            .collect();
        handles.into_iter().map(|h| h.join().unwrap()).collect()
    });
    for (label, seed, t, p) in results {
        println!(
            "{label}, seed {seed}: taught {}/100 (circled {}), + practice {}/100 (circled {})",
            t.0, t.1, p.0, p.1
        );
    }
}
