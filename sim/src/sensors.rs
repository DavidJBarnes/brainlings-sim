//! Ray-cast sensors that turn the world into the network's observation vector.

use std::f32::consts::TAU;

use crate::brainling::NUM_ACTIONS;
use crate::world::{Body, HitClass, World};

/// Number of sensor rays.
pub const NUM_RAYS: usize = 32;
/// Maximum ray range in world units.
pub const RAY_RANGE: f32 = 10.0;
/// Number of hit classes (one-hot width per ray).
pub const NUM_CLASSES: usize = 6;
/// Features per ray: one-hot class plus proximity.
pub const FEATURES_PER_RAY: usize = NUM_CLASSES + 1;
/// Total observation size: 32 × 7 + holding + one-hot last action = 231.
pub const OBS_SIZE: usize = NUM_RAYS * FEATURES_PER_RAY + 1 + NUM_ACTIONS;

/// One ray's reading.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct RayHit {
    /// Hit class.
    pub class: HitClass,
    /// Distance to the hit (range when nothing is hit).
    pub distance: f32,
}

/// Returns the absolute angle of ray `i` for a body facing `heading`.
#[must_use]
#[allow(clippy::cast_precision_loss)] // i < 32.
pub fn ray_angle(heading: f32, i: usize) -> f32 {
    heading + TAU * i as f32 / NUM_RAYS as f32
}

/// Casts all 32 rays from the Brainling.
#[must_use]
pub fn cast_rays(world: &World) -> [RayHit; NUM_RAYS] {
    let b = &world.brainling;
    std::array::from_fn(|i| {
        let (class, distance) = world.cast(b.x, b.z, ray_angle(b.heading, i), RAY_RANGE, Body::Brainling);
        RayHit { class, distance }
    })
}

/// Builds the 231-float observation for the Brainling.
#[must_use]
pub fn observe(world: &World) -> ([f32; OBS_SIZE], [RayHit; NUM_RAYS]) {
    let hits = cast_rays(world);
    let mut obs = [0.0_f32; OBS_SIZE];
    for (i, hit) in hits.iter().enumerate() {
        let base = i * FEATURES_PER_RAY;
        obs[base + hit.class as usize] = 1.0;
        if hit.class != HitClass::None {
            obs[base + NUM_CLASSES] = 1.0 - hit.distance / RAY_RANGE;
        }
    }
    let tail = NUM_RAYS * FEATURES_PER_RAY;
    obs[tail] = if world.brainling.holding.is_some() { 1.0 } else { 0.0 };
    obs[tail + 1 + world.brainling.last_action as usize] = 1.0;
    (obs, hits)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::brainling::Action;
    use crate::world::{EditOp, ObjectKind};

    #[test]
    fn observation_layout() {
        assert_eq!(OBS_SIZE, 231);
        let mut w = World::default();
        w.edit(&EditOp::Place {
            kind: ObjectKind::Ball,
            x: 12,
            z: 9,
        })
        .unwrap();
        w.brainling.z = 9.5;
        w.brainling.last_action = Action::TurnLeft;
        let (obs, hits) = observe(&w);
        // Ray 0 sees the ball ahead (edge at 2.2).
        assert_eq!(hits[0].class, HitClass::Ball);
        assert!((obs[2] - 1.0).abs() < f32::EPSILON);
        assert!((obs[6] - (1.0 - 2.2 / 10.0)).abs() < 1e-5);
        assert!(obs[OBS_SIZE - 7].abs() < f32::EPSILON, "not holding");
        assert!((obs[OBS_SIZE - 6 + 1] - 1.0).abs() < f32::EPSILON);
        // Some rays reach nothing within range.
        let none = hits.iter().position(|h| h.class == HitClass::None).unwrap();
        assert!((obs[none * FEATURES_PER_RAY] - 1.0).abs() < f32::EPSILON);
        assert!(obs[none * FEATURES_PER_RAY + NUM_CLASSES].abs() < f32::EPSILON);
        // Every ray has exactly one class bit.
        for r in 0..NUM_RAYS {
            let s: f32 = obs[r * FEATURES_PER_RAY..r * FEATURES_PER_RAY + NUM_CLASSES]
                .iter()
                .sum();
            assert!((s - 1.0).abs() < f32::EPSILON);
        }
        w.brainling.holding = Some(1);
        let (obs, hits) = observe(&w);
        assert!((obs[OBS_SIZE - 7] - 1.0).abs() < f32::EPSILON);
        assert_ne!(hits[0].class, HitClass::Ball, "held ball is excluded");
    }

    #[test]
    fn ray_angles_cover_circle() {
        assert!(ray_angle(0.0, 0).abs() < f32::EPSILON);
        assert!((ray_angle(1.0, 8) - (1.0 + TAU / 4.0)).abs() < 1e-6);
    }
}
