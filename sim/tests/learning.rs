//! Gradient check and convergence on a synthetic separable dataset.

use brainlings_sim::brainling::Action;
use brainlings_sim::mlp::{softmax, Mlp, ARCHITECTURE};
use brainlings_sim::rng::Pcg32;
use brainlings_sim::sensors::OBS_SIZE;
use brainlings_sim::train::{accuracy, train, Dataset, SampleKind};

/// Weighted cross-entropy of one sample, in f64 for finite differences.
fn loss(net: &Mlp, x: &[f32], target: usize) -> f64 {
    let p = softmax(&net.forward(x), 1.0);
    -f64::from(p[target]).ln()
}

#[test]
fn gradient_check_matches_backprop() {
    let mut rng = Pcg32::new(99);
    let net = Mlp::new(&ARCHITECTURE, &mut rng);
    // Inputs in [0, 1) like real observations (one-hot classes and proximities).
    let x: Vec<f32> = (0..OBS_SIZE).map(|_| rng.range(0.0, 1.0)).collect();
    let target = 3;
    let trace = net.trace(&x);
    let p = softmax(trace.logits(), 1.0);
    let dlogits: Vec<f32> = p
        .iter()
        .enumerate()
        .map(|(i, v)| v - if i == target { 1.0 } else { 0.0 })
        .collect();
    let mut grad = vec![0.0; net.params().len()];
    net.backward(&trace, &dlogits, &mut grad, false);

    // Relative error of the sampled gradient vector: ‖num − ana‖ / (‖num‖ + ‖ana‖).
    // A 1e-3 step keeps ReLU-kink crossings rare with the 231-wide input (measured ≈ 4e-4).
    let eps = 1e-3_f32;
    let (mut diff, mut n_num, mut n_ana) = (0.0_f64, 0.0_f64, 0.0_f64);
    let mut checked = 0;
    for k in (0..net.params().len()).step_by(7) {
        let mut plus = net.clone();
        plus.params_mut()[k] += eps;
        let mut minus = net.clone();
        minus.params_mut()[k] -= eps;
        let numeric = (loss(&plus, &x, target) - loss(&minus, &x, target)) / (2.0 * f64::from(eps));
        let analytic = f64::from(grad[k]);
        diff += (numeric - analytic).powi(2);
        n_num += numeric.powi(2);
        n_ana += analytic.powi(2);
        checked += 1;
    }
    let rel = diff.sqrt() / (n_num.sqrt() + n_ana.sqrt());
    assert!(checked > 1000, "only {checked} parameters checked");
    assert!(n_ana > 0.0);
    assert!(rel < 1e-3, "relative error {rel}");
}

#[test]
fn input_gradient_matches_finite_difference() {
    let mut rng = Pcg32::new(5);
    let net = Mlp::new(&[8, 6, 4], &mut rng);
    let x: Vec<f32> = (0..8).map(|_| rng.range(0.1, 1.0)).collect();
    let trace = net.trace(&x);
    let mut scratch = vec![0.0; net.params().len()];
    let gi = net.backward(&trace, &[0.0, 1.0, 0.0, 0.0], &mut scratch, true);
    let eps = 1e-2_f32;
    for k in 0..8 {
        let (mut xp, mut xm) = (x.clone(), x.clone());
        xp[k] += eps;
        xm[k] -= eps;
        let numeric = (net.forward(&xp)[1] - net.forward(&xm)[1]) / (2.0 * eps);
        assert!((numeric - gi[k]).abs() < 1e-3 * numeric.abs().max(1.0), "input {k}");
    }
}

#[test]
fn converges_on_separable_data() {
    let mut rng = Pcg32::new(21);
    let mut data = Dataset::default();
    for _ in 0..600 {
        let mut obs = vec![0.0; OBS_SIZE];
        let class = rng.below(6) as usize;
        // Class is encoded by which ray sees a ball, plus noise elsewhere.
        obs[class * 2 * 7 + 2] = 1.0;
        obs[class * 2 * 7 + 6] = rng.range(0.2, 1.0);
        for _ in 0..5 {
            let r = rng.below(32) as usize;
            obs[r * 7 + 1] = 1.0;
        }
        data.push(&obs, Action::ALL[class], SampleKind::Demo);
    }
    let mut net = Mlp::new(&ARCHITECTURE, &mut rng);
    let report = train(&mut net, &data, &mut rng, f64::INFINITY, &mut || 0.0);
    let acc = accuracy(&net, &data);
    assert!(acc > 0.95, "accuracy {acc} after {} epochs", report.epochs);
}
