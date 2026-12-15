//! Experiment (#248): a trail sense. Does seeing its own footprints help a Brainling taught the
//! messy way kids teach?
//!
//! The simulation remembers when the Brainling was last on each square. Each ray also reports how
//! fresh the footprints are along it (up to what it hits), plus the square it stands on: 33 more
//! inputs. Freshness fades from 1 (just here) to 0 over about 30 s. It never sees past walls.
//!
//! Three Brainlings, taught with the same demonstrations by a messy kid-like teacher (pauses,
//! overshoots, wandering off and coming back), on walls, boxes, forks, loops and open courses:
//! (a) today's senses, (b) footprints from the start, (c) today's senses for the first half of
//! the lessons, then grown the sense (zero-strength inputs) and taught the second half.
//! Measured on unseen courses: completed, doubling back, time stuck.
//!
//! Results (2026-12-15, 3 seeds, 450 unseen courses): footprints made things worse. With a
//! teacher that wanders off and back: (a) 205/450 completed, doubling back 22.7%; (b) 164, 27.2%;
//! (c) 118, 31.2%. The Brainling copies the teacher walking back over its own footprints, more
//! precisely with the sense. Without wandering (`NO_WANDER=1`): (a) 366, 8.2%; (b) 329, 5.6%;
//! (c) 334, 4.4%: less doubling back, but fewer finished. What helped: tidying the lessons (d),
//! cutting out each loop where the demonstration comes back to where it was: 372/450, 12.9%, stuck
//! 38 -> 11 s a seed; with a tidy teacher it does no harm (372 vs 366).
//!
//! Not part of CI: `cargo test --release --test trail_experiment -- --ignored --nocapture`

#![allow(
    clippy::cast_precision_loss,
    clippy::cast_possible_truncation,
    clippy::cast_sign_loss
)] // Small grid and counts.

mod common;

use brainlings_sim::brainling::{apply, Action};
use brainlings_sim::course::{generate, generate_varied};
use brainlings_sim::goal::advance;
use brainlings_sim::iq::{box_course, fork, ring};
use brainlings_sim::mlp::Mlp;
use brainlings_sim::objective::trapped;
use brainlings_sim::policy::{sample, Habits};
use brainlings_sim::rng::Pcg32;
use brainlings_sim::sensors::{observe, ray_angle, RayHit, NUM_RAYS, OBS_SIZE, RAY_RANGE};
use brainlings_sim::train::{train, Dataset, Sample};
use brainlings_sim::world::World;
use common::goal_expert;

/// Footprint inputs: one per ray, and the square underfoot.
const TRAIL: usize = NUM_RAYS + 1;
/// Ticks for footprints to fade (to about a third; 10 ticks a second).
const FADE: f32 = 300.0;
const HIDDEN: [usize; 2] = [48, 48];
/// Where the observation says it's holding a ball.
const HOLDING: usize = NUM_RAYS * brainlings_sim::sensors::FEATURES_PER_RAY;
/// One Brainling's measurements: completed per kind, doubling back (%), stuck (s).
type Measured = (Vec<u32>, f32, f32);

fn sizes(trail: bool) -> [usize; 4] {
    [OBS_SIZE + if trail { TRAIL } else { 0 }, HIDDEN[0], HIDDEN[1], 6]
}

/// When the Brainling was last on each square (tick), if ever.
struct Footprints {
    last: [[Option<u32>; 20]; 20],
}

fn cell(x: f32, z: f32) -> Option<(usize, usize)> {
    ((0.0..20.0).contains(&x) && (0.0..20.0).contains(&z)).then_some((x as usize, z as usize))
}

impl Footprints {
    fn new() -> Self {
        Self { last: [[None; 20]; 20] }
    }

    fn fresh(&self, at: Option<(usize, usize)>, now: u32) -> f32 {
        at.and_then(|(x, z)| self.last[x][z])
            .map_or(0.0, |t| (-((now - t) as f32) / FADE).exp())
    }

