//! The player avatar: kid-controlled, never autonomous.

use serde::{Deserialize, Serialize};

use crate::brainling::{next_pose, Action};
use crate::world::{Body, Shape, World, BODY_RADIUS};

/// The player's avatar body.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Avatar {
    /// Center x.
    pub x: f32,
    /// Center z.
    pub z: f32,
    /// Heading in radians.
    pub heading: f32,
}

impl Avatar {
    /// Creates an avatar at (x, z) facing `heading`.
    #[must_use]
    pub fn new(x: f32, z: f32, heading: f32) -> Self {
        Self { x, z, heading }
    }

    /// Returns the body's collision shape.
    #[must_use]
    pub fn shape(&self) -> Shape {
        Shape::Circle {
            x: self.x,
            z: self.z,
            r: BODY_RADIUS,
        }
    }
}

/// Moves the avatar in `world`. Grab, Drop and Wait do nothing.
pub fn apply(world: &mut World, action: Action) {
    let a = &world.avatar;
    let (x, z, h) = next_pose(a.x, a.z, a.heading, action);
    if let Some((x, z)) = world.slide(a.x, a.z, x, z, Body::Avatar) {
        world.avatar = Avatar::new(x, z, h);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn avatar_moves_and_collides() {
        let mut w = World::default();
        apply(&mut w, Action::Forward);
        assert!((w.avatar.x - 3.15).abs() < 1e-5);
        apply(&mut w, Action::TurnLeft);
        assert!(w.avatar.heading > 0.0);
        let before = w.avatar.clone();
        apply(&mut w, Action::Grab);
        assert_eq!(w.avatar, before);
        w.avatar = Avatar::new(0.4, 5.0, std::f32::consts::PI);
        apply(&mut w, Action::Forward);
        assert!((w.avatar.x - 0.4).abs() < 1e-6);
        // Walking into the edge at an angle slides along it.
        w.avatar = Avatar::new(0.4, 5.0, std::f32::consts::PI * 0.75);
        apply(&mut w, Action::Forward);
        assert!(w.avatar.x >= crate::world::BODY_RADIUS && w.avatar.x < 0.45 && w.avatar.z > 5.0);
        // In a corner, nothing is free.
        w.avatar = Avatar::new(0.4, 0.4, std::f32::consts::PI * 1.25);
        apply(&mut w, Action::Forward);
        assert_eq!((w.avatar.x, w.avatar.z), (0.4, 0.4));
    }
}
