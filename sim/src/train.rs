//! Behavior-cloning dataset, sample weighting and the training loop.

use crate::brainling::{Action, NUM_ACTIONS};
use crate::mlp::{softmax, Adam, Mlp};
use crate::rng::Pcg32;
use crate::sensors::OBS_SIZE;

/// Weight of a Teach demonstration frame.
pub const WEIGHT_DEMO: f32 = 1.0;
/// Weight of a take-the-wheel correction frame.
pub const WEIGHT_CORRECTION: f32 = 3.0;
/// Weight of a "Good job!" attempt frame.
pub const WEIGHT_GOOD_JOB: f32 = 1.0;
/// Multiplier for frames whose action is `Wait`.
pub const WAIT_FACTOR: f32 = 0.3;
/// Maximum samples kept per Brainling.
pub const DATASET_CAP: usize = 20_000;
/// Minibatch size.
pub const BATCH_SIZE: usize = 64;
/// Maximum epochs per training run.
pub const MAX_EPOCHS: u32 = 200;
/// Epochs for a lesson once the Brainling has practised: enough to learn it, not enough to erase
/// practice. Measured on 3 seeds (#94): 3 epochs kept 91-95% of the practised course and raised
/// the fit to the new lessons (0.47-0.67 -> 0.74-0.77); 200 epochs dropped it to 65-79%.
pub const FINE_TUNE_EPOCHS: u32 = 3;
/// Early-stop window in epochs.
pub const EARLY_STOP_WINDOW: usize = 10;
/// Minimum relative improvement over the window to keep training.
pub const EARLY_STOP_IMPROVEMENT: f32 = 0.005;

/// Where a training frame came from.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SampleKind {
    /// Recorded while the kid drove the Brainling in Teach mode.
    Demo = 0,
    /// Recorded while the kid took the wheel during a Try.
    Correction = 1,
    /// An autonomous Try frame the kid praised with "Good job!".
    GoodJob = 2,
}

impl SampleKind {
    /// Converts an index into a kind.
    #[must_use]
    pub fn from_index(i: u8) -> Option<SampleKind> {
        match i {
            0 => Some(SampleKind::Demo),
            1 => Some(SampleKind::Correction),
            2 => Some(SampleKind::GoodJob),
            _ => None,
        }
    }
}

/// Returns the training weight for a frame of `kind` with `action`.
#[must_use]
pub fn sample_weight(kind: SampleKind, action: Action) -> f32 {
    let base = match kind {
        SampleKind::Demo => WEIGHT_DEMO,
        SampleKind::Correction => WEIGHT_CORRECTION,
        SampleKind::GoodJob => WEIGHT_GOOD_JOB,
    };
    if action == Action::Wait {
        base * WAIT_FACTOR
    } else {
        base
    }
}

/// One training example.
#[derive(Clone, Debug, PartialEq)]
pub struct Sample {
    /// Observation vector ([`crate::sensors::OBS_SIZE`] floats).
    pub obs: Vec<f32>,
    /// Target action index.
    pub action: u8,
    /// Loss weight.
    pub weight: f32,
}

impl Sample {
    /// Returns true when this sample is a take-the-wheel correction (weight 3.0 or 3.0 × 0.3).
    #[must_use]
    pub fn is_correction(&self) -> bool {
        self.weight == WEIGHT_CORRECTION || self.weight == WEIGHT_CORRECTION * WAIT_FACTOR
    }
}

/// A Brainling's training set.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Dataset {
    /// Samples, oldest first.
    pub samples: Vec<Sample>,
}

impl Dataset {
    /// Appends a frame, applying the weighting rules and the size cap.
    pub fn push(&mut self, obs: &[f32], action: Action, kind: SampleKind) {
        self.samples.push(Sample {
            obs: obs.to_vec(),
            action: action.index(),
            weight: sample_weight(kind, action),
        });
        self.enforce_cap();
    }

    /// Drops the oldest non-correction samples (then the oldest of any kind) beyond the cap.
    pub fn enforce_cap(&mut self) {
        while self.samples.len() > DATASET_CAP {
            let index = self.samples.iter().position(|s| !s.is_correction()).unwrap_or(0);
            self.samples.remove(index);
        }
    }

