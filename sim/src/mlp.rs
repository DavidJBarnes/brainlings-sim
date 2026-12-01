//! A small fully connected network with `ReLU` hidden layers, hand-written
//! forward and backward passes, and the Adam optimizer.

use crate::rng::Pcg32;

/// The Brainling architecture: 299 → 48 → 48 → 6 (inputs = [`crate::sensors::OBS_SIZE`]).
pub const ARCHITECTURE: [usize; 4] = [crate::sensors::OBS_SIZE, 48, 48, 6];
/// Adam learning rate.
pub const LEARNING_RATE: f32 = 1e-3;
/// Adam first-moment decay.
pub const BETA1: f32 = 0.9;
/// Adam second-moment decay.
pub const BETA2: f32 = 0.999;
/// Adam epsilon.
pub const EPSILON: f32 = 1e-8;

/// A multilayer perceptron. Parameters are stored flat: for each layer,
/// the weight matrix (row-major `[out][in]`) followed by the bias vector.
#[derive(Clone, Debug, PartialEq)]
pub struct Mlp {
    /// Layer widths, input first.
    sizes: Vec<usize>,
    /// Flat parameter vector.
    params: Vec<f32>,
}

/// Activations recorded during a forward pass (input, hidden post-ReLU, logits).
#[derive(Clone, Debug)]
pub struct Trace {
    /// Per-layer activations; `acts[0]` is the input and the last entry the logits.
    pub acts: Vec<Vec<f32>>,
}

impl Trace {
    /// Returns the output logits.
    #[must_use]
    pub fn logits(&self) -> &[f32] {
        self.acts.last().map_or(&[], Vec::as_slice)
    }
}

/// Number of parameters for a set of layer sizes.
#[must_use]
pub fn param_count(sizes: &[usize]) -> usize {
    sizes.windows(2).map(|w| w[0] * w[1] + w[1]).sum()
}

impl Mlp {
    /// Creates a network with He-normal weights and zero biases.
    #[must_use]
    #[allow(clippy::cast_precision_loss)] // Layer widths are small.
    pub fn new(sizes: &[usize], rng: &mut Pcg32) -> Self {
        let mut params = Vec::with_capacity(param_count(sizes));
        for w in sizes.windows(2) {
            let std = libm::sqrtf(2.0 / w[0] as f32);
            params.extend((0..w[0] * w[1]).map(|_| rng.normal() * std));
            params.extend(std::iter::repeat_n(0.0, w[1]));
        }
        Self {
            sizes: sizes.to_vec(),
            params,
        }
    }

    /// Builds a network from sizes and a flat parameter vector; `None` when the length mismatches.
    #[must_use]
    pub fn from_params(sizes: &[usize], params: Vec<f32>) -> Option<Self> {
        (sizes.len() >= 2 && params.len() == param_count(sizes)).then(|| Self {
            sizes: sizes.to_vec(),
            params,
        })
    }

    /// Layer sizes.
    #[must_use]
    pub fn sizes(&self) -> &[usize] {
        &self.sizes
    }

    /// Flat parameters.
    #[must_use]
    pub fn params(&self) -> &[f32] {
        &self.params
    }

    /// Mutable flat parameters.
    pub fn params_mut(&mut self) -> &mut [f32] {
        &mut self.params
    }

    /// Runs a forward pass and keeps every layer's activations.
    #[must_use]
    pub fn trace(&self, input: &[f32]) -> Trace {
        let mut acts = vec![input.to_vec()];
        let mut offset = 0;
        let layers = self.sizes.len() - 1;
        for l in 0..layers {
            let (n_in, n_out) = (self.sizes[l], self.sizes[l + 1]);
            let weights = &self.params[offset..offset + n_in * n_out];
            let mut out = self.params[offset + n_in * n_out..offset + n_in * n_out + n_out].to_vec();
            let prev = &acts[l];
            for (i, &a) in prev.iter().enumerate() {
                if a != 0.0 {
                    for (o, slot) in out.iter_mut().enumerate() {
                        *slot += weights[o * n_in + i] * a;
                    }
                }
            }
            if l + 1 < layers {
                for v in &mut out {
                    *v = v.max(0.0);
                }
            }
            offset += n_in * n_out + n_out;
            acts.push(out);
        }
        Trace { acts }
    }

    /// Returns the output logits for one input.
    #[must_use]
    pub fn forward(&self, input: &[f32]) -> Vec<f32> {
        self.trace(input).acts.pop().unwrap_or_default()
    }

