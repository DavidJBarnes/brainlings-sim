//! The Brainling body: pose, actions, grab and drop.

use serde::{Deserialize, Serialize};

use crate::world::{Body, Shape, World, BODY_RADIUS};

/// Distance moved by `Forward` in one tick.
pub const STEP: f32 = 0.15;
/// Rotation applied by a turn in one tick (15°).
pub const TURN: f32 = 15.0 * std::f32::consts::PI / 180.0;
/// Maximum ball-center distance for `Grab`.
pub const GRAB_RANGE: f32 = 0.8;
/// Maximum angle off heading for `Grab` (45°; the spec's 30° proved too finicky in playtests).
pub const GRAB_ANGLE: f32 = 45.0 * std::f32::consts::PI / 180.0;
/// A ball whose center is under the Brainling's body can be grabbed facing any way.
pub const GRAB_UNDER: f32 = BODY_RADIUS;
/// Distance in front of the Brainling where `Drop` places the ball.
pub const DROP_DISTANCE: f32 = 0.6;
/// Distance in front of the Brainling where a held ball is carried.
pub const HANDS_DISTANCE: f32 = 0.5;
/// Number of discrete actions.
pub const NUM_ACTIONS: usize = 6;

/// Discrete actions, in network output order.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Action {
    /// Move forward along the heading.
    Forward = 0,
    /// Rotate counter-clockwise (heading increases).
    TurnLeft = 1,
    /// Rotate clockwise (heading decreases).
    TurnRight = 2,
    /// Pick up a ball in front.
    Grab = 3,
    /// Put the held ball down in front.
    Drop = 4,
    /// Do nothing.
    Wait = 5,
}

impl Action {
    /// All actions in index order.
    pub const ALL: [Action; NUM_ACTIONS] = [
        Action::Forward,
        Action::TurnLeft,
        Action::TurnRight,
        Action::Grab,
        Action::Drop,
        Action::Wait,
    ];

    /// Converts an action index into an action.
    #[must_use]
    pub fn from_index(index: u8) -> Option<Action> {
        Action::ALL.get(usize::from(index)).copied()
    }

    /// Returns the action's index.
    #[must_use]
    pub fn index(self) -> u8 {
        self as u8
    }
}

/// Wraps an angle into `(-π, π]`.
#[must_use]
pub fn wrap_angle(a: f32) -> f32 {
    use std::f32::consts::{PI, TAU};
    let mut r = a % TAU;
    if r > PI {
        r -= TAU;
    } else if r <= -PI {
        r += TAU;
    }
    r
}

/// Returns the pose after a movement action (no collision check).
#[must_use]
pub fn next_pose(x: f32, z: f32, heading: f32, action: Action) -> (f32, f32, f32) {
    match action {
        Action::Forward => (x + STEP * libm::cosf(heading), z + STEP * libm::sinf(heading), heading),
        Action::TurnLeft => (x, z, wrap_angle(heading + TURN)),
        Action::TurnRight => (x, z, wrap_angle(heading - TURN)),
        Action::Grab | Action::Drop | Action::Wait => (x, z, heading),
    }
}

/// The Brainling's body state.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Brainling {
    /// Center x.
    pub x: f32,
    /// Center z.
    pub z: f32,
    /// Heading in radians (0 = +x, increasing toward +z).
    pub heading: f32,
    /// Identifier of the held ball, if any.
    pub holding: Option<u32>,
    /// The action executed on the previous tick.
    pub last_action: Action,
}

/// Side effects of one Brainling action.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Outcome {
    /// A ball was picked up.
    pub grabbed: bool,
    /// A ball was put down.
    pub dropped: bool,
}

