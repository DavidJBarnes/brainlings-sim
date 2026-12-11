//! The Brainling's own decisions at runtime: temperature sampling with pointless moves ruled out.

use crate::brainling::{self, Action};
use crate::mlp::{softmax, Mlp};
use crate::rng::Pcg32;
use crate::sensors::{FEATURES_PER_RAY, NUM_RAYS};
use crate::world::World;

/// Policy sampling temperature.
pub const TEMPERATURE: f32 = 0.7;
/// "Boredom": after this many of its own Waits in a row (1 s), the Brainling must do something
/// else. Pauses in kids' demos are recorded as Wait, and the last-action input lets one Wait
/// snowball into sitting still for good.
///
/// Still needed (#208): removing it (#197) looked safe against IQ and scripted demonstrations, but a
/// real kid-taught Brainling then stood still for 2 s+ in 32 of 200 unseen courses (0 with the rule)
/// and completed 96 instead of 107. Kids pause in ways scripted teachers don't; don't remove this
/// again without measuring real kid-taught brains.
pub const BOREDOM_TICKS: u32 = 10;
/// "No dithering": after this many left/right alternations of its own turns in a row, the
/// opposite turn is ruled out, so the Brainling keeps turning the same way or moves. Kids aim
/// by tapping ← → and overshooting; copied, that becomes an endless left-right-left loop.
pub const DITHER_FLIPS: u32 = 3;
/// "Dizzy" (#224): after this many of its own turns the same way in a row (a full circle at 15° a
/// turn), that turn is ruled out until it does something else. Turning makes the next turn more
/// likely (the last-action input), so a spin can snowball forever; kids saw Brainlings spinning on
/// the spot.
pub const DIZZY_TURNS: u32 = 24;
/// "Bump" (#239): after this many of its own Forwards that didn't move it (1 s; turning in between
/// doesn't count as getting anywhere), Forward is ruled out for as long as it still wouldn't move
/// it. Forward makes the next Forward more likely (the last-action input), so a Brainling that walks
/// into a wall can keep walking into it for good, nudging its heading now and then; a kid's IQ-100
/// Brainling stood against the arena wall for 45 s.
pub const BUMP_TICKS: u32 = 10;
/// "Sweep" (#239): after this many ticks of its own without getting anywhere (3 s), it can't turn
/// back the other way, so it keeps turning one way until a way opens and it moves. Looking left,
/// then right, then left again (in runs too long for the no-dither rule) kept a kid's Brainling on
/// the spot for good.
pub const SWEEP_TICKS: u32 = 30;

/// The turn that would undo `last`, if `last` was a turn.
#[must_use]
pub fn opposite_turn(last: Action) -> Option<Action> {
    match last {
        Action::TurnLeft => Some(Action::TurnRight),
        Action::TurnRight => Some(Action::TurnLeft),
        _ => None,
    }
}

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
/// hundreds of them) or any action in `banned` (boredom, no dithering).
pub fn sample(net: &Mlp, obs: &[f32], rng: &mut Pcg32, banned: &[Action]) -> Action {
    let held = holding(obs);
    let mut probs = softmax(&net.forward(obs), TEMPERATURE);
    for (p, a) in probs.iter_mut().zip(Action::ALL) {
        if is_noop(a, held) || banned.contains(&a) {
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
            assert_ne!(sample(&drop_lover, &obs(false), &mut rng, &[]), Action::Drop);
        }
        let grab_lover = biased(Action::Grab);
        for _ in 0..500 {
            assert_ne!(sample(&grab_lover, &obs(true), &mut rng, &[]), Action::Grab);
        }
        // A bored Brainling never waits.
        let wait_lover = biased(Action::Wait);
        for _ in 0..500 {
            assert_ne!(
                sample(&wait_lover, &obs(false), &mut rng, &[Action::Wait]),
                Action::Wait
            );
        }
        assert_eq!(sample(&wait_lover, &obs(false), &mut rng, &[]), Action::Wait);
        let right_lover = biased(Action::TurnRight);
        assert_ne!(
            sample(&right_lover, &obs(false), &mut rng, &[Action::TurnRight]),
            Action::TurnRight
        );
        assert_eq!(opposite_turn(Action::TurnLeft), Some(Action::TurnRight));
        assert_eq!(opposite_turn(Action::TurnRight), Some(Action::TurnLeft));
        assert_eq!(opposite_turn(Action::Forward), None);
        // When the move is useful it is still chosen.
        assert_eq!(sample(&drop_lover, &obs(true), &mut rng, &[]), Action::Drop);
        assert_eq!(sample(&grab_lover, &obs(false), &mut rng, &[]), Action::Grab);
    }
}

