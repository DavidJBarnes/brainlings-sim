//! Experiment (#212): can a Brainling learn to escape a box the long way round? Not part of CI:
//! `BLIP=<brain.b64> cargo test --release --test box_experiment -- --ignored --nocapture`

mod common;

use brainlings_sim::iq::box_course;
use brainlings_sim::iq::iq_test;
use brainlings_sim::mlp::{Mlp, ARCHITECTURE};
use brainlings_sim::practice::Practicer;
use brainlings_sim::race::Race;
use brainlings_sim::rng::Pcg32;
use brainlings_sim::serialize::brain_to_b64;
use brainlings_sim::shake::Shake;
use brainlings_sim::train::{train, Dataset};
use brainlings_sim::world::World;
use common::{goal_demos, kid_courses};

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
