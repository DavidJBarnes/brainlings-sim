//! Makes the reference Brainlings (#189): brains at known IQs, from untrained to well trained, that
//! the server uses to suggest an IQ for each kid-made course. Run when the simulation's brain or
//! IQ test changes (the server checks every stored IQ still matches):
//!
//! `cargo test --release --manifest-path sim/Cargo.toml --test reference_brains -- --ignored`

mod common;

use brainlings_sim::iq::iq_test;
use brainlings_sim::mlp::{Mlp, ARCHITECTURE};
use brainlings_sim::practice::Practicer;
use brainlings_sim::rng::Pcg32;
use brainlings_sim::serialize::brain_to_b64;
use brainlings_sim::shake::Shake;
use brainlings_sim::train::{train, Dataset};
use common::{goal_demos, kid_courses};

/// Taught `demos` demonstrations on each of the first `courses` kid courses.
fn taught_on(courses: usize, demos: u32) -> (Mlp, Dataset) {
    let mut lessons = Dataset::default();
    for (i, c) in kid_courses().iter().enumerate().take(courses) {
        lessons.samples.extend(goal_demos(c, demos, 100 + i as u64).samples);
    }
    let mut net = Mlp::new(&ARCHITECTURE, &mut Pcg32::new(1));
    train(&mut net, &lessons, &mut Pcg32::new(1), f64::INFINITY, &mut || 0.0);
    (net, lessons)
}

fn practised(net: Mlp, lessons: &Dataset, runs: u32, courses: usize) -> Mlp {
    let courses: Vec<_> = kid_courses().into_iter().take(courses).collect();
    let mut net = net;
    for i in 0..courses.len() {
        let mut set = vec![courses[i].clone()];
        set.extend(courses[..i].iter().cloned());
        let mut p = Practicer::with_courses(net, 1 + i as u64, set, Shake::Full, lessons.clone()).unwrap();
        p.run(runs);
        net = p.net().clone();
    }
    net
}

#[test]
#[ignore = "writes server/reference/brains.json; run by hand"]
fn make_reference_brains() {
    // (kid courses taught on, demonstrations each, practice runs per course): measured to spread
    // from IQ 0 to about 100 (#189).
    let recipes: [(usize, u32, u32); 7] = [
        (1, 2, 300),
        (1, 1, 0),
        (2, 2, 0),
        (5, 2, 0),
        (5, 2, 120),
        (5, 2, 180),
        (5, 3, 2000),
    ];
    let mut brains = vec![Mlp::new(&ARCHITECTURE, &mut Pcg32::new(1))];
    brains.extend(std::thread::scope(|s| {
        let handles: Vec<_> = recipes
            .iter()
            .map(|&(courses, demos, runs)| {
                s.spawn(move || {
                    let (net, lessons) = taught_on(courses, demos);
                    if runs > 0 {
                        practised(net, &lessons, runs, courses)
                    } else {
                        net
                    }
                })
            })
            .collect();
        handles.into_iter().map(|h| h.join().unwrap()).collect::<Vec<_>>()
    }));
    let mut refs: Vec<(u32, String)> = brains
        .iter()
        .map(|b| {
            let b64 = brain_to_b64(b);
            (iq_test(&b64).unwrap().iq, b64)
        })
        .collect();
    refs.sort_by_key(|r| r.0);
    for (iq, _) in &refs {
        println!("reference Brainling: IQ {iq}");
    }
    let json: Vec<_> = refs
        .iter()
        .map(|(iq, brain)| serde_json::json!({ "iq": iq, "brain": brain }))
        .collect();
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../server/reference/brains.json");
    std::fs::create_dir_all(std::path::Path::new(path).parent().unwrap()).unwrap();
    std::fs::write(path, serde_json::to_string_pretty(&json).unwrap() + "\n").unwrap();
}
