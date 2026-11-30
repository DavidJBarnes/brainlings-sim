//! Per-ray influence ("brain glow") from input gradients.

use crate::mlp::Mlp;
use crate::sensors::{FEATURES_PER_RAY, NUM_RAYS};

/// Computes per-ray influence on `action`'s logit: Σ |grad × input| over each
/// ray's 7 features, normalized so the strongest ray is 1 (all zeros when no
/// ray has influence).
#[must_use]
pub fn ray_saliency(net: &Mlp, obs: &[f32], action: usize) -> [f32; NUM_RAYS] {
    let trace = net.trace(obs);
    let mut onehot = vec![0.0_f32; trace.logits().len()];
    onehot[action] = 1.0;
    let mut scratch = vec![0.0_f32; net.params().len()];
    let grad = net.backward(&trace, &onehot, &mut scratch, true);
    let mut out = [0.0_f32; NUM_RAYS];
    for (r, slot) in out.iter_mut().enumerate() {
        let span = r * FEATURES_PER_RAY..(r + 1) * FEATURES_PER_RAY;
        *slot = grad[span.clone()]
            .iter()
            .zip(&obs[span])
            .map(|(g, x)| (g * x).abs())
            .sum();
    }
    let max = out.iter().copied().fold(0.0_f32, f32::max);
    if max > 0.0 {
        for v in &mut out {
            *v /= max;
        }
    }
    out
}

#[cfg(test)]
#[allow(clippy::cast_precision_loss, clippy::too_many_lines)] // Small test literals and table-style tests.
mod tests {
    use super::*;
    use crate::mlp::ARCHITECTURE;
    use crate::rng::Pcg32;

    #[test]
    fn saliency_is_normalized() {
        let net = Mlp::new(&ARCHITECTURE, &mut Pcg32::new(1));
        let mut obs = vec![0.0; crate::sensors::OBS_SIZE];
        for r in 0..NUM_RAYS {
            obs[r * 7 + 1] = 1.0;
            obs[r * 7 + 6] = 0.1 * (r as f32 % 5.0);
        }
        let s = ray_saliency(&net, &obs, 0);
        assert!(s.iter().all(|v| (0.0..=1.0).contains(v)));
        assert!(s.iter().any(|v| (*v - 1.0).abs() < 1e-6));
    }

    #[test]
    fn zero_input_gives_zero_saliency() {
        let net = Mlp::new(&ARCHITECTURE, &mut Pcg32::new(1));
        let s = ray_saliency(&net, &[0.0; crate::sensors::OBS_SIZE], 2);
        assert!(s.iter().all(|v| *v == 0.0));
    }
}
