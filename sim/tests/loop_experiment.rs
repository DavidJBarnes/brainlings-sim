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
use brainlings_sim::iq::{ring, Ring};
use brainlings_sim::mlp::{Mlp, ARCHITECTURE};
use brainlings_sim::practice::Practicer;
use brainlings_sim::race::Race;
use brainlings_sim::rng::Pcg32;
use brainlings_sim::sensors::observe;
use brainlings_sim::serialize::brain_to_b64;
use brainlings_sim::shake::Shake;
use brainlings_sim::train::{train, Dataset, SampleKind};
use brainlings_sim::world::World;
use common::{goal_demos, goal_expert, kid_courses, path_step};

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

/// Its score on the IQ test's Loops level (#232), out of 6.
fn on_level(net: &Mlp) -> u32 {
    brainlings_sim::iq::iq_test(&brain_to_b64(net)).unwrap().levels[7]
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
    println!(
        "(0) trained on kid courses, no rings: rings {d}/100, circled without leaving {c}, IQ level {}/6",
        on_level(p.net())
    );
    let results: Vec<(&str, u64, (u32, u32), (u32, u32), u32)> = std::thread::scope(|s| {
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
                    (label, seed, after_teaching, on_rings(p.net()), on_level(p.net()))
                })
            })
            .collect();
        handles.into_iter().map(|h| h.join().unwrap()).collect()
    });
    for (label, seed, t, p, level) in results {
        println!(
            "{label}, seed {seed}: taught {}/100 (circled {}), + practice {}/100 (circled {}), IQ level {level}/6",
            t.0, t.1, p.0, p.1
        );
    }
}
