//! Experiment for #56 (epic #55): does trial-and-error practice make Brainlings navigate courses
//! they have never seen? Course generator, unseen-course benchmark, and a REINFORCE practice spike.

mod common;

use std::time::Instant;

use brainlings_sim::brainling::{apply, Action};
use brainlings_sim::mlp::{softmax, Adam, Mlp, ARCHITECTURE};
use brainlings_sim::policy::{holding, is_noop, TEMPERATURE};
use brainlings_sim::rng::Pcg32;
use brainlings_sim::sensors::observe;
use brainlings_sim::train::{train, Dataset, SampleKind};
use brainlings_sim::world::{EditOp, ObjectKind, World, BODY_RADIUS};
use common::path_expert;

const MAX_TICKS: usize = 600;
const PRACTICE_TICKS: usize = 400;

/// Cells blocked by walls/spooky, for reachability checks.
fn blocked(world: &World) -> [[bool; 20]; 20] {
    let mut b = [[false; 20]; 20];
    for o in world.objects.iter().filter(|o| matches!(o.kind, ObjectKind::Wall | ObjectKind::Spooky)) {
        for (cx, col) in b.iter_mut().enumerate() {
            for (cz, cell) in col.iter_mut().enumerate() {
                let (x0, z0) = (cx as f32, cz as f32);
                *cell |= (o.x - 0.5).max(x0) < (o.x + 0.5).min(x0 + 1.0) && (o.z - 0.5).max(z0) < (o.z + 0.5).min(z0 + 1.0);
            }
        }
    }
    b
}

/// 4-way reachability between two cells.
fn reachable(b: &[[bool; 20]; 20], from: (usize, usize), to: (usize, usize)) -> bool {
    let mut seen = [[false; 20]; 20];
    let mut q = std::collections::VecDeque::from([from]);
    seen[from.0][from.1] = true;
    while let Some((x, z)) = q.pop_front() {
        if (x, z) == to {
            return true;
        }
        for (dx, dz) in [(1i32, 0i32), (-1, 0), (0, 1), (0, -1)] {
            let (nx, nz) = (x as i32 + dx, z as i32 + dz);
            if (0..20).contains(&nx) && (0..20).contains(&nz) {
                let (nx, nz) = (nx as usize, nz as usize);
                if !seen[nx][nz] && !b[nx][nz] {
                    seen[nx][nz] = true;
                    q.push_back((nx, nz));
                }
            }
        }
    }
    false
}

/// A random, solvable course: wall segments, 0-3 spooky traps, home pad, ball and start pose.
fn gen_course(seed: u64) -> World {
    let mut attempt = 0;
    loop {
        let mut rng = Pcg32::with_stream(seed, 1000 + attempt);
        attempt += 1;
        let mut w = World::default();
        let _ = w.edit(&EditOp::MoveAvatar { x: 1.0, z: 19.0 });
        let cell = |rng: &mut Pcg32| (rng.below(20) as i32, rng.below(20) as i32);
        for _ in 0..3 + rng.below(5) {
            let (mut x, mut z) = cell(&mut rng);
            let (dx, dz) = if rng.next_f32() < 0.5 { (1, 0) } else { (0, 1) };
            for _ in 0..2 + rng.below(5) {
                let _ = w.edit(&EditOp::Place { kind: ObjectKind::Wall, x, z });
                x += dx;
                z += dz;
            }
        }
        for _ in 0..rng.below(4) {
            let (x, z) = cell(&mut rng);
            let _ = w.edit(&EditOp::Place { kind: ObjectKind::Spooky, x, z });
        }
        let (hx, hz) = cell(&mut rng);
        if w.edit(&EditOp::Place { kind: ObjectKind::HomePad, x: hx, z: hz }).is_err() {
            continue;
        }
        let (bx, bz) = cell(&mut rng);
        if (bx - hx).abs() + (bz - hz).abs() < 5 || w.edit(&EditOp::Place { kind: ObjectKind::Ball, x: bx, z: bz }).is_err() {
            continue;
        }
        let (sx, sz) = cell(&mut rng);
        if (sx - bx).abs() + (sz - bz).abs() < 4
            || w.edit(&EditOp::MoveBrainling { x: sx as f32 + 0.5, z: sz as f32 + 0.5 }).is_err()
        {
            continue;
        }
        w.brainling.heading = rng.range(-3.14, 3.14);
        let b = blocked(&w);
        let (s, ball, home) = ((sx as usize, sz as usize), (bx as usize, bz as usize), (hx as usize, hz as usize));
        if reachable(&b, s, ball) && reachable(&b, ball, home) {
            return w;
        }
    }
}

