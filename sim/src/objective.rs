//! Objectives: what counts as success and failure, and the rewards practice learns from.
//!
//! Rewards come only from the course's goal plus a few universal signals: each goal rule that
//! fires is good, completing the course is good, getting closer (by walking distance) to what the
//! current step needs is a little good, touching a ghost is bad, and time passing is slightly bad.
//! Nothing here knows about "fetch": the goal says what matters.

use crate::course::{blocked_cells, cell_of, distance_field, UNREACHABLE};
use crate::goal::wanted;
use crate::world::{Body, ObjectKind, World, BODY_RADIUS};

/// Reward for each goal rule that fires (a sub-goal or the final one).
pub const REWARD_RULE: f32 = 1.0;
/// Extra reward for completing the course.
pub const REWARD_COMPLETE: f32 = 1.0;
/// Reward for the run's first pickup of a ball the goal needs.
pub const REWARD_PICKUP: f32 = 0.5;
/// Reward for touching a ghost (in training the run continues after a knock-back).
pub const REWARD_GHOST: f32 = -1.0;
/// Reward for a forward step blocked by a wall (walls themselves give nothing; this is wasted time).
pub const REWARD_BUMP: f32 = -0.01;
/// Reward every tick (time matters).
pub const REWARD_TICK: f32 = -0.005;
/// Reward per cell of walking distance gained toward what the current step needs.
pub const REWARD_PROGRESS: f32 = 0.05;
/// How close beyond the body's edge counts as touching a spooky block. It is larger than a step
/// (0.15) so walking up to a block always registers, even when the last step stops short.
pub const TRAP_MARGIN: f32 = 0.2;
/// How far beyond the touching margin a knock-back pushes the Brainling.
pub const KNOCK_BACK: f32 = 0.2;

/// The spooky block the Brainling touches, if any.
fn touched_ghost(world: &World) -> Option<(f32, f32)> {
    let (x, z) = (world.brainling.x, world.brainling.z);
    world
        .objects
        .iter()
        .filter(|o| o.kind == ObjectKind::Spooky)
        .find_map(|o| {
            let px = x.clamp(o.x - 0.5, o.x + 0.5);
            let pz = z.clamp(o.z - 0.5, o.z + 0.5);
            let (dx, dz) = (x - px, z - pz);
            (libm::sqrtf(dx * dx + dz * dz) < BODY_RADIUS + TRAP_MARGIN).then_some((px, pz))
        })
}

/// True when the Brainling touches a spooky block (a trap).
#[must_use]
pub fn trapped(world: &World) -> bool {
    touched_ghost(world).is_some()
}

/// Training's "ouch": pushes the Brainling straight away from the ghost it touches, out of reach,
/// when there is room; otherwise puts it back where it was before the step (`before`).
pub fn knock_back(world: &mut World, before: (f32, f32)) {
    let Some((px, pz)) = touched_ghost(world) else {
        return;
    };
    let b = &world.brainling;
    let (dx, dz) = (b.x - px, b.z - pz);
    let len = libm::sqrtf(dx * dx + dz * dz);
    let reach = BODY_RADIUS + TRAP_MARGIN + KNOCK_BACK;
    let (x, z) = if len > 1e-6 {
        (px + dx / len * reach, pz + dz / len * reach)
    } else {
        before
    };
    let (x, z) = if world.blocked(x, z, BODY_RADIUS, Body::Brainling) {
        before
    } else {
        (x, z)
    };
    world.brainling.x = x;
    world.brainling.z = z;
    world.carry_held_ball();
}

/// Walking distance in cells to the nearest thing the current goal step needs (the wanted balls,
/// or the right pads while carrying one). `None` when nothing is wanted or it is out of reach.
#[must_use]
pub fn goal_distance(world: &World) -> Option<f32> {
    let want = wanted(world);
    let ids = if want.holding { &want.pads } else { &want.balls };
    let blocked = blocked_cells(world);
    let here = cell_of(world.brainling.x, world.brainling.z);
    let d = world
        .objects
        .iter()
        .filter(|o| ids.contains(&o.id))
        .map(|o| distance_field(&blocked, cell_of(o.x, o.z))[here.0][here.1])
        .fold(UNREACHABLE, f32::min);
    (d < UNREACHABLE).then_some(d)
}

