//! IQ gate (#186, epic #71): IQ rises with training, and varied training out-scores one open room.
//! Runs with the falsification job (`scripted_expert` tests). Also how `iq::SCALE` was chosen.

mod common;

use brainlings_sim::iq::iq_test;
use brainlings_sim::mlp::{Mlp, ARCHITECTURE};
use brainlings_sim::practice::Practicer;
use brainlings_sim::rng::Pcg32;
use brainlings_sim::serialize::brain_to_b64;
use brainlings_sim::shake::Shake;
use brainlings_sim::train::{train, Dataset};
use brainlings_sim::world::World;
use common::{goal_demos, kid_courses};

fn iq(net: &Mlp) -> u32 {
    iq_test(&brain_to_b64(net)).unwrap().iq
}

/// A new Brainling taught `lessons`.
fn taught(seed: u64, lessons: &Dataset) -> Mlp {
    let mut net = Mlp::new(&ARCHITECTURE, &mut Pcg32::new(seed));
    train(&mut net, lessons, &mut Pcg32::new(seed), f64::INFINITY, &mut || 0.0);
    net
}

/// Practice on `stages` in turn (replaying the earlier ones), `runs` each, as a kid trains.
fn practised(net: Mlp, seed: u64, stages: &[World], lessons: &Dataset, runs: u32) -> Mlp {
    let mut net = net;
    for i in 0..stages.len() {
        let mut set = vec![stages[i].clone()];
        set.extend(stages[..i].iter().cloned());
        let mut p = Practicer::with_courses(net, seed + i as u64, set, Shake::Full, lessons.clone()).unwrap();
        p.run(runs);
        net = p.net().clone();
    }
    net
}

/// IQs for one seed: untrained, taught on five varied kid courses, then practised on them; and the
/// same amount of teaching and practice in one open room.
fn run(seed: u64, runs: u32) -> [u32; 5] {
    let courses = kid_courses();
    let mut varied = Dataset::default();
    for (i, c) in courses.iter().enumerate() {
        varied.samples.extend(goal_demos(c, 2, 100 + i as u64).samples);
    }
    let untrained = Mlp::new(&ARCHITECTURE, &mut Pcg32::new(seed));
    let taught_varied = taught(seed, &varied);
    let trained_varied = practised(taught_varied.clone(), seed, &courses, &varied, runs);
    // One open room: the first kid course, ten demonstrations, and all the practice there.
    let room = courses[0].clone();
    let one_room = goal_demos(&room, 10, 100);
    let taught_room = taught(seed, &one_room);
    let trained_room = practised(taught_room, seed, &vec![room; courses.len()], &one_room, runs);
    [
        iq(&untrained),
        iq(&taught_varied),
        iq(&trained_varied),
        iq(&trained_room),
        0,
    ]
}

#[test]
fn scripted_expert_iq_gate() {
    let runs: u32 = std::env::var("BRAINLINGS_PRACTICE")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(2000);
    let seeds = [1_u64, 3, 7, 11];
    let results: Vec<[u32; 5]> = std::thread::scope(|s| {
        let handles: Vec<_> = seeds.iter().map(|&seed| s.spawn(move || run(seed, runs))).collect();
        handles.into_iter().map(|h| h.join().unwrap()).collect()
    });
    for (seed, r) in seeds.iter().zip(&results) {
        println!(
            "IQ gate, seed {seed}: untrained {}, taught (varied) {}, trained (varied) {}, trained (one room) {}",
            r[0], r[1], r[2], r[3]
        );
    }
    let mean = |k: usize| results.iter().map(|r| f64::from(r[k])).sum::<f64>() / 4.0; // four seeds
    let (untrained, taught, trained, room) = (mean(0), mean(1), mean(2), mean(3));
    println!("IQ gate means: untrained {untrained:.0}, taught {taught:.0}, trained {trained:.0}, one room {room:.0}");
    assert!(untrained < 10.0, "an untrained Brainling scores about 0 ({untrained})");
    // Calibration (iq::SCALE): measured 2026-12-07, means 0 / 60 / 99 / 80.
    assert!(
        (70.0..140.0).contains(&trained),
        "a well-trained Brainling scores about 100 ({trained})"
    );
    assert!(taught > untrained, "teaching raises IQ ({untrained} -> {taught})");
    assert!(trained > taught, "practice raises IQ further ({taught} -> {trained})");
    assert!(
        trained > room,
        "varied training out-scores one open room ({trained} vs {room})"
    );
}

/// The box level (#214): teaching boxes raises IQ, and only through that level, since the scale
/// didn't change (levels 1-5 score as before).
#[test]
fn scripted_expert_boxes_raise_iq() {
    let courses = kid_courses();
    let mut kid = Dataset::default();
    for (i, c) in courses.iter().enumerate() {
        kid.samples.extend(goal_demos(c, 2, 100 + i as u64).samples);
    }
    let mut boxes = kid.clone();
    for i in 0..20_u64 {
        boxes
            .samples
            .extend(goal_demos(&brainlings_sim::iq::box_course(i), 2, 300 + i).samples);
    }
    let report = |lessons: &Dataset| iq_test(&brain_to_b64(&taught(1, lessons))).unwrap();
    let (without, with) = (report(&kid), report(&boxes));
    println!(
        "box level: kid courses only IQ {} (boxes {}/6), with boxes IQ {} (boxes {}/6)",
        without.iq, without.levels[5], with.iq, with.levels[5]
    );
    assert!(
        with.levels[5] >= without.levels[5] + 3,
        "box lessons should escape more test boxes"
    );
    assert!(with.iq > without.iq, "and score a higher IQ");
}