    /// Number of samples.
    #[must_use]
    pub fn len(&self) -> usize {
        self.samples.len()
    }

    /// Returns true when empty.
    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.samples.is_empty()
    }
}

/// Summary of a training run.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct TrainReport {
    /// Weighted mean loss of the last (possibly partial) epoch.
    pub final_loss: f32,
    /// Epochs run (a partial final epoch counts).
    pub epochs: u32,
    /// Samples in the dataset.
    pub samples: usize,
}

/// Weighted softmax cross-entropy for one sample: returns the loss and
/// writes `weight × (p − onehot) / norm` into `dlogits`.
fn loss_and_grad(logits: &[f32], action: usize, weight: f32, norm: f32, dlogits: &mut [f32]) -> f32 {
    let p = softmax(logits, 1.0);
    for (i, (d, pi)) in dlogits.iter_mut().zip(&p).enumerate() {
        let target = if i == action { 1.0 } else { 0.0 };
        *d = weight * (pi - target) / norm;
    }
    -libm::logf(p[action].max(1e-12))
}

/// Trains `net` on `data` (warm start, full dataset) until 200 epochs, the
/// wall-clock budget runs out, or the loss plateaus. `now_ms` is supplied by
/// the caller; this module never reads a clock itself.
pub fn train(
    net: &mut Mlp,
    data: &Dataset,
    rng: &mut Pcg32,
    budget_ms: f64,
    now_ms: &mut dyn FnMut() -> f64,
) -> TrainReport {
    train_for(net, data, rng, MAX_EPOCHS, budget_ms, now_ms)
}

/// Like [`train`], stopping after at most `max_epochs` epochs.
///
/// The brain it leaves is a running average of the weights over about the last pass (#245), not
/// where the last step happened to land. The tablet retrains after every lesson in a short burst
/// with a fresh optimizer, and the last step's weights jumped around: a simulated kid's IQ moved
/// 11.6 a lesson on average with 18 drops of 15+ over five kids; averaged, 7.6 with 4, and the IQ
/// it ends up at went from 89 to 98 (`tests/steady_experiment.rs`).
pub fn train_for(
    net: &mut Mlp,
    data: &Dataset,
    rng: &mut Pcg32,
    max_epochs: u32,
    budget_ms: f64,
    now_ms: &mut dyn FnMut() -> f64,
) -> TrainReport {
    train_averaged(net, data, rng, max_epochs, budget_ms, now_ms, true)
}

/// [`train_for`], with the running average of the weights (`average`) or without.
fn train_averaged(
    net: &mut Mlp,
    data: &Dataset,
    rng: &mut Pcg32,
    max_epochs: u32,
    budget_ms: f64,
    now_ms: &mut dyn FnMut() -> f64,
    average: bool,
) -> TrainReport {
    let start = now_ms();
    let mut report = TrainReport {
        final_loss: 0.0,
        epochs: 0,
        samples: data.len(),
    };
    if data.is_empty() {
        return report;
    }
    let mut adam = Adam::new(net.params().len());
    let mut grad = vec![0.0_f32; net.params().len()];
    let mut order: Vec<usize> = (0..data.len()).collect();
    let mut history: Vec<f32> = Vec::new();
    let mut dlogits = [0.0_f32; NUM_ACTIONS];
    // Each step weighs 1/steps-per-pass, so the average covers about the last pass however far a
    // time limit lets training go.
    #[allow(clippy::cast_precision_loss)] // Batches per pass are far below 2^24.
    let rate = 1.0 / data.len().div_ceil(BATCH_SIZE) as f32;
    let mut averaged = net.params().to_vec();
    'epochs: for _ in 0..max_epochs {
        rng.shuffle(&mut order);
        let (mut loss_sum, mut weight_sum) = (0.0_f32, 0.0_f32);
        for batch in order.chunks(BATCH_SIZE) {
            if now_ms() - start >= budget_ms {
                if weight_sum > 0.0 {
                    report.epochs += 1;
                    report.final_loss = loss_sum / weight_sum;
                }
                break 'epochs;
            }
            grad.fill(0.0);
            let norm: f32 = batch.iter().map(|&i| data.samples[i].weight).sum::<f32>().max(1e-12);
            for &i in batch {
                let s = &data.samples[i];
                let trace = net.trace(&s.obs);
                let l = loss_and_grad(trace.logits(), usize::from(s.action), s.weight, norm, &mut dlogits);
                loss_sum += l * s.weight;
                weight_sum += s.weight;
                net.backward(&trace, &dlogits, &mut grad, false);
            }
            adam.step(net.params_mut(), &grad);
            for (a, p) in averaged.iter_mut().zip(net.params()) {
                *a += rate * (p - *a);
            }
        }
        report.epochs += 1;
        report.final_loss = loss_sum / weight_sum.max(1e-12);
        history.push(report.final_loss);
        if history.len() > EARLY_STOP_WINDOW {
            let past = history[history.len() - 1 - EARLY_STOP_WINDOW];
            if report.final_loss > past * (1.0 - EARLY_STOP_IMPROVEMENT) {
                break;
            }
        }
    }
    if average {
        net.params_mut().copy_from_slice(&averaged);
    }
    report
}

