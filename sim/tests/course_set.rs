//! Course-set training (#86): teach a course, practise it, then move on to a second course while
//! replaying the first. Runs with the falsification job (`scripted_expert` tests).

mod common;

use brainlings_sim::course::generate_varied;
use brainlings_sim::mlp::{Mlp, ARCHITECTURE};
use brainlings_sim::practice::{success_rate, Practicer};
use brainlings_sim::rng::Pcg32;
use brainlings_sim::shake::Shake;
use brainlings_sim::train::{train, Dataset};
use brainlings_sim::world::World;
use common::goal_demos;

#[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)] // A rate in 0..=1.
fn rate(net: &Mlp, course: &World) -> u32 {
    (success_rate(net, course, Shake::Full, 80, 77) * 100.0).round() as u32
}

fn practise(net: &Mlp, courses: &[World], lessons: &Dataset, runs: u32, seed: u64) -> Mlp {
    let mut p = Practicer::with_courses(net.clone(), seed, courses.to_vec(), Shake::Full, lessons.clone()).unwrap();
    p.run(runs);
    p.net().clone()
}

/// Measured over seeds 7, 11, 12, 13 (#86): after practising A and then B with A replayed,
/// A 96-99% and B 88-96% on shaken-up attempts.
#[test]
fn scripted_expert_course_set_training() {
    let seed: u64 = std::env::var("BRAINLINGS_SEED")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(7);
    let runs: u32 = std::env::var("BRAINLINGS_PRACTICE")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(1500);
    let (a, b) = (generate_varied(101), generate_varied(202));
    let lessons_a = goal_demos(&a, 3, 1);
    let mut lessons = lessons_a.clone();
    lessons.samples.extend(goal_demos(&b, 3, 2).samples);
    // Teach A (three demonstrations), as the game does before training.
    let mut taught = Mlp::new(&ARCHITECTURE, &mut Pcg32::new(seed));
    train(
        &mut taught,
        &lessons_a,
        &mut Pcg32::new(seed),
        f64::INFINITY,
        &mut || 0.0,
    );
    let on_a = practise(&taught, std::slice::from_ref(&a), &lessons_a, runs, seed);
    let on_b = practise(&on_a, &[b.clone(), a.clone()], &lessons, runs, seed + 1);
    let (taught_a, a1, b1, a2, b2) = (
        rate(&taught, &a),
        rate(&on_a, &a),
        rate(&on_a, &b),
        rate(&on_b, &a),
        rate(&on_b, &b),
    );
    println!("course set: taught A {taught_a}%; practised A: A {a1}% B {b1}%; then B with A replayed: A {a2}% B {b2}%");
    assert!(a1 >= taught_a, "practice must not make A worse ({taught_a}% -> {a1}%)");
    assert!(a2 >= 85, "replaying A keeps it ({a2}%)");
    assert!(b2 >= 75, "training on B learns it ({b2}%)");
}
