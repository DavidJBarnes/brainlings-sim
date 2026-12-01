//! Ray-cast sensors that turn the world into the network's observation vector.

use std::f32::consts::TAU;

use crate::brainling::NUM_ACTIONS;
use crate::world::{Body, HitClass, ObjectKind, World};

/// Number of sensor rays.
pub const NUM_RAYS: usize = 32;
/// Maximum ray range in world units.
pub const RAY_RANGE: f32 = 10.0;
/// Number of hit classes (one-hot width per ray).
pub const NUM_CLASSES: usize = 6;
/// Features per ray: one-hot class plus proximity.
pub const FEATURES_PER_RAY: usize = NUM_CLASSES + 1;
/// Things the Brainling can sense the direction of: the nearest loose ball and the home pad.
pub const SENSES: usize = 2;
/// Features per sensed thing: sine and cosine of its bearing relative to the heading, and proximity.
pub const SENSE_FEATURES: usize = 3;
/// Distance at which sensed proximity reaches zero (the arena diagonal is about 28).
pub const SENSE_RANGE: f32 = 20.0;
/// Index of the first sense feature in the observation.
pub const SENSE_OFFSET: usize = NUM_RAYS * FEATURES_PER_RAY + 1 + NUM_ACTIONS;
/// Total observation size: 32 × 7 rays + holding + one-hot last action + 2 × 3 senses = 237.
pub const OBS_SIZE: usize = SENSE_OFFSET + SENSES * SENSE_FEATURES;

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

/// Builds the 237-float observation for the Brainling.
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
    for (i, kind) in [ObjectKind::Ball, ObjectKind::HomePad].into_iter().enumerate() {
        if let Some((dx, dz)) = nearest(world, kind) {
            let base = SENSE_OFFSET + i * SENSE_FEATURES;
            let bearing = libm::atan2f(dz, dx) - world.brainling.heading;
            obs[base] = libm::sinf(bearing);
            obs[base + 1] = libm::cosf(bearing);
            obs[base + 2] = (1.0 - libm::sqrtf(dx * dx + dz * dz) / SENSE_RANGE).max(0.0);
        }
    }
    (obs, hits)
}

/// Offset from the Brainling to the nearest object of `kind`, ignoring a held ball.
#[must_use]
pub fn nearest(world: &World, kind: ObjectKind) -> Option<(f32, f32)> {
    let b = &world.brainling;
    world
        .objects
        .iter()
        .filter(|o| o.kind == kind && Some(o.id) != b.holding)
        .map(|o| (o.x - b.x, o.z - b.z))
        .min_by(|p, q| (p.0 * p.0 + p.1 * p.1).total_cmp(&(q.0 * q.0 + q.1 * q.1)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::brainling::Action;
    use crate::world::{EditOp, ObjectKind};

    #[test]
    fn observation_layout() {
        assert_eq!(OBS_SIZE, 237);
        let mut w = World::default();
        w.edit(&EditOp::Place {
            kind: ObjectKind::Ball,
            x: 12,
            z: 9,
            colour: crate::world::Colour::Red,
            symbol: crate::world::Symbol::Star,
        })
        .unwrap();
        w.brainling.z = 9.5;
        w.brainling.last_action = Action::TurnLeft;
        let (obs, hits) = observe(&w);
        // Ray 0 sees the ball ahead (edge at 2.2).
        assert_eq!(hits[0].class, HitClass::Ball);
        assert!((obs[2] - 1.0).abs() < f32::EPSILON);
        assert!((obs[6] - (1.0 - 2.2 / 10.0)).abs() < 1e-5);
        assert!(obs[SENSE_OFFSET - 7].abs() < f32::EPSILON, "not holding");
        assert!((obs[SENSE_OFFSET - 6 + 1] - 1.0).abs() < f32::EPSILON);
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
        assert!((obs[SENSE_OFFSET - 7] - 1.0).abs() < f32::EPSILON);
        assert_ne!(hits[0].class, HitClass::Ball, "held ball is excluded");
    }

    #[test]
    fn senses_direction_of_ball_and_home() {
        let mut w = World::default(); // Brainling at (10, 10) facing +x
        let at = |w: &World, i: usize| {
            let (o, _) = observe(w);
            let b = SENSE_OFFSET + i * SENSE_FEATURES;
            (o[b], o[b + 1], o[b + 2])
        };
        assert_eq!(at(&w, 0), (0.0, 0.0, 0.0), "nothing to sense");
        w.objects.push(crate::world::Object {
            id: 1,
            kind: ObjectKind::Ball,
            x: 14.0,
            z: 10.0,
            ..Default::default()
        });
        w.objects.push(crate::world::Object {
            id: 2,
            kind: ObjectKind::Ball,
            x: 10.0,
            z: 18.0,
            ..Default::default()
        });
        w.objects.push(crate::world::Object {
            id: 3,
            kind: ObjectKind::HomePad,
            x: 10.0,
            z: 15.0,
            ..Default::default()
        });
        w.next_id = 4;
        let (s, c, p) = at(&w, 0); // nearest ball straight ahead, 4 away
        assert!(s.abs() < 1e-6 && (c - 1.0).abs() < 1e-6 && (p - 0.8).abs() < 1e-6);
        let (s, c, p) = at(&w, 1); // home to the left (+z), 5 away
        assert!((s - 1.0).abs() < 1e-6 && c.abs() < 1e-6 && (p - 0.75).abs() < 1e-6);
        w.brainling.holding = Some(1); // a held ball is not sensed: the other one is
        let (s, _, p) = at(&w, 0);
        assert!((s - 1.0).abs() < 1e-6 && (p - 0.6).abs() < 1e-6);
        w.brainling.x = 1.0; // far away: proximity bottoms out at zero
        w.objects[1].x = 19.0;
        w.objects[1].z = 19.0;
        assert!(at(&w, 0).2.abs() < 1e-6);
    }

    #[test]
    fn ray_angles_cover_circle() {
        assert!(ray_angle(0.0, 0).abs() < f32::EPSILON);
        assert!((ray_angle(1.0, 8) - (1.0 + TAU / 4.0)).abs() < 1e-6);
    }
}