    /// The 33 trail inputs now: along each ray (squares other than its own), the freshest
    /// footprints before what it hits; then its own square's.
    fn senses(&self, w: &World, hits: &[RayHit; NUM_RAYS], now: u32) -> [f32; TRAIL] {
        let b = &w.brainling;
        let here = cell(b.x, b.z);
        let mut out = [0.0_f32; TRAIL];
        for (i, hit) in hits.iter().enumerate() {
            let a = ray_angle(b.heading, i);
            let reach = hit.distance.min(RAY_RANGE);
            let mut d = 0.5;
            while d < reach {
                let at = cell(b.x + d * a.cos(), b.z + d * a.sin());
                if at != here {
                    out[i] = out[i].max(self.fresh(at, now));
                }
                d += 0.5;
            }
        }
        out[NUM_RAYS] = self.fresh(here, now);
        out
    }

    fn stamp(&mut self, w: &World, now: u32) {
        if let Some((x, z)) = cell(w.brainling.x, w.brainling.z) {
            self.last[x][z] = Some(now);
        }
    }
}

/// A messy kid-like teacher: the course expert, but it pauses, overshoots its aim, and now and
/// then wanders off a few steps and comes back.
struct Messy {
    rng: Pcg32,
    /// It wanders off and back (else it only pauses and overshoots).
    wanders: bool,
    pause: u32,
    detour: Vec<Action>,
}

impl Messy {
    fn act(&mut self, w: &World) -> Action {
        if let Some(a) = self.detour.pop() {
            return a;
        }
        if self.pause > 0 {
            self.pause -= 1;
            return Action::Wait;
        }
        let r = self.rng.next_f32();
        if r < 0.03 {
            self.pause = 3 + self.rng.below(8);
            return Action::Wait;
        }
        if self.wanders && r < 0.045 {
            // Wander: turn, walk a few steps, turn round and walk back (popped from the end).
            let turn = if self.rng.below(2) == 0 {
                Action::TurnLeft
            } else {
                Action::TurnRight
            };
            let (turns, steps) = (2 + self.rng.below(8) as usize, 4 + self.rng.below(10) as usize);
            let mut plan = vec![turn; turns];
            plan.extend(std::iter::repeat_n(Action::Forward, steps));
            plan.extend(std::iter::repeat_n(turn, 12));
            plan.extend(std::iter::repeat_n(Action::Forward, steps));
            plan.reverse();
            self.detour = plan;
            return self.detour.pop().unwrap_or(Action::Wait);
        }
        let a = goal_expert(w);
        if a == Action::Forward && self.rng.next_f32() < 0.15 {
            return if self.rng.below(2) == 0 {
                Action::TurnLeft
            } else {
                Action::TurnRight
            };
        }
        a
    }
}

/// One messy demonstration on `course`: each frame's senses (today's, and the footprints) and
/// action, when the teacher finishes.
type Frame = (Vec<f32>, [f32; TRAIL], Action, (f32, f32));

fn demonstrate(course: &World, seed: u64, wanders: bool) -> Option<Vec<Frame>> {
    let mut w = course.clone();
    let mut kid = Messy {
        rng: Pcg32::new(seed),
        wanders,
        pause: 0,
        detour: Vec::new(),
    };
    let mut fp = Footprints::new();
    let mut frames = Vec::new();
    for t in 0..1500 {
        fp.stamp(&w, t);
        let (obs, hits) = observe(&w);
        let trail = fp.senses(&w, &hits, t);
        let a = kid.act(&w);
        let at = (w.brainling.x, w.brainling.z);
        apply(&mut w, a);
        advance(&mut w);
        frames.push((obs.to_vec(), trail, a, at));
        if trapped(&w) {
            return None;
        }
        if w.complete() {
            return Some(frames);
        }
    }
    None
}

/// How a run went.
#[derive(Default, Clone, Copy)]
struct Run {
    complete: bool,
    /// Squares entered, and of those, ones it had been on in the last 30 s (not just before).
    entered: u32,
    back: u32,
    /// Ticks spent within half a unit of somewhere it had been 5 s or more.
    stuck: u32,
}

