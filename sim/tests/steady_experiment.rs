//! Experiment (#245): does retraining after every lesson make IQ jump around, and what steadies it?
//!
//! A kid teaches lesson by lesson (one demonstration on one of five kid courses each); after each
//! lesson the brain is retrained from where it was, as the tablet does (a fresh optimizer, a few
//! passes), and its IQ measured. Not part of CI:
//! `cargo test --release --test steady_experiment -- --ignored --nocapture`

#![allow(clippy::cast_precision_loss)] // Small counts in an experiment.

mod common;

use brainlings_sim::brainling::NUM_ACTIONS;
use brainlings_sim::iq::iq_test;
use brainlings_sim::mlp::{softmax, Adam, Mlp, ARCHITECTURE};
use brainlings_sim::rng::Pcg32;
use brainlings_sim::serialize::brain_to_b64;
use brainlings_sim::train::{Dataset, BATCH_SIZE};
use common::{goal_demos, kid_courses};

#[derive(Clone, Copy, Debug)]
enum Variant {
    /// What the tablet does: `n` passes, the weights where training ends.
    Passes(u32),
    /// `n` passes, then the average of the weights over the last pass.
    Averaged(u32),
    /// `n` passes, then only half way from the old brain to the new.
    Half(u32),
    /// Both: averaged over the last pass, then half way.
    AveragedHalf(u32),
    /// `n` passes, then a running average of the weights over about the last pass (each step
    /// weighs 1/steps-per-pass), which works when a time limit stops training part way.
    Running(u32),
}

/// The tablet's training loop as it was before #245 (`sim/src/train.rs`), with the variants.
#[allow(clippy::match_same_arms)] // Running is a plain loop plus its own average.
fn retrain(net: &mut Mlp, data: &Dataset, rng: &mut Pcg32, v: Variant) {
    let (passes, average, half) = match v {
        Variant::Passes(n) => (n, false, false),
        Variant::Averaged(n) => (n, true, false),
        Variant::Half(n) => (n, false, true),
        Variant::AveragedHalf(n) => (n, true, true),
        Variant::Running(n) => (n, false, false),
    };
    let running = matches!(v, Variant::Running(_));
    let mut ema = net.params().to_vec();
    let rate = 1.0 / (data.len().div_ceil(BATCH_SIZE) as f32).max(1.0);
    let old = net.params().to_vec();
    let mut adam = Adam::new(net.params().len());
    let mut grad = vec![0.0_f32; net.params().len()];
    let mut order: Vec<usize> = (0..data.len()).collect();
    let mut sum = vec![0.0_f32; net.params().len()];
    let mut count = 0.0_f32;
    for pass in 0..passes {
        rng.shuffle(&mut order);
        for batch in order.chunks(BATCH_SIZE) {
            grad.fill(0.0);
            let norm: f32 = batch.iter().map(|&i| data.samples[i].weight).sum::<f32>().max(1e-12);
            for &i in batch {
                let s = &data.samples[i];
                let trace = net.trace(&s.obs);
                let p = softmax(trace.logits(), 1.0);
                let mut d = [0.0_f32; NUM_ACTIONS];
                for (k, dk) in d.iter_mut().enumerate() {
                    *dk = (p[k] - f32::from(u8::from(k == usize::from(s.action)))) * s.weight / norm;
                }
                net.backward(&trace, &d, &mut grad, false);
            }
            adam.step(net.params_mut(), &grad);
            if running {
                for (e, p) in ema.iter_mut().zip(net.params()) {
                    *e += rate * (p - *e);
                }
            }
            if average && pass + 1 == passes {
                for (a, p) in sum.iter_mut().zip(net.params()) {
                    *a += p;
                }
                count += 1.0;
            }
        }
    }
    if running {
        net.params_mut().copy_from_slice(&ema);
    }
    if average && count > 0.0 {
        for (p, a) in net.params_mut().iter_mut().zip(&sum) {
            *p = a / count;
        }
    }
    if half {
        for (p, o) in net.params_mut().iter_mut().zip(&old) {
            *p = o + 0.5 * (*p - o);
        }
    }
}

/// IQs after each of `lessons` lessons, teaching seed `seed`.
fn teach(v: Variant, seed: u64, lessons: usize) -> Vec<u32> {
    let courses = kid_courses();
    let mut net = Mlp::new(&ARCHITECTURE, &mut Pcg32::new(seed));
    let mut rng = Pcg32::new(seed + 100);
    let mut data = Dataset::default();
    let mut iqs = Vec::new();
    for l in 0..lessons {
        let course = &courses[l % courses.len()];
        data.samples
            .extend(goal_demos(course, 1, seed * 1000 + l as u64).samples);
        retrain(&mut net, &data, &mut rng, v);
        iqs.push(iq_test(&brain_to_b64(&net)).unwrap().iq);
    }
    iqs
}

#[test]
#[ignore = "experiment (#245), run by hand"]
fn steady_experiment() {
    // Results (2026-12-15, five kids, from lesson 10): Passes(3), what the tablet did, moved IQ 11.6
    // a lesson with 18 drops of 15+ and ended at 89 on average; Passes(10) 11.3; Averaged(3) 7.7,
    // 10 drops, 99; Half(3) 8.0, 9, 96; AveragedHalf(3) 7.8, 10, 102; Running(2/3/4) 6.8-8.5,
    // 4-10 drops, 97-103. Running is what training does now (it works under a time limit).
    let variants = [
        Variant::Passes(3),
        Variant::Passes(10),
        Variant::Averaged(3),
        Variant::Half(3),
        Variant::AveragedHalf(3),
        Variant::Running(2),
        Variant::Running(3),
        Variant::Running(4),
    ];
    let runs: Vec<(Variant, u64, Vec<u32>)> = std::thread::scope(|s| {
        let hs: Vec<_> = variants
            .iter()
            .flat_map(|&v| [1_u64, 2, 3, 4, 5].map(move |seed| (v, seed)))
            .map(|(v, seed)| s.spawn(move || (v, seed, teach(v, seed, 30))))
            .collect();
        hs.into_iter().map(|h| h.join().unwrap()).collect()
    });
    for v in variants {
        let (mut jumps, mut worst, mut ends, mut drops) = (Vec::new(), 0_i64, Vec::new(), 0);
        for (_, seed, iqs) in runs.iter().filter(|r| format!("{:?}", r.0) == format!("{v:?}")) {
            if std::env::var("VERBOSE").is_ok() {
                println!("{v:?} seed {seed}: {iqs:?}");
            }
            // From lesson 10 on (past the very start).
            for w in iqs[9..].windows(2) {
                let d = i64::from(w[1]) - i64::from(w[0]);
                jumps.push(d.unsigned_abs());
                worst = worst.min(d);
                drops += u32::from(d <= -15);
            }
            ends.push(iqs[iqs.len() - 5..].iter().sum::<u32>() / 5);
        }
        let mean = jumps.iter().sum::<u64>() as f64 / jumps.len() as f64;
        println!("== {v:?}: mean jump {mean:.1}, worst drop {worst}, drops of 15+ {drops}, last-5 IQ {ends:?}\n");
    }
}
