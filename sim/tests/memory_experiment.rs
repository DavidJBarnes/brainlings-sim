//! Experiment (#218): which skills need memory? A fork with a hidden dead end: the Brainling starts
//! carrying the ball in a corridor, the star pad is straight ahead behind a wall (the nose points
//! into it); at a junction two identical branches go left and right and turn up; only one reaches
//! the pad, and which one is random. From the junction they look the same.
//!
//! Not part of CI: `cargo test --release --test memory_experiment -- --ignored --nocapture`

mod common;

use brainlings_sim::brainling::{apply, Action};
use brainlings_sim::goal::advance;
use brainlings_sim::iq::iq_test;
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

/// A fork course and where its dead end is.
struct Fork {
    world: World,
    /// The correct branch is the left one.
    left_open: bool,
    /// The centre of the left branch's top (the dead end when the right is open).
    left_top: (f32, f32),
}

#[allow(clippy::cast_possible_wrap, clippy::cast_sign_loss, clippy::cast_precision_loss)]
fn fork(seed: u64) -> Fork {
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
    let left_open = rng.below(2) == 0;
    carve(sx, sx + 1, jz, 18); // stem
    carve(lx, rx + 1, jz, jz + 1); // junction
    let (good, bad) = if left_open { (lx, rx) } else { (rx, lx) };
    carve(good, good + 1, 1, jz); // the open branch reaches the top corridor
    carve(bad, bad + 1, 4, jz); // the dead end stops short of it
    let (a, b) = if left_open { (lx, sx + 1) } else { (sx, rx + 1) };
    carve(a, b, 1, 2); // top corridor, from the open branch to the pad
    let mut w = World::default();
    w.edit(&EditOp::MoveAvatar { x: 19.5, z: 19.5 }).unwrap();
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
    assert!(brainlings_sim::course::solvable(&w), "fork {seed}");
    Fork {
        world: w,
        left_open,
        left_top: (lx as f32 + 1.0, 4.5),
    }
}

/// Records a demonstration by `teacher` (`state` is its memory); none when it doesn't finish.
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

/// The exploring teacher: always tries the left branch first; at a dead end, walks back and takes
/// the other one. (A teacher with memory; can a Brainling without memory copy it?)
fn explorer(f: &Fork) -> impl FnMut(&World) -> Action + '_ {
    let mut checked_left = f.left_open;
    move |w: &World| {
        if !checked_left {
            let b = &w.brainling;
            if (b.x - f.left_top.0).hypot(b.z - f.left_top.1) < 0.8 {
                checked_left = true;
            } else if w.brainling.holding.is_some() {
                return path_step(w, f.left_top.0, f.left_top.1);
            }
        }
        goal_expert(w)
    }
}

fn lessons(forks: &[Fork], exploring: bool) -> Dataset {
    let mut d = Dataset::default();
    for f in forks {
        let made = if exploring {
            demo(&f.world, &mut explorer(f))
        } else {
            demo(&f.world, &mut goal_expert)
        };
        d.samples.extend(made.expect("a teacher that finishes").samples);
    }
    d
}

fn taught(lessons: &Dataset, seed: u64) -> Mlp {
    let mut net = Mlp::new(&ARCHITECTURE, &mut Pcg32::new(seed));
    train(&mut net, lessons, &mut Pcg32::new(seed), f64::INFINITY, &mut || 0.0);
    net
}

/// Escapes on 100 unseen forks, split by which side was open (left, right).
fn on_forks(net: &Mlp) -> (u32, u32, u32) {
    let b = brain_to_b64(net);
    let (mut left, mut right) = (0, 0);
    for i in 0..100_u64 {
        let f = fork(9_000_000 + i);
        let ok = Race::new(&f.world.to_json(), &b, u32::try_from(i).unwrap(), 900)
            .unwrap()
            .run()
            .complete;
        if f.left_open {
            left += u32::from(ok);
        } else {
            right += u32::from(ok);
        }
    }
    (left + right, left, right)
}

fn report(label: &str, net: &Mlp) {
    let (all, left, right) = on_forks(net);
    let lefts = (0..100_u64).filter(|i| fork(9_000_000 + i).left_open).count();
    println!(
        "{label}: forks {all}/100 (open on the left {left}/{lefts}, on the right {right}/{}), IQ {}",
        100 - lefts,
        iq_test(&brain_to_b64(net)).unwrap().iq
    );
}

#[test]
#[ignore = "experiment (#218), run by hand"]
fn memory_experiment() {
    let train_forks: Vec<Fork> = (0..20).map(fork).collect();
    let open_left = train_forks.iter().filter(|f| f.left_open).count();
    println!(
        "training forks: {open_left} open on the left, {} on the right",
        20 - open_left
    );
    // A well-trained Brainling that has never seen a fork.
    let kids = kid_courses();
    let mut kid = Dataset::default();
    for (i, c) in kids.iter().enumerate() {
        kid.samples.extend(goal_demos(c, 2, 100 + i as u64).samples);
    }
    let mut p = Practicer::with_courses(taught(&kid, 1), 1, kids, Shake::Full, kid.clone()).unwrap();
    p.run(4000);
    report("(0) trained on kid courses, no forks", p.net());
    let courses: Vec<World> = train_forks.iter().map(|f| f.world.clone()).collect();
    for (label, exploring) in [
        ("(a) a teacher that knows the way", false),
        ("(b) an exploring teacher", true),
    ] {
        let mut l = Dataset::default();
        for _ in 0..2 {
            l.samples.extend(lessons(&train_forks, exploring).samples);
        }
        let net = taught(&l, 1);
        report(&format!("{label}, taught"), &net);
        let mut p = Practicer::with_courses(net, 2, courses.clone(), Shake::None, l).unwrap();
        p.run(4000);
        report(&format!("{label}, taught + practised"), p.net());
    }
}