/// Everything that happened in one tick, for scoring.
#[allow(clippy::struct_excessive_bools)] // Independent events of one tick.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct StepEvents {
    /// Walking distance to what's needed before the step.
    pub distance_before: Option<f32>,
    /// Walking distance to what's needed after the step.
    pub distance_after: Option<f32>,
    /// A forward step was blocked.
    pub bumped: bool,
    /// The run's first pickup of a wanted ball happened this tick.
    pub first_pickup: bool,
    /// Goal rules that fired this tick.
    pub rules_fired: u32,
    /// The course was completed this tick.
    pub complete: bool,
    /// A ghost was touched.
    pub ghost: bool,
}

/// The reward for one tick. Progress is capped at one cell per tick in either direction (a rule
/// firing changes what's needed, so the distance can jump).
#[must_use]
#[allow(clippy::cast_precision_loss)] // A handful of rules.
pub fn goal_reward(e: &StepEvents) -> f32 {
    let mut r = REWARD_TICK;
    if e.bumped {
        r += REWARD_BUMP;
    }
    if e.first_pickup {
        r += REWARD_PICKUP;
    }
    if let (Some(before), Some(after)) = (e.distance_before, e.distance_after) {
        r += REWARD_PROGRESS * (before - after).clamp(-1.0, 1.0);
    }
    r += REWARD_RULE * e.rules_fired as f32;
    if e.complete {
        r += REWARD_COMPLETE;
    }
    if e.ghost {
        r += REWARD_GHOST;
    }
    r
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::goal::{Condition, Effect, Goal, Rule};
    use crate::world::{Colour, EditOp, Object, Symbol};

    fn put(w: &mut World, kind: ObjectKind, x: f32, z: f32, colour: Colour, symbol: Symbol) -> u32 {
        let id = w.next_id;
        w.objects.push(Object {
            id,
            kind,
            x,
            z,
            colour,
            symbol,
            ..Default::default()
        });
        w.next_id += 1;
        id
    }

    #[test]
    fn traps_are_touching_a_spooky_block() {
        let mut w = World::default();
        assert!(!trapped(&w));
        w.edit(&EditOp::Place {
            kind: ObjectKind::Spooky,
            x: 11,
            z: 9,
            colour: crate::world::Colour::Red,
            symbol: crate::world::Symbol::Star,
        })
        .unwrap(); // spans 11..12
        w.brainling.x = 10.58;
        w.brainling.z = 9.5;
        assert!(trapped(&w), "0.42 from the block edge: touching");
        w.brainling.x = 10.3;
        assert!(!trapped(&w), "0.7 away: a near miss");
    }

    #[test]
    fn knock_back_pushes_out_of_reach_or_undoes_the_step() {
        let mut w = World::default();
        w.edit(&EditOp::Place {
            kind: ObjectKind::Spooky,
            x: 11,
            z: 9,
            colour: Colour::Red,
            symbol: Symbol::Star,
        })
        .unwrap(); // spans 11..12, 9..10
        knock_back(&mut w, (0.0, 0.0)); // not touching: nothing happens
        assert!((w.brainling.x - 10.0).abs() < 1e-6);
        w.brainling.x = 10.58;
        w.brainling.z = 9.5;
        knock_back(&mut w, (10.2, 9.5));
        assert!(!trapped(&w));
        assert!((w.brainling.x - (11.0 - BODY_RADIUS - TRAP_MARGIN - KNOCK_BACK)).abs() < 1e-5);
        // No room to be pushed (a wall right behind): back to where it was.
        let mut v = w.clone();
        v.brainling.x = 10.58;
        v.edit(&EditOp::Place {
            kind: ObjectKind::Wall,
            x: 9,
            z: 9,
            colour: Colour::Red,
            symbol: Symbol::Star,
        })
        .unwrap();
        v.brainling.x = 10.58;
        knock_back(&mut v, (10.45, 9.5));
        assert!((v.brainling.x - 10.45).abs() < 1e-6);
        // Inside the block (no direction to push): back to where it was.
        v.brainling.x = 11.5;
        knock_back(&mut v, (10.4, 9.5));
        assert!((v.brainling.x - 10.4).abs() < 1e-6);
        // A carried ball comes along.
        let mut c = w.clone();
        let ball = put(&mut c, ObjectKind::Ball, 0.0, 0.0, Colour::Red, Symbol::Star);
        c.brainling.holding = Some(ball);
        c.brainling.x = 10.58;
        knock_back(&mut c, (10.2, 9.5));
        assert!(c.objects.iter().any(|o| o.id == ball && o.x > 9.0));
    }

    #[test]
    fn goal_distance_follows_what_is_wanted() {
        let mut w = World::default(); // Brainling at (10, 10)
        assert_eq!(goal_distance(&w), None, "nothing wanted");
        let red = put(&mut w, ObjectKind::Ball, 13.5, 10.5, Colour::Red, Symbol::Star);
        put(&mut w, ObjectKind::Ball, 10.5, 11.5, Colour::Blue, Symbol::Star); // nearer, not wanted
        put(&mut w, ObjectKind::HomePad, 15.5, 10.5, Colour::Red, Symbol::Moon); // wrong symbol
        let star = put(&mut w, ObjectKind::HomePad, 5.5, 10.5, Colour::Red, Symbol::Star);
        assert_eq!(goal_distance(&w), Some(3.0));
        // Carrying it: distance to the star pad, not the nearer moon pad.
        w.brainling.holding = Some(red);
        assert_eq!(goal_distance(&w), Some(5.0));
        // A walled-off target is unreachable.
        let mut boxed = World::default();
        put(&mut boxed, ObjectKind::Ball, 17.5, 17.5, Colour::Red, Symbol::Star);
        put(&mut boxed, ObjectKind::HomePad, 2.5, 2.5, Colour::Red, Symbol::Star);
        for (x, z) in [
            (16, 16),
            (17, 16),
            (18, 16),
            (16, 17),
            (18, 17),
            (16, 18),
            (17, 18),
            (18, 18),
        ] {
            boxed
                .edit(&EditOp::Place {
                    kind: ObjectKind::Wall,
                    x,
                    z,
                    colour: Colour::Red,
                    symbol: Symbol::Star,
                })
                .unwrap();
        }
        assert_eq!(goal_distance(&boxed), None);
        // The goal decides: a blue-on-moon goal wants the blue ball.
        w.brainling.holding = None;
        w.goal = Some(Goal {
            rules: vec![Rule {
                when: vec![Condition::BallOnPad {
                    colour: Colour::Blue,
                    symbol: Symbol::Moon,
                }],
                then: Effect::Complete,
            }],
        });
        assert_eq!(goal_distance(&w), Some(1.0));
        assert!(w.objects.iter().any(|o| o.id == star));
    }

    #[test]
    fn rewards_add_up() {
        let base = StepEvents::default();
        assert!((goal_reward(&base) - REWARD_TICK).abs() < 1e-6);
        let all = StepEvents {
            distance_before: Some(5.0),
            distance_after: Some(2.0),
            bumped: true,
            first_pickup: true,
            rules_fired: 2,
            complete: true,
            ghost: true,
        };
        let expected = REWARD_TICK
            + REWARD_BUMP
            + REWARD_PICKUP
            + REWARD_PROGRESS
            + 2.0 * REWARD_RULE
            + REWARD_COMPLETE
            + REWARD_GHOST;
        assert!((goal_reward(&all) - expected).abs() < 1e-6);
    }
}
