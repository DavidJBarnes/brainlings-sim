//! Objectives: what counts as success and failure, and the rewards practice learns from.
//! The first objective is fetch: bring the ball to the home pad without touching a trap.

use crate::course::{blocked_cells, cell_of, distance_field, UNREACHABLE};
use crate::world::{ObjectKind, World, BODY_RADIUS};

/// Reward for delivering the ball.
pub const REWARD_DELIVERED: f32 = 1.0;
/// Reward for the first grab of a run.
pub const REWARD_FIRST_GRAB: f32 = 0.5;
/// Reward for touching a trap (ends the run).
pub const REWARD_TRAP: f32 = -1.0;
/// Reward for a forward step blocked by a wall.
pub const REWARD_BUMP: f32 = -0.01;
/// Reward every tick (time matters).
pub const REWARD_TICK: f32 = -0.005;
/// Reward per cell of walking distance gained toward the current target.
pub const REWARD_PROGRESS: f32 = 0.05;
/// How close beyond the body's edge counts as touching a spooky block. It is larger than a step
/// (0.15) so walking up to a block always registers, even when the last step stops short.
pub const TRAP_MARGIN: f32 = 0.2;

/// True when the Brainling touches a spooky block (a trap).
#[must_use]
pub fn trapped(world: &World) -> bool {
    let (x, z) = (world.brainling.x, world.brainling.z);
    world.objects.iter().filter(|o| o.kind == ObjectKind::Spooky).any(|o| {
        let px = x.clamp(o.x - 0.5, o.x + 0.5);
        let pz = z.clamp(o.z - 0.5, o.z + 0.5);
        let (dx, dz) = (x - px, z - pz);
        libm::sqrtf(dx * dx + dz * dz) < BODY_RADIUS + TRAP_MARGIN
    })
}

/// Walking distance in cells to the current fetch target: the nearest drop point while holding a
/// ball, otherwise the nearest loose ball that is not already on a drop point. `None` when there is no target.
#[must_use]
pub fn fetch_distance(world: &World) -> Option<f32> {
    let b = &world.brainling;
    let blocked = blocked_cells(world);
    let here = cell_of(b.x, b.z);
    let targets: Vec<(f32, f32)> = if b.holding.is_some() {
        world
            .objects
            .iter()
            .filter(|o| o.kind == ObjectKind::HomePad)
            .map(|o| (o.x, o.z))
            .collect()
    } else if world.home_pad().is_none() {
        Vec::new()
    } else {
        world
            .objects
            .iter()
            .filter(|o| o.kind == ObjectKind::Ball && world.pad_at(o.x, o.z).is_none())
            .min_by(|p, q| {
                let d = |o: &&crate::world::Object| (o.x - b.x) * (o.x - b.x) + (o.z - b.z) * (o.z - b.z);
                d(p).total_cmp(&d(q))
            })
            .map(|o| (o.x, o.z))
            .into_iter()
            .collect()
    };
    let d = targets
        .iter()
        .map(|&(x, z)| distance_field(&blocked, cell_of(x, z))[here.0][here.1])
        .fold(UNREACHABLE, f32::min);
    (d < UNREACHABLE).then_some(d)
}

/// Everything that happened in one tick, for scoring.
#[allow(clippy::struct_excessive_bools)] // Independent events of one tick.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct StepEvents {
    /// Walking distance to the target before the step.
    pub distance_before: Option<f32>,
    /// Walking distance to the target after the step.
    pub distance_after: Option<f32>,
    /// A forward step was blocked.
    pub bumped: bool,
    /// The run's first grab happened this tick.
    pub first_grab: bool,
    /// A ball reached home.
    pub delivered: bool,
    /// A trap was touched.
    pub trapped: bool,
}

