//! Trial-and-error practice: the Brainling attempts generated courses, scored by each course's
//! goal, and strengthens whatever led to good outcomes (REINFORCE with normalized returns).
//! Touching a ghost costs points and knocks the Brainling back; the attempt goes on.

use crate::brainling::{apply, Action};
use crate::course::generate;
use crate::goal::{advance, wanted};
use crate::mlp::{softmax, Adam, Mlp};
use crate::objective::{goal_distance, goal_reward, knock_back, trapped, StepEvents};
use crate::policy::{holding, is_noop, TEMPERATURE};
use crate::rng::Pcg32;
use crate::sensors::observe;
use crate::world::World;

/// Runs per policy update.
pub const BATCH: u32 = 8;
/// Tick cap for one practice run (40 s).
pub const RUN_TICKS: usize = 400;
/// Discount for future rewards.
pub const GAMMA: f32 = 0.99;

/// How a practice chunk went.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct PracticeReport {
    /// Runs completed.
    pub runs: u32,
    /// Runs that completed the course's goal.
    pub delivered: u32,
    /// Runs that touched a ghost at least once.
    pub trapped: u32,
    /// Goal rules fired, over all runs.
    pub steps: u32,
}

/// How one run went.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
struct Outcome {
    /// The goal was completed.
    complete: bool,
    /// Ghost touches.
    ghosts: u32,
    /// Goal rules fired.
    steps: u32,
}

/// One recorded step: observation, chosen action, its probabilities, and the reward.
struct Step {
    /// Observation.
    obs: Vec<f32>,
    /// Chosen action index.
    action: usize,
    /// Masked, tempered probabilities the action was drawn from.
    probs: Vec<f32>,
    /// Reward for the step.
    reward: f32,
}

/// The policy's masked, tempered action probabilities (no-op Grab/Drop ruled out).
#[must_use]
pub fn action_probs(net: &Mlp, obs: &[f32]) -> Vec<f32> {
    let held = holding(obs);
    let mut p = softmax(&net.forward(obs), TEMPERATURE);
    for (pi, a) in p.iter_mut().zip(Action::ALL) {
        if is_noop(a, held) {
            *pi = 0.0;
        }
    }
    let total: f32 = p.iter().sum();
    for v in &mut p {
        *v /= total;
    }
    p
}

/// Draws an index from probabilities (falls back to the last non-zero entry).
fn draw(p: &[f32], rng: &mut Pcg32) -> usize {
    let u = rng.next_f32();
    let mut acc = 0.0;
    for (i, v) in p.iter().enumerate() {
        acc += v;
        if u < acc {
            return i;
        }
    }
    p.iter().rposition(|v| *v > 0.0).unwrap_or(0)
}

/// Plays one run with the current policy, recording steps and the outcome. The run ends when
/// the goal is complete or time runs out; ghosts cost points and knock the Brainling back.
fn play(net: &Mlp, mut world: World, rng: &mut Pcg32) -> (Vec<Step>, Outcome) {
    let mut steps = Vec::new();
    let mut picked = false;
    let mut outcome = Outcome::default();
    for _ in 0..RUN_TICKS {
        let (obs, _) = observe(&world);
        let probs = action_probs(net, &obs);
        let action = draw(&probs, rng);
        let before = (world.brainling.x, world.brainling.z);
        let distance_before = goal_distance(&world);
        apply(&mut world, Action::ALL[action]);
        let pickup = !picked && wanted(&world).holding;
        picked |= pickup;
        let fired = u32::try_from(advance(&mut world).len()).unwrap_or(u32::MAX);
        let ghost = trapped(&world);
        if ghost {
            knock_back(&mut world, before);
        }
        let events = StepEvents {
            distance_before,
            distance_after: goal_distance(&world),
            bumped: Action::ALL[action] == Action::Forward && (world.brainling.x, world.brainling.z) == before,
            first_pickup: pickup,
            rules_fired: fired,
            complete: fired > 0 && world.complete(),
            ghost,
        };
        outcome.ghosts += u32::from(ghost);
        outcome.steps += fired;
        steps.push(Step {
            obs: obs.to_vec(),
            action,
            probs,
            reward: goal_reward(&events),
        });
        if events.complete {
            outcome.complete = true;
            break;
        }
    }
    (steps, outcome)
}

/// A practising brain: the network, its optimizer state, and which courses come next.
#[derive(Clone, Debug)]
pub struct Practicer {
    /// The network being trained.
    net: Mlp,
    /// Optimizer state, kept across chunks.
    adam: Adam,
    /// Sampling RNG.
    rng: Pcg32,
    /// Seed of the next generated course.
    next_course: u64,
}

impl Practicer {
    /// Starts practising from `net` (warm start), sampling with `seed`, on courses from `course_start` on.
    #[must_use]
    pub fn new(net: Mlp, seed: u64, course_start: u64) -> Self {
        let adam = Adam::new(net.params().len());
        Self {
            net,
            adam,
            rng: Pcg32::new(seed),
            next_course: course_start,
        }
    }

    /// The current network.
    #[must_use]
    pub fn net(&self) -> &Mlp {
        &self.net
    }