    /// Back-propagates `dlogits` through a trace, accumulating parameter
    /// gradients into `grad`. Returns the gradient with respect to the input
    /// when `want_input` is set (otherwise an empty vector).
    pub fn backward(&self, trace: &Trace, dlogits: &[f32], grad: &mut [f32], want_input: bool) -> Vec<f32> {
        let layers = self.sizes.len() - 1;
        let mut offsets = Vec::with_capacity(layers);
        let mut offset = 0;
        for l in 0..layers {
            offsets.push(offset);
            offset += self.sizes[l] * self.sizes[l + 1] + self.sizes[l + 1];
        }
        let mut delta = dlogits.to_vec();
        for l in (0..layers).rev() {
            let (n_in, n_out) = (self.sizes[l], self.sizes[l + 1]);
            let w_off = offsets[l];
            let b_off = w_off + n_in * n_out;
            let prev = &trace.acts[l];
            for (o, &d) in delta.iter().enumerate() {
                if d != 0.0 {
                    grad[b_off + o] += d;
                    let row = &mut grad[w_off + o * n_in..w_off + (o + 1) * n_in];
                    for (g, &a) in row.iter_mut().zip(prev) {
                        if a != 0.0 {
                            *g += d * a;
                        }
                    }
                }
            }
            if l == 0 && !want_input {
                break;
            }
            let mut prev_delta = vec![0.0_f32; n_in];
            for (o, &d) in delta.iter().enumerate() {
                if d != 0.0 {
                    let row = &self.params[w_off + o * n_in..w_off + (o + 1) * n_in];
                    for (pd, &w) in prev_delta.iter_mut().zip(row) {
                        *pd += w * d;
                    }
                }
            }
            if l > 0 {
                for (pd, &a) in prev_delta.iter_mut().zip(prev) {
                    if a <= 0.0 {
                        *pd = 0.0;
                    }
                }
            }
            delta = prev_delta;
        }
        if want_input {
            delta
        } else {
            Vec::new()
        }
    }
}

/// Numerically stable softmax with temperature.
#[must_use]
pub fn softmax(logits: &[f32], temperature: f32) -> Vec<f32> {
    let max = logits.iter().copied().fold(f32::NEG_INFINITY, f32::max);
    let exps: Vec<f32> = logits.iter().map(|&l| libm::expf((l - max) / temperature)).collect();
    let sum: f32 = exps.iter().sum();
    exps.into_iter().map(|e| e / sum).collect()
}

/// Adam optimizer state.
#[derive(Clone, Debug)]
pub struct Adam {
    /// First moments.
    m: Vec<f32>,
    /// Second moments.
    v: Vec<f32>,
    /// Step counter.
    t: i32,
}

impl Adam {
    /// Creates zeroed optimizer state for `n` parameters.
    #[must_use]
    pub fn new(n: usize) -> Self {
        Self {
            m: vec![0.0; n],
            v: vec![0.0; n],
            t: 0,
        }
    }

    /// Applies one Adam update to `params` using `grad`.
    pub fn step(&mut self, params: &mut [f32], grad: &[f32]) {
        self.t += 1;
        let c1 = 1.0 - libm::powf(BETA1, f32_from_i32(self.t));
        let c2 = 1.0 - libm::powf(BETA2, f32_from_i32(self.t));
        for (((p, &g), m), v) in params.iter_mut().zip(grad).zip(&mut self.m).zip(&mut self.v) {
            *m = BETA1 * *m + (1.0 - BETA1) * g;
            *v = BETA2 * *v + (1.0 - BETA2) * g * g;
            let m_hat = *m / c1;
            let v_hat = *v / c2;
            *p -= LEARNING_RATE * m_hat / (libm::sqrtf(v_hat) + EPSILON);
        }
    }
}

/// Converts a step counter to `f32` (exact below 2^24).
#[allow(clippy::cast_precision_loss)]
fn f32_from_i32(v: i32) -> f32 {
    v as f32
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shapes_and_counts() {
        let mut rng = Pcg32::new(1);
        let net = Mlp::new(&ARCHITECTURE, &mut rng);
        assert_eq!(net.params().len(), 299 * 48 + 48 + 48 * 48 + 48 + 48 * 6 + 6);
        assert_eq!(net.sizes(), &ARCHITECTURE);
        assert_eq!(net.forward(&[0.5; 299]).len(), 6);
        assert!(Mlp::from_params(&[2, 2], vec![0.0; 3]).is_none());
        assert!(Mlp::from_params(&[2], vec![]).is_none());
        let mut copy = Mlp::from_params(&ARCHITECTURE, net.params().to_vec()).unwrap();
        assert_eq!(copy, net);
        copy.params_mut()[0] += 1.0;
        assert_ne!(copy, net);
        let empty = Trace { acts: vec![] };
        assert_eq!(empty.logits().len(), 0);
    }

    #[test]
    fn softmax_sums_to_one() {
        let p = softmax(&[1.0, 2.0, 3.0], 0.7);
        assert!((p.iter().sum::<f32>() - 1.0).abs() < 1e-6);
        assert!(p[2] > p[1] && p[1] > p[0]);
    }

    #[test]
    fn backward_without_input_grad() {
        let mut rng = Pcg32::new(2);
        let net = Mlp::new(&[3, 4, 2], &mut rng);
        let tr = net.trace(&[1.0, 0.0, -1.0]);
        let mut g = vec![0.0; net.params().len()];
        assert_eq!(net.backward(&tr, &[1.0, 0.0], &mut g, false).len(), 0);
        assert!(g.iter().any(|v| *v != 0.0));
        let gi = net.backward(&tr, &[1.0, 0.0], &mut g, true);
        assert_eq!(gi.len(), 3);
    }

    #[test]
    fn adam_descends_a_quadratic() {
        let mut p = vec![5.0_f32, -3.0];
        let mut adam = Adam::new(2);
        for _ in 0..10_000 {
            let g: Vec<f32> = p.iter().map(|x| 2.0 * x).collect();
            adam.step(&mut p, &g);
        }
        assert!(p[0].abs() < 0.2 && p[1].abs() < 0.2, "{p:?}");
    }
}