/// Walking distance (in cells, 4-way) from every cell to `target`; unreachable = 99.
fn distance_field(b: &[[bool; 20]; 20], target: (usize, usize)) -> [[f32; 20]; 20] {
    let mut d = [[99.0f32; 20]; 20];
    let mut q = std::collections::VecDeque::from([target]);
    d[target.0][target.1] = 0.0;
    while let Some((x, z)) = q.pop_front() {
        for (dx, dz) in [(1i32, 0i32), (-1, 0), (0, 1), (0, -1)] {
            let (nx, nz) = (x as i32 + dx, z as i32 + dz);
            if (0..20).contains(&nx) && (0..20).contains(&nz) {
                let (nx, nz) = (nx as usize, nz as usize);
                if !b[nx][nz] && d[nx][nz] > d[x][z] + 1.0 {
                    d[nx][nz] = d[x][z] + 1.0;
                    q.push_back((nx, nz));
                }
            }
        }
    }
    d
}

fn cell(x: f32, z: f32) -> (usize, usize) {
    ((x.floor() as i32).clamp(0, 19) as usize, (z.floor() as i32).clamp(0, 19) as usize)
}

/// True when the Brainling touches a spooky block (a trap).
fn on_trap(w: &World) -> bool {
    let (x, z) = (w.brainling.x, w.brainling.z);
    w.objects.iter().filter(|o| o.kind == ObjectKind::Spooky).any(|o| {
        let px = x.clamp(o.x - 0.5, o.x + 0.5);
        let pz = z.clamp(o.z - 0.5, o.z + 0.5);
        (x - px).hypot(z - pz) < BODY_RADIUS + 0.05
    })
}

/// Masked, tempered action probabilities for an observation.
fn policy_probs(net: &Mlp, obs: &[f32]) -> Vec<f32> {
    let held = holding(obs);
    let mut p = softmax(&net.forward(obs), TEMPERATURE);
    for (pi, a) in p.iter_mut().zip(Action::ALL) {
        if is_noop(a, held) {
            *pi = 0.0;
        }
    }
    let t: f32 = p.iter().sum();
    p.iter_mut().for_each(|v| *v /= t);
    p
}

fn sample(p: &[f32], rng: &mut Pcg32) -> usize {
    let u = rng.next_f32();
    let mut acc = 0.0;
    for (i, v) in p.iter().enumerate() {
        acc += v;
        if u < acc {
            return i;
        }
    }
    p.iter().rposition(|v| *v > 0.0).unwrap_or(5)
}

#[derive(Default, Clone, Copy)]
struct Outcome {
    delivered: bool,
    trapped: bool,
    ticks: usize,
}

/// One autonomous run. Returns the outcome and, if `record`, (obs, action, probs, reward) per step.
#[allow(clippy::type_complexity)]
fn rollout(net: &Mlp, mut w: World, rng: &mut Pcg32, max: usize, record: bool) -> (Outcome, Vec<(Vec<f32>, usize, Vec<f32>, f32)>) {
    let mut steps = Vec::new();
    let mut grabbed_once = false;
    let shaping = std::env::var("SHAPING").is_ok() && record;
    let b = blocked(&w);
    let ball = w.objects.iter().find(|o| o.kind == ObjectKind::Ball).map(|o| cell(o.x, o.z)).unwrap();
    let home = w.home_pad().map(|o| cell(o.x, o.z)).unwrap();
    let (to_ball, to_home) = (distance_field(&b, ball), distance_field(&b, home));
    let dist = |w: &World| {
        let (cx, cz) = cell(w.brainling.x, w.brainling.z);
        if w.brainling.holding.is_some() { to_home[cx][cz] } else { to_ball[cx][cz] }
    };
    for t in 0..max {
        let d_before = dist(&w);
        let (obs, _) = observe(&w);
        let p = policy_probs(net, &obs);
        let a = sample(&p, rng);
        let before = (w.brainling.x, w.brainling.z);
        let out = apply(&mut w, Action::ALL[a]);
        let mut r = -0.005;
        if Action::ALL[a] == Action::Forward && (w.brainling.x, w.brainling.z) == before {
            r -= 0.01;
        }
        if out.grabbed && !grabbed_once {
            grabbed_once = true;
            r += 0.5;
        }
        if shaping {
            r += 0.05 * (d_before - dist(&w)).clamp(-1.0, 1.0);
        }
        let delivered = w.ball_on_home();
        let trapped = on_trap(&w);
        if delivered {
            r += 1.0;
        }
        if trapped {
            r -= 1.0;
        }
        if record {
            steps.push((obs.to_vec(), a, p, r));
        }
        if delivered || trapped {
            return (Outcome { delivered, trapped, ticks: t + 1 }, steps);
        }
    }
    (Outcome { delivered: false, trapped: false, ticks: max }, steps)
}

/// Expert demos on generated training courses (seeds 0..n).
fn demos(n: u64) -> Dataset {
    let mut d = Dataset::default();
    let mut used = 0;
    let mut seed = 0;
    while used < n {
        let mut w = gen_course(10_000 + seed);
        seed += 1;
        let mut frames = Vec::new();
        let mut ok = false;
        for _ in 0..MAX_TICKS {
            let (obs, _) = observe(&w);
            let a = path_expert(&w);
            apply(&mut w, a);
            frames.push((obs.to_vec(), a));
            if w.ball_on_home() {
                ok = true;
                break;
            }
            if on_trap(&w) {
                break;
            }
        }
        if ok {
            for (o, a) in frames {
                d.push(&o, a, SampleKind::Demo);
            }
            used += 1;
        }
    }
    d
}

