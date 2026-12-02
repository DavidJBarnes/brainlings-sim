//! Phase 2 gate (#87): a Brainling trained on five kid-style courses must clearly beat the same
//! Brainling with demonstrations alone on 100 courses it has never seen. Runs with the
//! falsification job (`scripted_expert` tests).

mod common;

use brainlings_sim::course::{generate_varied, solvable, UNSEEN_START};
use brainlings_sim::goal::{Condition, Effect, Goal, Rule};
use brainlings_sim::mlp::{Mlp, ARCHITECTURE};
use brainlings_sim::practice::{success_rate, Practicer};
use brainlings_sim::rng::Pcg32;
use brainlings_sim::shake::Shake;
use brainlings_sim::train::{train, Dataset};
use brainlings_sim::world::{Colour, EditOp, ObjectKind, Symbol, World};
use common::goal_demos;

/// A course from objects `(kind, x, z, colour, symbol)`, a start cell and a goal.
fn course(objects: &[(ObjectKind, i32, i32, Colour, Symbol)], start: (f32, f32), goal: &[(Colour, Symbol)]) -> World {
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
    assert!(solvable(&w));
    w
}

/// Five courses a kid might build: an open room, walls, ghosts, two balls, and a decoy.
fn kid_courses() -> Vec<World> {
    use Colour::{Blue, Green, Red, Yellow};
    use ObjectKind::{Ball, HomePad, Spooky, Wall};
    use Symbol::{Heart, Moon, Star, Sun};
    let r = Red;
    let s = Star;
    let wall_line: Vec<_> = (5..15).map(|z| (Wall, 10, z, r, s)).collect();
    let mut walls = vec![(Ball, 4, 10, Green, s), (HomePad, 16, 10, r, Heart)];
    walls.extend(wall_line);
    vec![
        course(
            &[(Ball, 14, 5, Blue, s), (HomePad, 5, 14, r, Moon)],
            (10.5, 10.5),
            &[(Blue, Moon)],
        ),
        course(&walls, (4.5, 15.5), &[(Green, Heart)]),
        course(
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
        course(
            &[
                (Ball, 4, 15, Red, s),
                (Ball, 15, 4, Blue, s),
                (HomePad, 4, 4, r, Star),
                (HomePad, 15, 15, r, Moon),
            ],
            (10.5, 10.5),
            &[(Red, Star), (Blue, Moon)],
        ),
        course(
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

/// Completions out of 100 unseen generated courses, one attempt each.
#[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)] // A count up to 100.
fn unseen(net: &Mlp) -> u32 {
    (0..100)
        .map(|i| success_rate(net, &generate_varied(UNSEEN_START + i), Shake::None, 1, i) as u32)
        .sum()
}

/// Demonstrations alone, then after training on the kid courses: completions on 100 unseen courses.
fn gate_run(seed: u64, runs: u32) -> (u32, u32) {
    let courses = kid_courses();
    // Two demonstrations per course, as a kid would show them.
    let mut lessons = Dataset::default();
    for (i, c) in courses.iter().enumerate() {
        lessons.samples.extend(goal_demos(c, 2, 100 + i as u64).samples);
    }
    let mut taught = Mlp::new(&ARCHITECTURE, &mut Pcg32::new(seed));
    train(&mut taught, &lessons, &mut Pcg32::new(seed), f64::INFINITY, &mut || 0.0);
    let demos_only = unseen(&taught);
    // Train course after course, replaying the earlier ones.
    let mut net = taught;
    for i in 0..courses.len() {
        let mut set = vec![courses[i].clone()];
        set.extend(courses[..i].iter().cloned());
        let mut p = Practicer::with_courses(net, seed + i as u64, set, Shake::Full, lessons.clone()).unwrap();
        p.run(runs);
        net = p.net().clone();
    }
    (demos_only, unseen(&net))
}

/// One seed swings by 10+ points (training and evaluation are both stochastic), so the gate
/// averages four seeds, run in parallel. Measured (#87, #114): mean gain +20 to +24 points,
/// individual seeds +10 to +29.
#[test]
fn scripted_expert_phase2_gate() {
    let runs: u32 = std::env::var("BRAINLINGS_PRACTICE")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(2000);
    let seeds = [1_u64, 3, 7, 11];
    let results: Vec<(u64, u32, u32)> = std::thread::scope(|s| {
        let handles: Vec<_> = seeds
            .iter()
            .map(|&seed| {
                s.spawn(move || {
                    let (demos, trained) = gate_run(seed, runs);
                    (seed, demos, trained)
                })
            })
            .collect();
        handles.into_iter().map(|h| h.join().unwrap()).collect()
    });
    for (seed, demos, trained) in &results {
        println!("phase 2 gate, seed {seed}: unseen courses, demos alone {demos}%, after training on 5 kid courses {trained}%");
    }
    let gains: Vec<i64> = results.iter().map(|&(_, d, t)| i64::from(t) - i64::from(d)).collect();
    let mean = gains.iter().sum::<i64>() / i64::try_from(gains.len()).unwrap();
    println!("phase 2 gate: mean gain {mean} points over seeds {seeds:?}");
    assert!(
        mean >= 15,
        "training on kid courses must beat demos alone by 15+ points on average ({gains:?})"
    );
    assert!(gains.iter().all(|&g| g > 0), "every seed must improve ({gains:?})");
}