impl Brainling {
    /// Creates a Brainling at (x, z) facing `heading`, holding nothing.
    #[must_use]
    pub fn new(x: f32, z: f32, heading: f32) -> Self {
        Self {
            x,
            z,
            heading,
            holding: None,
            last_action: Action::Wait,
        }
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

    /// Returns the point where a held ball is carried.
    #[must_use]
    pub fn hands(&self) -> (f32, f32) {
        self.ahead(HANDS_DISTANCE)
    }

    /// Returns the point `d` units in front of the Brainling.
    #[must_use]
    pub fn ahead(&self, d: f32) -> (f32, f32) {
        (
            self.x + d * libm::cosf(self.heading),
            self.z + d * libm::sinf(self.heading),
        )
    }
}

/// Executes one action for the Brainling in `world` and records it as `last_action`.
pub fn apply(world: &mut World, action: Action) -> Outcome {
    let mut outcome = Outcome::default();
    let b = &world.brainling;
    match action {
        Action::Forward | Action::TurnLeft | Action::TurnRight => {
            let (x, z, h) = next_pose(b.x, b.z, b.heading, action);
            if let Some((x, z)) = world.slide(b.x, b.z, x, z, Body::Brainling) {
                world.brainling.x = x;
                world.brainling.z = z;
                world.brainling.heading = h;
            }
        }
        Action::Grab => {
            if b.holding.is_none() {
                if let Some(id) = grab_target(world) {
                    world.brainling.holding = Some(id);
                    outcome.grabbed = true;
                }
            }
        }
        Action::Drop => {
            if let Some(id) = b.holding {
                let (x, z) = b.ahead(DROP_DISTANCE);
                if world.ball_spot_free(x, z, id) {
                    if let Some(ball) = world.objects.iter_mut().find(|o| o.id == id) {
                        ball.x = x;
                        ball.z = z;
                    }
                    world.brainling.holding = None;
                    outcome.dropped = true;
                }
            }
        }
        Action::Wait => {}
    }
    world.brainling.last_action = action;
    world.carry_held_ball();
    if home_catches(world) {
        outcome.dropped = true;
    } else if walk_over_pickup(world) {
        outcome.grabbed = true;
    }
    outcome
}

/// "Walking over a ball picks it up": when the empty-handed Brainling's body passes over a loose
/// ball (centre within [`GRAB_UNDER`]), it is picked up. Demos only ever grab a ball that is just
/// in front, so learned Brainlings circled over balls without grabbing. A ball resting on the
/// home pad is left alone so a delivered ball stays delivered.
pub fn walk_over_pickup(world: &mut World) -> bool {
    let b = &world.brainling;
    if b.holding.is_some() {
        return false;
    }
    let on_pad = |x: f32, z: f32| world.pad_at(x, z).is_some();
    let found = world.objects.iter().find(|o| {
        o.kind == crate::world::ObjectKind::Ball
            && libm::sqrtf((o.x - b.x) * (o.x - b.x) + (o.z - b.z) * (o.z - b.z)) <= GRAB_UNDER
            && !on_pad(o.x, o.z)
    });
    let Some(id) = found.map(|o| o.id) else {
        return false;
    };
    world.brainling.holding = Some(id);
    world.carry_held_ball();
    true
}

/// "Home catches the ball": when the Brainling carries a ball onto a drop point (its centre over
/// the pad), the ball is set down right there and counts as delivered. Learned policies rarely
/// chose Drop once on the pad (their demos only drop at the pad's edge), so they spun instead.
pub fn home_catches(world: &mut World) -> bool {
    let b = &world.brainling;
    let (Some(id), Some(_)) = (b.holding, world.pad_at(b.x, b.z)) else {
        return false;
    };
    let (x, z) = (b.x, b.z);
    if let Some(ball) = world.objects.iter_mut().find(|o| o.id == id) {
        ball.x = x;
        ball.z = z;
    }
    world.brainling.holding = None;
    true
}

/// Returns the closest loose ball within grab range and angle.
fn grab_target(world: &World) -> Option<u32> {
    let b = &world.brainling;
    world
        .objects
        .iter()
        .filter(|o| o.kind == crate::world::ObjectKind::Ball)
        .filter_map(|o| {
            let (dx, dz) = (o.x - b.x, o.z - b.z);
            let dist = libm::sqrtf(dx * dx + dz * dz);
            let off = wrap_angle(libm::atan2f(dz, dx) - b.heading).abs();
            (dist <= GRAB_UNDER || (dist <= GRAB_RANGE && off <= GRAB_ANGLE)).then_some((o.id, dist))
        })
        .min_by(|a, b| a.1.total_cmp(&b.1))
        .map(|(id, _)| id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::world::{EditOp, ObjectKind};

    #[test]
    fn action_indices_roundtrip() {
        for (i, a) in Action::ALL.iter().enumerate() {
            assert_eq!(usize::from(a.index()), i);
            assert_eq!(Action::from_index(a.index()), Some(*a));
        }
        assert_eq!(Action::from_index(6), None);
    }

    #[test]
    fn wrap_angle_ranges() {
        use std::f32::consts::PI;
        assert!((wrap_angle(3.0 * PI) - PI).abs() < 1e-5);
        assert!((wrap_angle(-1.5 * PI) - 0.5 * PI).abs() < 1e-5);
        assert!((wrap_angle(1.5 * PI) + 0.5 * PI).abs() < 1e-5);
        assert!((wrap_angle(0.25) - 0.25).abs() < 1e-7);
    }

    #[test]
    fn movement_and_collision() {
        let mut w = World::default();
        apply(&mut w, Action::Forward);
        assert!((w.brainling.x - 10.15).abs() < 1e-5);
        apply(&mut w, Action::TurnLeft);
        assert!((w.brainling.heading - TURN).abs() < 1e-6);
        apply(&mut w, Action::TurnRight);
        apply(&mut w, Action::TurnRight);
        assert!((w.brainling.heading + TURN).abs() < 1e-6);
        assert_eq!(w.brainling.last_action, Action::TurnRight);
        apply(&mut w, Action::Wait);
        assert_eq!(w.brainling.last_action, Action::Wait);
        // Blocked by a wall: move rejected.
        let mut w = World::default();
        w.brainling.x = 10.5;
        w.brainling.z = 10.5;
        w.edit(&EditOp::Place {
            kind: ObjectKind::Wall,
            x: 11,
            z: 10,
            colour: crate::world::Colour::Red,
            symbol: crate::world::Symbol::Star,
        })
        .unwrap();
        apply(&mut w, Action::Forward);
        assert!((w.brainling.x - 10.5).abs() < f32::EPSILON);
    }

    #[test]
    fn glancing_a_wall_slides_along_it() {
        // Wall cell (11, 10) spans x 11..12, z 10..11. Heading 30° toward it, mostly +x.
        let mut w = World::default();
        w.brainling.x = 10.55;
        w.brainling.z = 9.9;
        w.brainling.heading = 30f32.to_radians();
        w.edit(&EditOp::Place {
            kind: ObjectKind::Wall,
            x: 11,
            z: 10,
            colour: crate::world::Colour::Red,
            symbol: crate::world::Symbol::Star,
        })
        .unwrap();
        apply(&mut w, Action::Forward);
        // The x part would hit the wall: it slides along z instead of stopping dead.
        assert!((w.brainling.x - 10.55).abs() < 1e-6);
        assert!(w.brainling.z > 9.9);
        // Head-on, nothing is free: it stays put.
        let mut head_on = World::default();
        head_on.brainling.x = 10.55;
        head_on.brainling.z = 10.5;
        head_on
            .edit(&EditOp::Place {
                kind: ObjectKind::Wall,
                x: 11,
                z: 10,
                colour: crate::world::Colour::Red,
                symbol: crate::world::Symbol::Star,
            })
            .unwrap();
        apply(&mut head_on, Action::Forward);
        assert!((head_on.brainling.x - 10.55).abs() < 1e-6 && (head_on.brainling.z - 10.5).abs() < 1e-6);
        // Mostly-z movement tries the z axis first.
        let mut steep = World::default();
        steep.brainling.x = 10.5;
        steep.brainling.z = 9.55;
        steep.brainling.heading = 60f32.to_radians();
        steep
            .edit(&EditOp::Place {
                kind: ObjectKind::Wall,
                x: 10,
                z: 10,
                colour: crate::world::Colour::Red,
                symbol: crate::world::Symbol::Star,
            })
            .unwrap();
        apply(&mut steep, Action::Forward);
        assert!(steep.brainling.x > 10.5 && (steep.brainling.z - 9.55).abs() < 1e-6);
        // Pushed into a corner, both axes are blocked: it stays put.
        let mut corner = World::default();
        corner.brainling.x = 0.4;
        corner.brainling.z = 0.4;
        corner.brainling.heading = 225f32.to_radians();
        apply(&mut corner, Action::Forward);
        assert!((corner.brainling.x - 0.4).abs() < 1e-6 && (corner.brainling.z - 0.4).abs() < 1e-6);
    }

    #[test]
    fn home_catches_a_carried_ball() {
        let mut w = World::default();
        w.objects.push(crate::world::Object {
            id: 1,
            kind: ObjectKind::HomePad,
            x: 12.5,
            z: 10.5,
            ..Default::default()
        });
        w.objects.push(crate::world::Object {
            id: 2,
            kind: ObjectKind::Ball,
            x: 10.5,
            z: 10.0,
            ..Default::default()
        });
        w.next_id = 3;
        w.brainling.z = 10.5;
        w.brainling.holding = Some(2);
        // Off the pad nothing happens.
        assert!(!apply(&mut w, Action::Forward).dropped);
        assert_eq!(w.brainling.holding, Some(2));
        // Walk until the body is over the pad: the ball is set down there and delivered.
        let mut caught = false;
        for _ in 0..20 {
            if apply(&mut w, Action::Forward).dropped {
                caught = true;
                break;
            }
        }
        assert!(caught);
        assert!(w.brainling.holding.is_none());
        assert!(w.ball_on_home());
        assert!((w.objects[1].x - w.brainling.x).abs() < 1e-6);
        // Not holding, or no pad: nothing to catch.
        assert!(!home_catches(&mut w));
        let mut no_pad = World::default();
        no_pad.brainling.holding = Some(9);
        assert!(!home_catches(&mut no_pad));
        // A missing ball still releases the hands.
        let mut ghost = World::default();
        ghost.objects.push(crate::world::Object {
            id: 1,
            kind: ObjectKind::HomePad,
            x: 10.0,
            z: 10.0,
            ..Default::default()
        });
        ghost.next_id = 2;
        ghost.brainling.holding = Some(7);
        assert!(home_catches(&mut ghost));
    }

    #[test]
    fn any_drop_point_catches_and_keeps_its_ball() {
        let mut w = World::default(); // Brainling at (10, 10)
        for (id, x) in [(1, 3.5), (2, 10.0)] {
            w.objects.push(crate::world::Object {
                id,
                kind: ObjectKind::HomePad,
                x,
                z: 10.0,
                ..Default::default()
            });
        }
        w.objects.push(crate::world::Object {
            id: 3,
            kind: ObjectKind::Ball,
            x: 10.0,
            z: 10.0,
            ..Default::default()
        });
        w.next_id = 4;
        // A ball resting on the second pad is not picked up by walking over it.
        assert!(!walk_over_pickup(&mut w));
        w.brainling.holding = Some(3);
        assert!(home_catches(&mut w));
        assert!(w.ball_on_home());
    }

    #[test]
    fn walking_over_a_ball_picks_it_up_except_on_home() {
        let mut w = World::default(); // at (10, 10) facing +x
        w.objects.push(crate::world::Object {
            id: 1,
            kind: ObjectKind::Ball,
            x: 11.0,
            z: 10.0,
            ..Default::default()
        });
        w.next_id = 2;
        // Not under the body yet: nothing happens (Grab would still reach it).
        assert!(!apply(&mut w, Action::Wait).grabbed);
        let mut picked = false;
        for _ in 0..5 {
            picked |= apply(&mut w, Action::Forward).grabbed;
        }
        assert!(picked);
        assert_eq!(w.brainling.holding, Some(1));
        let (hx, hz) = w.brainling.hands();
        assert!((w.objects[0].x - hx).abs() < 1e-6 && (w.objects[0].z - hz).abs() < 1e-6);
        // Already holding: nothing more to pick up.
        assert!(!walk_over_pickup(&mut w));

        // A ball resting on the home pad stays there even under the Brainling.
        let mut home = World::default();
        home.objects.push(crate::world::Object {
            id: 1,
            kind: ObjectKind::HomePad,
            x: 10.5,
            z: 10.5,
            ..Default::default()
        });
        home.objects.push(crate::world::Object {
            id: 2,
            kind: ObjectKind::Ball,
            x: 10.2,
            z: 10.0,
            ..Default::default()
        });
        home.next_id = 3;
        assert!(!apply(&mut home, Action::Wait).grabbed);
        assert!(home.brainling.holding.is_none());
        // With no pad at all, the same ball is picked up.
        let mut no_pad = home.clone();
        no_pad.objects.remove(0);
        assert!(walk_over_pickup(&mut no_pad));
    }

    #[test]
    fn grab_and_drop() {
        let mut w = World::default();
        w.edit(&EditOp::Place {
            kind: ObjectKind::Ball,
            x: 10,
            z: 9,
            colour: crate::world::Colour::Red,
            symbol: crate::world::Symbol::Star,
        })
        .unwrap(); // (10.5, 9.5)
        w.brainling.x = 10.2;
        w.brainling.z = 10.0;
        // About 59° off heading and 0.58 away: too far to the side, not underneath.
        assert!(!apply(&mut w, Action::Grab).grabbed);
        w.brainling.x = 9.9;
        assert!(!apply(&mut w, Action::Drop).dropped, "nothing held");
        w.brainling.heading = libm::atan2f(-0.5, 0.6);
        let o = apply(&mut w, Action::Grab);
        assert!(o.grabbed);
        assert_eq!(w.brainling.holding, Some(1));
        let (hx, hz) = w.brainling.hands();
        assert!((w.objects[0].x - hx).abs() < 1e-6 && (w.objects[0].z - hz).abs() < 1e-6);
        assert!(!apply(&mut w, Action::Grab).grabbed, "already holding");
        let o = apply(&mut w, Action::Drop);
        assert!(o.dropped);
        assert!(w.brainling.holding.is_none());
        let (dx, dz) = w.brainling.ahead(DROP_DISTANCE);
        assert!((w.objects[0].x - dx).abs() < 1e-6 && (w.objects[0].z - dz).abs() < 1e-6);
    }

    #[test]
    fn far_ball_is_not_grabbed_and_blocked_drop_keeps_ball() {
        let mut w = World::default();
        w.objects.push(crate::world::Object {
            id: 1,
            kind: ObjectKind::Ball,
            x: 12.5,
            z: 10.0,
            ..Default::default()
        });
        w.objects.push(crate::world::Object {
            id: 2,
            kind: ObjectKind::Wall,
            x: 6.5,
            z: 5.5,
            ..Default::default()
        });
        w.next_id = 3;
        assert!(!apply(&mut w, Action::Grab).grabbed);
        // Holding the ball while facing a wall: drop is rejected.
        w.brainling.x = 5.2;
        w.brainling.z = 5.5;
        w.brainling.holding = Some(1);
        assert!(!apply(&mut w, Action::Drop).dropped);
        assert_eq!(w.brainling.holding, Some(1));
    }

    #[test]
    fn drop_with_missing_ball_still_releases() {
        let mut w = World::default();
        w.brainling.holding = Some(42);
        assert!(apply(&mut w, Action::Drop).dropped);
        assert!(w.brainling.holding.is_none());
    }

    #[test]
    fn grab_works_when_standing_on_the_ball() {
        let mut w = World::default();
        w.objects.push(crate::world::Object {
            id: 1,
            kind: ObjectKind::Ball,
            x: 9.8,
            z: 10.1,
            ..Default::default()
        });
        w.next_id = 2;
        // The ball is behind and slightly to the side, but under the body.
        assert!(apply(&mut w, Action::Grab).grabbed);
        assert_eq!(w.brainling.holding, Some(1));
    }

    #[test]
    fn grab_picks_closest() {
        let mut w = World::default();
        w.objects.push(crate::world::Object {
            id: 1,
            kind: ObjectKind::Ball,
            x: 10.7,
            z: 10.0,
            ..Default::default()
        });
        w.objects.push(crate::world::Object {
            id: 2,
            kind: ObjectKind::Ball,
            x: 10.5,
            z: 10.0,
            ..Default::default()
        });
        w.objects.push(crate::world::Object {
            id: 3,
            kind: ObjectKind::Wall,
            x: 10.5,
            z: 12.5,
            ..Default::default()
        });
        w.next_id = 4;
        apply(&mut w, Action::Grab);
        assert_eq!(w.brainling.holding, Some(2));
    }
}