fn run(net: &Mlp, course: &World, trail: bool, seed: u64) -> Run {
    let mut w = course.clone();
    let mut rng = Pcg32::new(seed);
    let mut habits = Habits::default();
    let mut fp = Footprints::new();
    let mut r = Run::default();
    let (mut prev, mut before) = (None, None);
    let mut spot = (w.brainling.x, w.brainling.z);
    let mut since = 0;
    for t in 0..900 {
        let here = cell(w.brainling.x, w.brainling.z);
        if here != prev {
            r.entered += 1;
            if here != before && fp.fresh(here, t) > (-1.0_f32).exp() {
                r.back += 1;
            }
            before = prev;
            prev = here;
        }
        fp.stamp(&w, t);
        let (obs, hits) = observe(&w);
        let mut o = obs.to_vec();
        if trail {
            o.extend(fp.senses(&w, &hits, t));
        }
        let a = sample(net, &o, &mut rng, &habits.banned(&w));
        let last = w.brainling.last_action;
        apply(&mut w, a);
        habits.note(true, a, last, (w.brainling.x, w.brainling.z));
        advance(&mut w);
        let at = (w.brainling.x, w.brainling.z);
        if (at.0 - spot.0).hypot(at.1 - spot.1) > 0.5 {
            spot = at;
            since = 0;
        } else {
            since += 1;
            if since >= 50 {
                r.stuck += 1;
            }
        }
        if trapped(&w) {
            break;
        }
        if w.complete() {
            r.complete = true;
            break;
        }
    }
    r
}

/// Grows a brain trained without footprints: the new inputs start at zero strength.
fn grow(net: &Mlp) -> Mlp {
    let old = net.sizes();
    let (n_in, n_out) = (old[0], old[1]);
    let mut params = Vec::new();
    for o in 0..n_out {
        params.extend_from_slice(&net.params()[o * n_in..(o + 1) * n_in]);
        params.extend(std::iter::repeat_n(0.0, TRAIL));
    }
    params.extend_from_slice(&net.params()[n_in * n_out..]);
    Mlp::from_params(&sizes(true), params).expect("sizes match")
}

const KINDS: [&str; 5] = ["open", "walls", "boxes", "forks", "loops"];

fn course(kind: usize, seed: u64) -> World {
    match kind {
        0 => generate_varied(seed),
        1 => generate(seed),
        2 => box_course(seed),
        3 => fork(seed).world,
        _ => ring(seed).world,
    }
}

/// Tidies a demonstration: where it comes back within half a unit of somewhere it was 2 s or more
/// earlier (holding the same thing), the loop in between taught nothing about the goal, so it goes.
fn tidy(frames: &[Frame]) -> Vec<Frame> {
    let mut out: Vec<Frame> = Vec::new();
    for f in frames {
        let near =
            |g: &Frame| (g.3 .0 - f.3 .0).hypot(g.3 .1 - f.3 .1) < 0.5 && (g.0[HOLDING] > 0.5) == (f.0[HOLDING] > 0.5);
        if let Some(i) = out.iter().position(near) {
            if out.len() - i >= 20 {
                out.truncate(i);
            }
        }
        out.push(f.clone());
    }
    out
}

fn dataset(frames: &[Frame], trail: Option<bool>) -> Dataset {
    // trail: None = today's senses; Some(true) = with footprints; Some(false) = footprints unknown.
    let mut d = Dataset::default();
    for (obs, fp, a, _) in frames {
        let mut o = obs.clone();
        match trail {
            Some(true) => o.extend_from_slice(fp),
            Some(false) => o.extend(std::iter::repeat_n(0.0, TRAIL)),
            None => {}
        }
        d.samples.push(Sample {
            obs: o,
            action: a.index(),
            weight: if *a == Action::Wait { 0.3 } else { 1.0 },
        });
    }
    d
}

fn trained(sizes: &[usize], data: &Dataset, seed: u64, from: Option<Mlp>) -> Mlp {
    let mut net = from.unwrap_or_else(|| Mlp::new(sizes, &mut Pcg32::new(seed)));
    train(&mut net, data, &mut Pcg32::new(seed + 1), f64::INFINITY, &mut || 0.0);
    net
}

