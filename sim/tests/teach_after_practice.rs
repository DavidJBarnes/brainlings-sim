//! Teach after practice (#94): a lesson must add to what practice learned, not erase it.

mod common;

use brainlings_sim::course::generate_varied;
use brainlings_sim::mlp::{Mlp, ARCHITECTURE};
use brainlings_sim::practice::{success_rate, Practicer};
use brainlings_sim::rng::Pcg32;
use brainlings_sim::shake::Shake;
use brainlings_sim::train::{accuracy, train, train_for, FINE_TUNE_EPOCHS};
use brainlings_sim::world::World;
use common::goal_demos;

#[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
fn rate(net: &Mlp, course: &World) -> u32 {
    (success_rate(net, course, Shake::Full, 80, 77) * 100.0).round() as u32
}

/// Measured over seeds 11-13 (#94); see `FINE_TUNE_EPOCHS`.
#[test]
fn scripted_expert_teach_after_practice() {
    let seed: u64 = std::env::var("BRAINLINGS_SEED")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(11);
    let (a, b) = (generate_varied(101), generate_varied(202));
    let lessons_a = goal_demos(&a, 3, 1);
    let lessons_b = goal_demos(&b, 3, 2);
    let mut all = lessons_a.clone();
    all.samples.extend(lessons_b.samples.iter().cloned());
    let mut taught = Mlp::new(&ARCHITECTURE, &mut Pcg32::new(seed));
    train(
        &mut taught,
        &lessons_a,
        &mut Pcg32::new(seed),
        f64::INFINITY,
        &mut || 0.0,
    );
    let mut p = Practicer::with_courses(taught, seed, vec![a.clone()], Shake::Full, lessons_a).unwrap();
    p.run(1500);
    let practised = p.net().clone();
    let mut n = practised.clone();
    train_for(
        &mut n,
        &all,
        &mut Pcg32::new(seed),
        FINE_TUNE_EPOCHS,
        f64::INFINITY,
        &mut || 0.0,
    );
    let (before, after) = (rate(&practised, &a), rate(&n, &a));
    let (fit_before, fit_after) = (accuracy(&practised, &lessons_b), accuracy(&n, &lessons_b));
    println!("teach after practice: A {before}% -> {after}%, fit to the new lessons {fit_before:.2} -> {fit_after:.2}");
    assert!(
        after * 10 >= before * 9,
        "a lesson keeps 90% of practice ({before}% -> {after}%)"
    );
    assert!(
        fit_after > fit_before + 0.03,
        "the lesson is learned ({fit_before:.2} -> {fit_after:.2})"
    );
}