/// Getting somewhere means leaving a circle this wide around where it last was (#241): a Brainling
/// wiggling in a corner slides a little along a wall now and then, which isn't getting anywhere.
pub const SPOT_RADIUS: f32 = 0.5;

/// True when a step forward from here is free: it goes (nearly) a whole step. Sliding along a wall
/// or pushing into one isn't.
#[must_use]
pub fn moves_forward(world: &World) -> bool {
    let mut ahead = world.clone();
    brainling::apply(&mut ahead, Action::Forward);
    let went = (ahead.brainling.x - world.brainling.x).hypot(ahead.brainling.z - world.brainling.z);
    went >= 0.9 * brainling::STEP
}

/// What a Brainling has been doing on its own in a Try, for the rules that stop it getting stuck
/// (boredom, no dithering, dizzy, bump, sweep). The kid steering resets them.
#[derive(Clone, Debug, Default)]
pub struct Habits {
    /// Its own Waits in a row (boredom).
    wait_streak: u32,
    /// Left/right alternations of its own turns in a row (no dithering).
    flips: u32,
    /// Its own turns the same way in a row, pauses aside, and which way (dizzy, #224).
    spin: u32,
    spin_way: Option<Action>,
    /// Its own Forwards since it last got anywhere (bump, #239).
    bumps: u32,
    /// Its own ticks since it last got anywhere, and its last turn (sweep, #239).
    still: u32,
    last_turn: Option<Action>,
    /// Where it last got to (getting somewhere is leaving [`SPOT_RADIUS`] around it, #241).
    spot: Option<(f32, f32)>,
}

impl Habits {
    /// The actions ruled out now, in `world`.
    #[must_use]
    pub fn banned(&self, world: &World) -> Vec<Action> {
        let mut banned = Vec::new();
        if self.wait_streak >= BOREDOM_TICKS {
            banned.push(Action::Wait);
        }
        if self.flips >= DITHER_FLIPS {
            banned.extend(opposite_turn(world.brainling.last_action));
        }
        if self.spin >= DIZZY_TURNS {
            banned.extend(self.spin_way);
        }
        if self.still >= SWEEP_TICKS {
            banned.extend(self.last_turn.and_then(opposite_turn));
        }
        if self.bumps >= BUMP_TICKS && !moves_forward(world) {
            banned.push(Action::Forward);
        }
        banned
    }

    /// Notes a tick: `action` (chosen by the Brainling itself when `own`, else the kid's), the
    /// action before it, and where the Brainling is now.
    pub fn note(&mut self, own: bool, action: Action, last: Action, at: (f32, f32)) {
        if !own {
            *self = Habits::default();
            return;
        }
        let spot = *self.spot.get_or_insert(at);
        let moved = (at.0 - spot.0).hypot(at.1 - spot.1) > SPOT_RADIUS;
        if moved {
            self.spot = Some(at);
        }
        self.wait_streak = if action == Action::Wait {
            self.wait_streak + 1
        } else {
            0
        };
        let turning = matches!(action, Action::TurnLeft | Action::TurnRight);
        // A pause doesn't end a spin (#239): the turn before it is the one that counts.
        if action != Action::Wait {
            self.spin = match (turning, Some(action) == self.spin_way) {
                (true, true) => self.spin + 1,
                (true, false) => 1,
                (false, _) => 0,
            };
            self.spin_way = turning.then_some(action);
        }
        self.flips = match action {
            _ if opposite_turn(last) == Some(action) => self.flips + 1,
            Action::TurnLeft | Action::TurnRight => self.flips,
            _ => 0,
        };
        // Only getting somewhere ends a bump; turning on the spot doesn't.
        self.bumps = if moved {
            0
        } else {
            self.bumps + u32::from(action == Action::Forward)
        };
        self.still = if moved { 0 } else { self.still + 1 };
        if turning {
            self.last_turn = Some(action);
        }
    }
}
