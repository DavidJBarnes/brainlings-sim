//! Experiment (#212): can a Brainling learn to escape a box the long way round? Not part of CI:
//! `BLIP=<brain.b64> cargo test --release --test box_experiment -- --ignored --nocapture`

mod common;

use brainlings_sim::course::solvable;
use brainlings_sim::iq::iq_test;
use brainlings_sim::mlp::{Mlp, ARCHITECTURE};
use brainlings_sim::practice::Practicer;
use brainlings_sim::race::Race;
use brainlings_sim::rng::Pcg32;
use brainlings_sim::serialize::brain_to_b64;
use brainlings_sim::shake::Shake;
use brainlings_sim::train::{train, Dataset};
use brainlings_sim::world::{Colour, EditOp, ObjectKind, Symbol, World};
use common::{goal_demos, kid_courses};

fn place(w: &mut World, kind: ObjectKind, x: i32, z: i32) -> bool {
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
                place(&mut w, ObjectKind::Wall, x, z);
            }
        }
    }
    let (px, pz) = match side {
        0 => (x1 + 2, z0 + mid),
        1 => (x0 - 2, z0 + mid),
        2 => (x0 + mid, z1 + 2),
        _ => (x0 + mid, z0 - 2),
    };
    if !(0..20).contains(&px) || !(0..20).contains(&pz) || !place(&mut w, ObjectKind::HomePad, px, pz) {
        return None;
    }
    let bx = x0 + 1 + rng.below((s - 2) as u32) as i32;
    let bz = z0 + 1 + rng.below((s - 2) as u32) as i32;
    if !place(&mut w, ObjectKind::Ball, bx, bz) {
        return None;
    }
    solvable(&w).then_some(w)
}

fn box_course(seed: u64) -> World {
    let mut attempt = 0;
    loop {
        let mut rng = Pcg32::with_stream(seed, 77_000 + attempt);
        attempt += 1;
        if let Some(w) = try_box(&mut rng) {
            return w;
        }
    }
}

/// Completions of `brain` on 100 unseen boxes (one attempt each, as a Try).
fn on_boxes(brain: &str) -> u32 {
    (0..100_u64)
        .map(|i| {
            let w = box_course(5_000_000 + i).to_json();
            u32::from(
                Race::new(&w, brain, u32::try_from(i).unwrap(), 600)
                    .unwrap()
                    .run()
                    .complete,
            )
        })
        .sum()
}

fn taught(lessons: &Dataset, seed: u64) -> Mlp {
    let mut net = Mlp::new(&ARCHITECTURE, &mut Pcg32::new(seed));
    train(&mut net, lessons, &mut Pcg32::new(seed), f64::INFINITY, &mut || 0.0);
    net
}

fn report(label: &str, net: &Mlp) {
    let b = brain_to_b64(net);
    println!("{label}: boxes {}/100, IQ {}", on_boxes(&b), iq_test(&b).unwrap().iq);
}

#[test]
#[ignore = "experiment (#212), run by hand"]
fn box_escape_experiment() {
    // (a) The real Blip.
    if let Ok(path) = std::env::var("BLIP") {
        let b = std::fs::read_to_string(path).unwrap().trim().to_owned();
        println!(
            "(a) real Blip: boxes {}/100, IQ {}",
            on_boxes(&b),
            iq_test(&b).unwrap().iq
        );
    }
    // (c) The usual well-trained Brainling: varied kid courses, taught and practised.
    let kids = kid_courses();
    let mut kid_lessons = Dataset::default();
    for (i, c) in kids.iter().enumerate() {
        kid_lessons.samples.extend(goal_demos(c, 2, 100 + i as u64).samples);
    }
    let mut p = Practicer::with_courses(
        taught(&kid_lessons, 1),
        1,
        kids.clone(),
        Shake::Full,
        kid_lessons.clone(),
    )
    .unwrap();
    p.run(4000);
    report("(c) trained on 5 kid courses", p.net());
    // (b) Taught on boxes: 20 training boxes, 2 demonstrations each; then practice on them.
    let boxes: Vec<World> = (0..20).map(box_course).collect();
    let mut box_lessons = Dataset::default();
    for (i, c) in boxes.iter().enumerate() {
        box_lessons.samples.extend(goal_demos(c, 2, 300 + i as u64).samples);
    }
    let box_taught = taught(&box_lessons, 1);
    report("(b1) taught on 20 boxes", &box_taught);
    let mut p = Practicer::with_courses(box_taught, 2, boxes.clone(), Shake::Full, box_lessons.clone()).unwrap();
    p.run(4000);
    report("(b2) taught + practised on 20 boxes", p.net());
    // (d) Both: kid courses and boxes.
    let mut both = kid_lessons.clone();
    both.samples.extend(box_lessons.samples.iter().cloned());
    let mut all = kids;
    all.extend(boxes);
    let mut p = Practicer::with_courses(taught(&both, 1), 3, all, Shake::Full, both).unwrap();
    p.run(6000);
    report("(d) kid courses + boxes, taught and practised", p.net());
}