/// The fetch reward for one tick. Progress is capped at one cell per tick in either direction.
#[must_use]
pub fn fetch_reward(e: &StepEvents) -> f32 {
    let mut r = REWARD_TICK;
    if e.bumped {
        r += REWARD_BUMP;
    }
    if e.first_grab {
        r += REWARD_FIRST_GRAB;
    }
    if let (Some(before), Some(after)) = (e.distance_before, e.distance_after) {
        r += REWARD_PROGRESS * (before - after).clamp(-1.0, 1.0);
    }
    if e.delivered {
        r += REWARD_DELIVERED;
    }
    if e.trapped {
        r += REWARD_TRAP;
    }
    r
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::world::{EditOp, Object};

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
    fn fetch_distance_follows_the_current_target() {
        let mut w = World::default(); // Brainling at (10, 10)
        assert_eq!(fetch_distance(&w), None, "no home pad");
        w.edit(&EditOp::Place {
            kind: ObjectKind::HomePad,
            x: 15,
            z: 10,
            colour: crate::world::Colour::Red,
            symbol: crate::world::Symbol::Star,
        })
        .unwrap();
        assert_eq!(fetch_distance(&w), None, "no ball");
        w.objects.push(Object {
            id: 9,
            kind: ObjectKind::Ball,
            x: 13.5,
            z: 10.5,
            ..Default::default()
        });
        w.next_id = 10;
        assert_eq!(fetch_distance(&w), Some(3.0));
        w.brainling.holding = Some(9);
        assert_eq!(fetch_distance(&w), Some(5.0), "carrying: distance to home");
        // With two loose balls the nearer one is the target.
        w.brainling.holding = None;
        w.objects.push(Object {
            id: 10,
            kind: ObjectKind::Ball,
            x: 8.5,
            z: 10.5,
            ..Default::default()
        });
        w.next_id = 11;
        assert_eq!(fetch_distance(&w), Some(2.0));
        w.objects.pop();
        // A ball already home is not a target.
        w.brainling.holding = None;
        w.objects[1].x = 15.5;
        assert_eq!(fetch_distance(&w), None);
        // A walled-off target is unreachable.
        let mut boxed = World::default();
        boxed
            .edit(&EditOp::Place {
                kind: ObjectKind::HomePad,
                x: 2,
                z: 2,
                colour: crate::world::Colour::Red,
                symbol: crate::world::Symbol::Star,
            })
            .unwrap();
        boxed.objects.push(Object {
            id: 8,
            kind: ObjectKind::Ball,
            x: 17.5,
            z: 17.5,
            ..Default::default()
        });
        boxed.next_id = 9;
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
                    colour: crate::world::Colour::Red,
                    symbol: crate::world::Symbol::Star,
                })
                .unwrap();
        }
        assert_eq!(fetch_distance(&boxed), None);
    }

    #[test]
    fn fetch_distance_targets_the_nearest_drop_point() {
        let mut w = World::default(); // Brainling at (10, 10)
        for x in [17, 6] {
            w.edit(&EditOp::Place {
                kind: ObjectKind::HomePad,
                x,
                z: 10,
                colour: crate::world::Colour::Red,
                symbol: crate::world::Symbol::Star,
            })
            .unwrap();
        }
        w.objects.push(Object {
            id: 9,
            kind: ObjectKind::Ball,
            x: 10.5,
            z: 10.5,
            ..Default::default()
        });
        w.next_id = 10;
        w.brainling.holding = Some(9);
        assert_eq!(fetch_distance(&w), Some(4.0));
        // A ball resting on either pad is not a target.
        w.brainling.holding = None;
        w.objects[2].x = 17.5;
        assert_eq!(fetch_distance(&w), None);
    }

    #[test]
    fn rewards_add_up() {
        let base = StepEvents::default();
        assert!((fetch_reward(&base) - REWARD_TICK).abs() < 1e-6);
        let all = StepEvents {
            distance_before: Some(5.0),
            distance_after: Some(2.0),
            bumped: true,
            first_grab: true,
            delivered: true,
            trapped: true,
        };
        let expected = REWARD_TICK + REWARD_BUMP + REWARD_FIRST_GRAB + REWARD_PROGRESS + REWARD_DELIVERED + REWARD_TRAP;
        assert!((fetch_reward(&all) - expected).abs() < 1e-6);
    }
}