/// Totals over the unseen courses for a brain: per kind (completed of 30), and overall doubling
/// back (%) and stuck seconds.
fn measure(net: &Mlp, trail: bool) -> Measured {
    let mut done = vec![0; KINDS.len()];
    let (mut entered, mut back, mut stuck) = (0, 0, 0);
    for (k, d) in done.iter_mut().enumerate() {
        for i in 0..30_u64 {
            let r = run(net, &course(k, 50_000 + i), trail, i);
            *d += u32::from(r.complete);
            entered += r.entered;
            back += r.back;
            stuck += r.stuck;
        }
    }
    (done, 100.0 * back as f32 / entered.max(1) as f32, stuck as f32 / 10.0)
}

#[test]
#[ignore = "experiment (#248), run by hand"]
fn trail_experiment() {
    let results: Vec<(u64, [Measured; 4])> = std::thread::scope(|s| {
        let handles: Vec<_> = [1_u64, 2, 3]
            .into_iter()
            .map(|seed| {
                let wanders = std::env::var("NO_WANDER").is_err();
                s.spawn(move || {
                    // Two messy demonstrations on each of 8 courses of each kind, in a mixed order.
                    let mut lessons = Vec::new();
                    for i in 0..8_u64 {
                        for k in 0..KINDS.len() {
                            let c = course(k, 10_000 + seed * 100 + i);
                            for n in 0..2 {
                                lessons.extend(demonstrate(&c, seed * 10_000 + i * 10 + n, wanders));
                            }
                        }
                    }
                    let all: Vec<_> = lessons.concat();
                    let half: Vec<_> = lessons[..lessons.len() / 2].concat();
                    let a = trained(&sizes(false), &dataset(&all, None), seed, None);
                    let b = trained(&sizes(true), &dataset(&all, Some(true)), seed, None);
                    // (c): the first half without footprints, then grown, then everything (the first
                    // half's footprints unknown).
                    let early = trained(&sizes(false), &dataset(&half, None), seed, None);
                    let mut grown_data = dataset(&half, Some(false));
                    grown_data
                        .samples
                        .extend(dataset(&lessons[lessons.len() / 2..].concat(), Some(true)).samples);
                    let c = trained(&sizes(true), &grown_data, seed, Some(grow(&early)));
                    // (d): today's senses, the same lessons tidied.
                    let tidied: Vec<Frame> = lessons.iter().flat_map(|l| tidy(l)).collect();
                    let d = trained(&sizes(false), &dataset(&tidied, None), seed, None);
                    (
                        seed,
                        [
                            measure(&a, false),
                            measure(&b, true),
                            measure(&c, true),
                            measure(&d, false),
                        ],
                    )
                })
            })
            .collect();
        handles.into_iter().map(|h| h.join().unwrap()).collect()
    });
    let names = ["(a) today", "(b) footprints", "(c) grown", "(d) tidied lessons"];
    for (seed, rs) in &results {
        for (name, (done, back, stuck)) in names.iter().zip(rs) {
            println!(
                "seed {seed} {name}: completed {done:?} of 30 each ({} total), doubling back {back:.1}%, stuck {stuck:.0} s",
                done.iter().sum::<u32>()
            );
        }
    }
    for (v, name) in names.iter().enumerate() {
        let total: u32 = results.iter().map(|(_, rs)| rs[v].0.iter().sum::<u32>()).sum();
        let per_kind: Vec<u32> = (0..KINDS.len())
            .map(|k| results.iter().map(|(_, rs)| rs[v].0[k]).sum())
            .collect();
        let back = results.iter().map(|(_, rs)| rs[v].1).sum::<f32>() / 3.0;
        let stuck = results.iter().map(|(_, rs)| rs[v].2).sum::<f32>() / 3.0;
        println!("== {name}: completed {total}/450 ({KINDS:?} {per_kind:?} of 90), doubling back {back:.1}%, stuck {stuck:.0} s a seed");
    }
}