    /// Practises `runs` runs (rounded up to whole batches of [`BATCH`]) and returns how they went.
    #[allow(clippy::cast_precision_loss)] // Step counts are far below 2^24.
    pub fn run(&mut self, runs: u32) -> PracticeReport {
        let mut report = PracticeReport::default();
        let mut grad = vec![0.0_f32; self.net.params().len()];
        while report.runs < runs {
            let mut batch = Vec::new();
            for _ in 0..BATCH {
                let course = generate(self.next_course);
                self.next_course += 1;
                let (steps, outcome) = play(&self.net, course, &mut self.rng);
                report.runs += 1;
                report.delivered += u32::from(outcome.complete);
                report.trapped += u32::from(outcome.ghosts > 0);
                report.steps += outcome.steps;
                batch.push(steps);
            }
            let returns: Vec<Vec<f32>> = batch
                .iter()
                .map(|steps| {
                    let mut g = 0.0;
                    let mut out: Vec<f32> = steps
                        .iter()
                        .rev()
                        .map(|s| {
                            g = s.reward + GAMMA * g;
                            g
                        })
                        .collect();
                    out.reverse();
                    out
                })
                .collect();
            let all: Vec<f32> = returns.iter().flatten().copied().collect();
            let n = all.len() as f32;
            let mean = all.iter().sum::<f32>() / n;
            let std = libm::sqrtf(all.iter().map(|v| (v - mean) * (v - mean)).sum::<f32>() / n).max(1e-6);
            grad.fill(0.0);
            for (steps, rets) in batch.iter().zip(&returns) {
                for (s, g) in steps.iter().zip(rets) {
                    let advantage = (g - mean) / std;
                    let trace = self.net.trace(&s.obs);
                    // Gradient of −advantage · log π(a) with respect to the logits, batch-averaged.
                    let dlogits: Vec<f32> = s
                        .probs
                        .iter()
                        .enumerate()
                        .map(|(i, p)| advantage * (p - if i == s.action { 1.0 } else { 0.0 }) / TEMPERATURE / n)
                        .collect();
                    self.net.backward(&trace, &dlogits, &mut grad, false);
                }
            }
            self.adam.step(self.net.params_mut(), &grad);
        }
        report
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mlp::ARCHITECTURE;

    #[test]
    fn probabilities_rule_out_noops_and_sum_to_one() {
        let net = Mlp::new(&ARCHITECTURE, &mut Pcg32::new(1));
        let (obs, _) = observe(&World::default());
        let p = action_probs(&net, &obs);
        assert!(p[Action::Drop as usize].abs() < f32::EPSILON, "empty hands: no Drop");
        assert!((p.iter().sum::<f32>() - 1.0).abs() < 1e-5);
        assert_eq!(draw(&[0.0, 1.0, 0.0], &mut Pcg32::new(1)), 1);
        assert_eq!(draw(&[0.0, 0.0, 0.0], &mut Pcg32::new(1)), 0);
        assert_eq!(
            draw(&[1e-9, 0.0, 1e-9], &mut Pcg32::new(1)),
            2,
            "rounding falls back to the last option"
        );
    }

    #[test]
    fn practice_changes_the_brain_and_reports_runs() {
        let net = Mlp::new(&ARCHITECTURE, &mut Pcg32::new(2));
        let mut p = Practicer::new(net.clone(), 3, 100);
        let r = p.run(10); // two batches of 8
        assert_eq!(r.runs, 16);
        assert!(r.delivered + r.trapped <= r.runs);
        assert_ne!(p.net(), &net);
        assert_eq!(p.next_course, 116);
    }

    #[test]
    fn a_run_ends_when_the_goal_is_complete_and_ghosts_only_hurt() {
        use crate::world::{EditOp, ObjectKind};
        // Carrying the ball one step from the star pad: completes at once (home catches it).
        let mut w = World::default();
        w.edit(&EditOp::Place {
            kind: ObjectKind::HomePad,
            x: 10,
            z: 10,
            colour: crate::world::Colour::Red,
            symbol: crate::world::Symbol::Star,
        })
        .unwrap();
        w.objects.push(crate::world::Object {
            id: 9,
            kind: ObjectKind::Ball,
            x: 10.5,
            z: 10.0,
            ..Default::default()
        });
        w.next_id = 10;
        w.brainling.holding = Some(9);
        let net = Mlp::new(&ARCHITECTURE, &mut Pcg32::new(4));
        let (steps, outcome) = play(&net, w, &mut Pcg32::new(5));
        assert_eq!(
            outcome,
            Outcome {
                complete: true,
                ghosts: 0,
                steps: 1
            }
        );
        assert_eq!(steps.len(), 1);
        assert!(steps[0].reward > 1.9);
        // Standing against a spooky block: an "ouch", a knock-back, and the run goes on.
        let mut t = World::default();
        t.edit(&EditOp::Place {
            kind: ObjectKind::Spooky,
            x: 11,
            z: 9,
            colour: crate::world::Colour::Red,
            symbol: crate::world::Symbol::Star,
        })
        .unwrap();
        t.brainling.x = 10.58;
        t.brainling.z = 9.5;
        let (steps, outcome) = play(&net, t, &mut Pcg32::new(5));
        assert!(outcome.ghosts >= 1 && !outcome.complete);
        assert!(steps[0].reward < -0.9);
        assert_eq!(steps.len(), RUN_TICKS);
        // A wanted ball right underfoot: the first pickup is rewarded once.
        let mut p = World::default();
        p.objects.push(crate::world::Object {
            id: 1,
            kind: ObjectKind::Ball,
            x: 10.0,
            z: 10.0,
            ..Default::default()
        });
        p.next_id = 2;
        let (steps, _) = play(&net, p, &mut Pcg32::new(7));
        assert!(steps[0].reward > 0.4);
        assert!(steps[1..].iter().all(|s| s.reward < 0.4));
    }
}
