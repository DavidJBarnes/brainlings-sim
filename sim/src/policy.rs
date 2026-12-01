//! The Brainling's own decisions at runtime: temperature sampling with pointless moves ruled out.

use crate::brainling::Action;
use crate::mlp::{softmax, Mlp};
use crate::rng::Pcg32;
use crate::sensors::{FEATURES_PER_RAY, NUM_RAYS};

/// Policy sampling temperature.
pub const TEMPERATURE: f32 = 0.7;
/// "Boredom": after this many of its own Waits in a row (1 s), the Brainling must do something
/// else. Pauses in kids' demos are recorded as Wait, and the last-action input lets one Wait
/// snowball into sitting still for good.
pub const BOREDOM_TICKS: u32 = 10;

/// True when `action` cannot do anything: dropping with empty hands, or grabbing while holding.
#[must_use]
pub fn is_noop(action: Action, holding: bool) -> bool {
    matches!((action, holding), (Action::Drop, false) | (Action::Grab, true))
}

/// Reads the "holding a ball" flag from an observation.
#[must_use]
pub fn holding(obs: &[f32]) -> bool {
    obs[NUM_RAYS * FEATURES_PER_RAY] > 0.5
}

/// Samples the Brainling's next action at the policy temperature, never choosing a no-op
/// Grab or Drop (without this, the last-action input lets a single empty Drop snowball into
/// hundreds of them), and never Wait when `allow_wait` is false.
pub fn sample(net: &Mlp, obs: &[f32], rng: &mut Pcg32, allow_wait: bool) -> Action {
    let held = holding(obs);
    let mut probs = softmax(&net.forward(obs), TEMPERATURE);
    for (p, a) in probs.iter_mut().zip(Action::ALL) {
        if is_noop(a, held) || (a == Action::Wait && !allow_wait) {
            *p = 0.0;
        }
    }
    let total: f32 = probs.iter().sum();
    let u = rng.next_f32() * total;
    let mut acc = 0.0;
    let mut chosen = Action::Wait;
    for (p, a) in probs.iter().zip(Action::ALL) {
        acc += p;
        if u < acc {
            chosen = a;
            break;
        }
    }
    chosen
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mlp::ARCHITECTURE;
    use crate::sensors::OBS_SIZE;

    /// A network whose output strongly prefers `action` regardless of input.
    fn biased(action: Action) -> Mlp {
        let mut net = Mlp::new(&ARCHITECTURE, &mut Pcg32::new(1));
        let n = net.params().len();
        net.params_mut()[n - 6 + usize::from(action.index())] = 50.0;
        net
    }

    fn obs(holding: bool) -> Vec<f32> {
        let mut o = vec![0.0; OBS_SIZE];
        o[NUM_RAYS * FEATURES_PER_RAY] = if holding { 1.0 } else { 0.0 };
        o
    }

    #[test]
    fn noops_are_recognised() {
        assert!(is_noop(Action::Drop, false));
        assert!(is_noop(Action::Grab, true));
        assert!(!is_noop(Action::Drop, true));
        assert!(!is_noop(Action::Grab, false));
        assert!(!is_noop(Action::Forward, false));
        assert!(holding(&obs(true)));
        assert!(!holding(&obs(false)));
    }

    #[test]
    fn never_samples_a_pointless_move() {
        let mut rng = Pcg32::new(3);
        let drop_lover = biased(Action::Drop);
        for _ in 0..500 {
            assert_ne!(sample(&drop_lover, &obs(false), &mut rng, true), Action::Drop);
        }
        let grab_lover = biased(Action::Grab);
        for _ in 0..500 {
            assert_ne!(sample(&grab_lover, &obs(true), &mut rng, true), Action::Grab);
        }
        // A bored Brainling never waits.
        let wait_lover = biased(Action::Wait);
        for _ in 0..500 {
            assert_ne!(sample(&wait_lover, &obs(false), &mut rng, false), Action::Wait);
        }
        assert_eq!(sample(&wait_lover, &obs(false), &mut rng, true), Action::Wait);
        // When the move is useful it is still chosen.
        assert_eq!(sample(&drop_lover, &obs(true), &mut rng, true), Action::Drop);
        assert_eq!(sample(&grab_lover, &obs(false), &mut rng, true), Action::Grab);
    }
}
