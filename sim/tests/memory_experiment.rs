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
use brainlings_sim::iq::{fork, Fork};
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

/// The Forks level (#223): exploring lessons show. Over four training seeds, Brainlings taught and
/// practised with an exploring teacher escape more unseen forks than ones taught only the way, and
/// clear no less of the IQ test's forks (one run alone swings too much to judge).
#[test]
fn scripted_expert_exploring_shows_on_the_forks_level() {
    let forks: Vec<Fork> = (0..20).map(fork).collect();
    let courses: Vec<World> = forks.iter().map(|f| f.world.clone()).collect();
    let run = |exploring: bool, seed: u64| {
        let mut l = Dataset::default();
        for _ in 0..2 {
            l.samples.extend(lessons(&forks, exploring).samples);
        }
        let mut p = Practicer::with_courses(taught(&l, seed), seed + 1, courses.clone(), Shake::None, l).unwrap();
        p.run(4000);
        let level = iq_test(&brain_to_b64(p.net())).unwrap().levels[6];
        (level, on_forks(p.net()).0)
    };
    let seeds = [1_u64, 3, 7, 11];
    let results: Vec<(bool, u64, (u32, u32))> = std::thread::scope(|s| {
        let handles: Vec<_> = [false, true]
            .iter()
            .flat_map(|&e| seeds.iter().map(move |&seed| (e, seed)))
            .map(|(e, seed)| s.spawn(move || (e, seed, run(e, seed))))
            .collect();
        handles.into_iter().map(|h| h.join().unwrap()).collect()
    });
    let total = |e: bool| {
        results
            .iter()
            .filter(|r| r.0 == e)
            .fold((0, 0), |a, r| (a.0 + r.2 .0, a.1 + r.2 .1))
    };
    for r in &results {
        println!(
            "forks, {} seed {}: IQ forks level {}/6, unseen forks {}/100",
            if r.0 { "exploring" } else { "the way" },
            r.1,
            r.2 .0,
            r.2 .1
        );
    }
    let (knowing, exploring) = (total(false), total(true));
    println!(
        "forks totals over 4 seeds: the way {}/24 level, {}/400 unseen; exploring {}/24 level, {}/400 unseen",
        knowing.0, knowing.1, exploring.0, exploring.1
    );
    // Since training averages its weights (#245), both teachings nearly clear the six-course level
    // (22/24 each); exploring still escapes clearly more unseen forks (359 vs 322 of 400).
    assert!(
        exploring.0 >= knowing.0,
        "exploring lessons shouldn't clear less of the forks level"
    );
    assert!(
        exploring.1 >= knowing.1 + 20,
        "exploring lessons should escape more unseen forks"
    );
}