/// Fraction of samples whose argmax prediction matches the label.
#[must_use]
#[allow(clippy::cast_precision_loss)] // Dataset sizes are far below 2^24.
pub fn accuracy(net: &Mlp, data: &Dataset) -> f32 {
    if data.is_empty() {
        return 0.0;
    }
    let correct = data
        .samples
        .iter()
        .filter(|s| {
            let logits = net.forward(&s.obs);
            argmax(&logits) == usize::from(s.action)
        })
        .count();
    correct as f32 / data.len() as f32
}

/// Index of the largest value (first on ties).
#[must_use]
pub fn argmax(values: &[f32]) -> usize {
    let mut best = 0;
    for (i, v) in values.iter().enumerate() {
        if *v > values[best] {
            best = i;
        }
    }
    best
}

/// Returns the observation width expected by the dataset.
#[must_use]
pub fn obs_size() -> usize {
    OBS_SIZE
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mlp::ARCHITECTURE;

    #[test]
    fn averaging_makes_retraining_steadier() {
        // Retraining the same brain on the same lessons with different shuffles (#245): the
        // averaged results agree more closely than where the last steps landed.
        let data = toy_dataset(600);
        let start = Mlp::new(&ARCHITECTURE, &mut Pcg32::new(9));
        let spread = |average: bool| {
            let runs: Vec<Vec<f32>> = (0..2)
                .map(|seed| {
                    let mut net = start.clone();
                    train_averaged(
                        &mut net,
                        &data,
                        &mut Pcg32::new(seed),
                        3,
                        f64::INFINITY,
                        &mut || 0.0,
                        average,
                    );
                    net.params().to_vec()
                })
                .collect();
            runs[0].iter().zip(&runs[1]).map(|(a, b)| (a - b).powi(2)).sum::<f32>()
        };
        assert!(
            spread(true) < 0.75 * spread(false),
            "{} vs {}",
            spread(true),
            spread(false)
        );
    }

    #[test]
    fn weights_follow_spec() {
        assert!((sample_weight(SampleKind::Demo, Action::Forward) - 1.0).abs() < f32::EPSILON);
        assert!((sample_weight(SampleKind::Correction, Action::Grab) - 3.0).abs() < f32::EPSILON);
        assert!((sample_weight(SampleKind::GoodJob, Action::Drop) - 1.0).abs() < f32::EPSILON);
        assert!((sample_weight(SampleKind::Demo, Action::Wait) - 0.3).abs() < 1e-6);
        assert!((sample_weight(SampleKind::Correction, Action::Wait) - 0.9).abs() < 1e-6);
        assert_eq!(SampleKind::from_index(1), Some(SampleKind::Correction));
        assert_eq!(SampleKind::from_index(0), Some(SampleKind::Demo));
        assert_eq!(SampleKind::from_index(2), Some(SampleKind::GoodJob));
        assert_eq!(SampleKind::from_index(3), None);
        assert_eq!(obs_size(), 299);
    }

    #[test]
    fn cap_drops_oldest_non_corrections_first() {
        let mut d = Dataset::default();
        d.push(&[0.0; 4], Action::Forward, SampleKind::Correction);
        d.push(&[0.0; 4], Action::Wait, SampleKind::Correction);
        for _ in 0..DATASET_CAP {
            d.push(&[1.0; 4], Action::Forward, SampleKind::Demo);
        }
        assert_eq!(d.len(), DATASET_CAP);
        assert!(d.samples[0].is_correction() && d.samples[1].is_correction());
        // All corrections: oldest goes.
        let mut c = Dataset {
            samples: (0..=DATASET_CAP)
                .map(|i| Sample {
                    obs: vec![],
                    action: u8::try_from(i % 6).unwrap(),
                    weight: WEIGHT_CORRECTION,
                })
                .collect(),
        };
        c.enforce_cap();
        assert_eq!(c.len(), DATASET_CAP);
        assert_eq!(c.samples[0].action, 1);
    }

    #[test]
    fn empty_dataset_trains_nothing() {
        let mut rng = Pcg32::new(1);
        let mut net = Mlp::new(&ARCHITECTURE, &mut rng);
        let before = net.clone();
        let r = train(&mut net, &Dataset::default(), &mut rng, 1500.0, &mut || 0.0);
        assert_eq!(
            r,
            TrainReport {
                final_loss: 0.0,
                epochs: 0,
                samples: 0
            }
        );
        assert_eq!(net, before);
        assert!(accuracy(&net, &Dataset::default()).abs() < f32::EPSILON);
        assert_eq!(argmax(&[0.1, 0.5, 0.5]), 1);
    }

    fn toy_dataset(n: usize) -> Dataset {
        let mut rng = Pcg32::new(4);
        let mut d = Dataset::default();
        for _ in 0..n {
            let mut obs = vec![0.0; OBS_SIZE];
            let class = rng.below(6) as usize;
            obs[class * 7] = 1.0;
            obs[class * 7 + 6] = rng.next_f32();
            d.push(&obs, Action::ALL[class], SampleKind::Demo);
        }
        d
    }

    #[test]
    fn budget_stops_training_mid_epoch() {
        let data = toy_dataset(500);
        let mut rng = Pcg32::new(2);
        let mut net = Mlp::new(&ARCHITECTURE, &mut rng);
        let mut t = 0.0;
        let mut clock = || {
            t += 1.0;
            t
        };
        // Budget of 3 ticks: one batch, then stop.
        let r = train(&mut net, &data, &mut rng, 3.0, &mut clock);
        assert_eq!(r.epochs, 1);
        assert!(r.final_loss > 0.0);
        // Zero budget: nothing at all.
        let r = train(&mut net, &data, &mut rng, 0.0, &mut || 0.0);
        assert_eq!(r.epochs, 0);
    }

    #[test]
    fn learns_separable_data() {
        let data = toy_dataset(64);
        let mut rng = Pcg32::new(3);
        let mut net = Mlp::new(&ARCHITECTURE, &mut rng);
        train(&mut net, &data, &mut rng, f64::INFINITY, &mut || 0.0);
        assert!(accuracy(&net, &data) > 0.95);
    }

    #[test]
    fn plateau_triggers_early_stop() {
        // Identical observations with evenly mixed labels: the loss can only reach ln 6.
        let mut data = Dataset::default();
        for i in 0..120 {
            data.push(&[0.5; OBS_SIZE], Action::ALL[i % 5], SampleKind::Demo);
        }
        let mut rng = Pcg32::new(3);
        let mut net = Mlp::new(&ARCHITECTURE, &mut rng);
        let r = train(&mut net, &data, &mut rng, f64::INFINITY, &mut || 0.0);
        assert!(r.epochs < MAX_EPOCHS, "epochs {}", r.epochs);
        assert!((r.final_loss - libm::logf(5.0)).abs() < 0.1, "loss {}", r.final_loss);
    }
}
