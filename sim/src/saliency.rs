//! What the Brainling paid attention to ("brain glow"), from input gradients.

use crate::mlp::Mlp;
use crate::sensors::{FEATURES_PER_RAY, NUM_RAYS, SENSES, SENSE_FEATURES, SENSE_OFFSET};

/// Influence of each ray and each sense on one decision, scaled together so the strongest is 1.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Influence {
    /// Per-ray influence.
    pub rays: [f32; NUM_RAYS],
    /// Influence of the nose.
    pub senses: [f32; SENSES],
}

/// Σ |grad × input| over a span of the observation.
fn span_influence(grad: &[f32], obs: &[f32], span: std::ops::Range<usize>) -> f32 {
    grad[span.clone()]
        .iter()
        .zip(&obs[span])
        .map(|(g, x)| (g * x).abs())
        .sum()
}

/// Computes how much each ray (over its features) and each sense (over its 3 features)
/// influenced `action`'s logit, normalized jointly so the strongest is 1 (all zeros when
/// nothing had influence).
#[must_use]
pub fn influence(net: &Mlp, obs: &[f32], action: usize) -> Influence {
    let trace = net.trace(obs);
    let mut onehot = vec![0.0_f32; trace.logits().len()];
    onehot[action] = 1.0;
    let mut scratch = vec![0.0_f32; net.params().len()];
    let grad = net.backward(&trace, &onehot, &mut scratch, true);
    let mut out = Influence {
        rays: [0.0; NUM_RAYS],
        senses: [0.0; SENSES],
    };
    for (r, slot) in out.rays.iter_mut().enumerate() {
        *slot = span_influence(&grad, obs, r * FEATURES_PER_RAY..(r + 1) * FEATURES_PER_RAY);
    }
    for (s, slot) in out.senses.iter_mut().enumerate() {
        let start = SENSE_OFFSET + s * SENSE_FEATURES;
        *slot = span_influence(&grad, obs, start..start + SENSE_FEATURES);
    }
    let max = out.rays.iter().chain(&out.senses).copied().fold(0.0_f32, f32::max);
    if max > 0.0 {
        for v in out.rays.iter_mut().chain(out.senses.iter_mut()) {
            *v /= max;
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mlp::ARCHITECTURE;
    use crate::rng::Pcg32;
    use crate::sensors::OBS_SIZE;

    #[test]
    fn influence_is_normalized_jointly() {
        let net = Mlp::new(&ARCHITECTURE, &mut Pcg32::new(1));
        let mut obs = vec![0.0; OBS_SIZE];
        for r in 0..NUM_RAYS {
            obs[r * FEATURES_PER_RAY + 1] = 1.0;
            obs[r * FEATURES_PER_RAY + FEATURES_PER_RAY - 2] = 0.1 * f32::from(u8::try_from(r % 5).unwrap());
        }
        obs[SENSE_OFFSET..].copy_from_slice(&[0.0, 1.0, 0.8]);
        let inf = influence(&net, &obs, 0);
        let all: Vec<f32> = inf.rays.iter().chain(&inf.senses).copied().collect();
        assert!(all.iter().all(|v| (0.0..=1.0).contains(v)));
        assert!(all.iter().any(|v| (*v - 1.0).abs() < 1e-6));
        assert!(inf.senses.iter().all(|v| *v > 0.0));
    }

    #[test]
    fn zero_input_gives_zero_influence() {
        let net = Mlp::new(&ARCHITECTURE, &mut Pcg32::new(1));
        let inf = influence(&net, &[0.0; OBS_SIZE], 2);
        assert!(inf.rays.iter().chain(&inf.senses).all(|v| *v == 0.0));
    }
}