/// REINFORCE practice on fresh random courses, batches of 8 runs.
fn practice(net: &mut Mlp, runs: u64, rng: &mut Pcg32) {
    let mut adam = Adam::new(net.params().len());
    let mut grad = vec![0.0; net.params().len()];
    let batch = 8;
    let mut run = 0;
    while run < runs {
        let mut episodes = Vec::new();
        for _ in 0..batch {
            let course = gen_course(500_000 + run);
            run += 1;
            let (_, steps) = rollout(net, course, rng, PRACTICE_TICKS, true);
            episodes.push(steps);
        }
        // Discounted returns, normalized across the batch.
        let mut returns = Vec::new();
        for ep in &episodes {
            let mut g = 0.0;
            let mut rs = vec![0.0; ep.len()];
            for (i, s) in ep.iter().enumerate().rev() {
                g = s.3 + 0.99 * g;
                rs[i] = g;
            }
            returns.push(rs);
        }
        let all: Vec<f32> = returns.iter().flatten().copied().collect();
        let n = all.len().max(1) as f32;
        let mean = all.iter().sum::<f32>() / n;
        let std = (all.iter().map(|v| (v - mean) * (v - mean)).sum::<f32>() / n).sqrt().max(1e-6);
        grad.iter_mut().for_each(|g| *g = 0.0);
        for (ep, rs) in episodes.iter().zip(&returns) {
            for ((obs, a, p, _), g) in ep.iter().zip(rs) {
                let adv = (g - mean) / std;
                let trace = net.trace(obs);
                // d(-adv · log π(a)) / dz = adv · (π − onehot) / T, averaged over the batch.
                let dl: Vec<f32> = p
                    .iter()
                    .enumerate()
                    .map(|(i, pi)| adv * (pi - if i == *a { 1.0 } else { 0.0 }) / TEMPERATURE / n)
                    .collect();
                net.backward(&trace, &dl, &mut grad, false);
            }
        }
        adam.step(net.params_mut(), &grad);
    }
}

/// Success, trap and average-ticks on 100 unseen courses.
fn evaluate(net: &Mlp) -> (u32, u32, f32) {
    let mut rng = Pcg32::new(4242);
    let (mut ok, mut traps, mut ticks) = (0, 0, 0usize);
    for i in 0..100 {
        let (o, _) = rollout(net, gen_course(900_000 + i), &mut rng, MAX_TICKS, false);
        ok += u32::from(o.delivered);
        traps += u32::from(o.trapped);
        ticks += o.ticks;
    }
    (ok, traps, ticks as f32 / 100.0 / 10.0)
}

fn imitation(n: u64, seed: u64) -> Mlp {
    let mut rng = Pcg32::new(seed);
    let mut net = Mlp::new(&ARCHITECTURE, &mut rng);
    let data = demos(n);
    train(&mut net, &data, &mut rng, f64::INFINITY, &mut || 0.0);
    net
}

#[test]
#[ignore = "experiment"]
fn practice_experiment() {
    let seed: u64 = std::env::var("BRAINLINGS_SEED").ok().and_then(|v| v.parse().ok()).unwrap_or(7);
    let report = |name: &str, net: &Mlp, secs: f64| {
        let (ok, traps, avg) = evaluate(net);
        println!("{name:34} unseen success {ok:3}%  traps {traps:3}%  avg {avg:5.1}s  practice {secs:6.1}s");
    };
    for n in [10, 30] {
        report(&format!("imitation, {n} demos"), &imitation(n, seed), 0.0);
    }
    let runs_list: Vec<u64> = std::env::var("RUNS").ok().map(|v| v.split(',').map(|x| x.parse().unwrap()).collect()).unwrap_or(vec![500, 2000]);
    for &runs in &runs_list {
        let mut net = imitation(10, seed);
        let mut rng = Pcg32::new(seed + 99);
        let t = Instant::now();
        practice(&mut net, runs, &mut rng);
        report(&format!("10 demos + {runs} practice runs"), &net, t.elapsed().as_secs_f64());
    }
    let mut rng = Pcg32::new(seed);
    let mut scratch = Mlp::new(&ARCHITECTURE, &mut rng);
    let t = Instant::now();
    let last = *runs_list.last().unwrap();
    practice(&mut scratch, last, &mut rng);
    report(&format!("practice only, {last} runs"), &scratch, t.elapsed().as_secs_f64());
}

#[test]
#[ignore = "experiment"]
fn generator_makes_solvable_courses() {
    for s in 0..200 {
        let w = gen_course(s);
        assert!(w.home_pad().is_some());
        assert_eq!(w.count(ObjectKind::Ball), 1);
    }
    let d = demos(10);
    println!("10 demos = {} frames", d.len());
}
