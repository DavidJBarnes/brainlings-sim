//! Ray-cast sensors that turn the world into the network's observation vector.
//!
//! The Brainling sees with rays. Each ray reports what it hit (one-hot class), how close it is,
//! and whether that object is *wanted*: what the current goal step needs (the ball to move, or
//! the pad to bring it to). That one bit is the goal sense: the same brain can serve any goal,
//! because it learns "go to what's wanted" rather than "go to the red ball". A nose points at
//! the nearest wanted thing, even out of sight.

use std::f32::consts::TAU;

use crate::brainling::NUM_ACTIONS;
use crate::goal::{wanted, Wanted};
use crate::world::{Body, HitClass, World};

/// Number of sensor rays.
pub const NUM_RAYS: usize = 32;
/// Maximum ray range in world units.
pub const RAY_RANGE: f32 = 10.0;
/// Number of hit classes (one-hot width per ray): none, wall, ball, home pad, spooky, avatar, door.
pub const NUM_CLASSES: usize = 7;
/// Features per ray: one-hot class, proximity, and the wanted bit.
pub const FEATURES_PER_RAY: usize = NUM_CLASSES + 2;
/// Body inputs after the rays: holding anything, holding something wanted.
pub const BODY_FEATURES: usize = 2;
/// Senses with a direction: the nose (nearest wanted thing).
pub const SENSES: usize = 1;
/// Features per sensed thing: sine and cosine of its bearing relative to the heading, and proximity.
pub const SENSE_FEATURES: usize = 3;
/// Distance at which sensed proximity reaches zero (the arena diagonal is about 28).
pub const SENSE_RANGE: f32 = 20.0;
/// Index of the first sense feature in the observation.
pub const SENSE_OFFSET: usize = NUM_RAYS * FEATURES_PER_RAY + BODY_FEATURES + NUM_ACTIONS;
/// Total observation size: 32 × 9 rays + 2 body + one-hot last action + 1 × 3 nose = 299.
pub const OBS_SIZE: usize = SENSE_OFFSET + SENSES * SENSE_FEATURES;

/// One ray's reading.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct RayHit {
    /// Hit class.
    pub class: HitClass,
    /// Distance to the hit (range when nothing is hit).
    pub distance: f32,
    /// The object hit is what the current goal step needs.
    pub wanted: bool,
}

/// Returns the absolute angle of ray `i` for a body facing `heading`.
#[must_use]
#[allow(clippy::cast_precision_loss)] // i < 32.
pub fn ray_angle(heading: f32, i: usize) -> f32 {
    heading + TAU * i as f32 / NUM_RAYS as f32
}

/// Casts all 32 rays from the Brainling, marking hits on wanted objects.
#[must_use]
pub fn cast_rays(world: &World, want: &Wanted) -> [RayHit; NUM_RAYS] {
    let b = &world.brainling;
    std::array::from_fn(|i| {
        let (class, distance, id) = world.cast_object(b.x, b.z, ray_angle(b.heading, i), RAY_RANGE, Body::Brainling);
        RayHit {
            class,
            distance,
            wanted: id.is_some_and(|id| want.contains(id)),
        }
    })
}

/// Where the nose points: the nearest wanted thing (by straight-line distance, through walls).
#[must_use]
pub fn nose_target(world: &World, want: &Wanted) -> Option<(f32, f32)> {
    let b = &world.brainling;
    world
        .objects
        .iter()
        .filter(|o| want.contains(o.id))
        .map(|o| (o.x, o.z))
        .min_by(|p, q| {
            let d = |(x, z): &(f32, f32)| (x - b.x) * (x - b.x) + (z - b.z) * (z - b.z);
            d(p).total_cmp(&d(q))
        })
}

/// Builds the observation for the Brainling.
#[must_use]
pub fn observe(world: &World) -> ([f32; OBS_SIZE], [RayHit; NUM_RAYS]) {
    let want = wanted(world);
    let hits = cast_rays(world, &want);
    let mut obs = [0.0_f32; OBS_SIZE];
    for (i, hit) in hits.iter().enumerate() {
        let base = i * FEATURES_PER_RAY;
        obs[base + hit.class as usize] = 1.0;
        if hit.class != HitClass::None {
            obs[base + NUM_CLASSES] = 1.0 - hit.distance / RAY_RANGE;
        }
        if hit.wanted {
            obs[base + NUM_CLASSES + 1] = 1.0;
        }
    }
    let tail = NUM_RAYS * FEATURES_PER_RAY;
    obs[tail] = if world.brainling.holding.is_some() { 1.0 } else { 0.0 };
    obs[tail + 1] = if want.holding { 1.0 } else { 0.0 };
    obs[tail + BODY_FEATURES + world.brainling.last_action as usize] = 1.0;
    if let Some((x, z)) = nose_target(world, &want) {
        let b = &world.brainling;
        let (dx, dz) = (x - b.x, z - b.z);
        let bearing = libm::atan2f(dz, dx) - b.heading;
        obs[SENSE_OFFSET] = libm::sinf(bearing);
        obs[SENSE_OFFSET + 1] = libm::cosf(bearing);
        obs[SENSE_OFFSET + 2] = (1.0 - libm::sqrtf(dx * dx + dz * dz) / SENSE_RANGE).max(0.0);
    }
    (obs, hits)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::brainling::Action;
    use crate::goal::{Condition, Effect, Goal, Rule};
    use crate::world::{Colour, EditOp, Object, ObjectKind, Symbol};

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
    fn observation_layout() {
        assert_eq!(OBS_SIZE, 299);
        let mut w = World::default();
        w.edit(&EditOp::Place {
            kind: ObjectKind::Ball,
            x: 12,
            z: 9,
            colour: Colour::Red,
            symbol: Symbol::Star,
        })
        .unwrap();
        w.brainling.z = 9.5;
        w.brainling.last_action = Action::TurnLeft;
        let tail = NUM_RAYS * FEATURES_PER_RAY;
        let (obs, hits) = observe(&w);
        // Ray 0 sees the ball ahead (edge at 2.2); with the default goal (red on star) it's wanted.
        assert_eq!(hits[0].class, HitClass::Ball);
        assert!(hits[0].wanted);
        assert!((obs[2] - 1.0).abs() < f32::EPSILON);
        assert!((obs[NUM_CLASSES] - (1.0 - 2.2 / 10.0)).abs() < 1e-5);
        assert!((obs[NUM_CLASSES + 1] - 1.0).abs() < f32::EPSILON);
        assert!(obs[tail].abs() < f32::EPSILON, "not holding");
        assert!(obs[tail + 1].abs() < f32::EPSILON, "not holding anything wanted");
        assert!(
            (obs[tail + BODY_FEATURES + 1] - 1.0).abs() < f32::EPSILON,
            "last action"
        );
        // Some rays reach nothing within range.
        let none = hits.iter().position(|h| h.class == HitClass::None).unwrap();
        assert!((obs[none * FEATURES_PER_RAY] - 1.0).abs() < f32::EPSILON);
        assert!(obs[none * FEATURES_PER_RAY + NUM_CLASSES].abs() < f32::EPSILON);
        assert!(!hits[none].wanted);
        // Every ray has exactly one class bit.
        for r in 0..NUM_RAYS {
            let s: f32 = obs[r * FEATURES_PER_RAY..r * FEATURES_PER_RAY + NUM_CLASSES]
                .iter()
                .sum();
            assert!((s - 1.0).abs() < f32::EPSILON);
        }
        // Holding the wanted ball: both body bits; the held ball is not seen.
        w.brainling.holding = Some(1);
        let (obs, hits) = observe(&w);
        assert!((obs[tail] - 1.0).abs() < f32::EPSILON);
        assert!((obs[tail + 1] - 1.0).abs() < f32::EPSILON);
        assert_ne!(hits[0].class, HitClass::Ball, "held ball is excluded");
        // A blue ball isn't wanted by the default goal.
        w.objects[0].colour = Colour::Blue;
        w.brainling.holding = None;
        let (obs, hits) = observe(&w);
        assert!(!hits[0].wanted);
        assert!(obs[NUM_CLASSES + 1].abs() < f32::EPSILON);
        w.brainling.holding = Some(1);
        assert!(observe(&w).0[tail + 1].abs() < f32::EPSILON, "holding, but not wanted");
    }

    #[test]
    fn rays_see_closed_doors() {
        let mut w = World::default();
        let door = put(&mut w, ObjectKind::Door, 12.5, 10.5, Colour::Red, Symbol::Star);
        w.brainling.z = 10.5;
        assert_eq!(observe(&w).1[0].class, HitClass::Door);
        w.open_door(door);
        assert_ne!(observe(&w).1[0].class, HitClass::Door);
    }

    #[test]
    fn the_nose_points_at_the_nearest_wanted_thing() {
        let mut w = World::default(); // Brainling at (10, 10) facing +x
        let nose = |w: &World| {
            let (o, _) = observe(w);
            (o[SENSE_OFFSET], o[SENSE_OFFSET + 1], o[SENSE_OFFSET + 2])
        };
        assert_eq!(nose(&w), (0.0, 0.0, 0.0), "nothing wanted");
        let red = put(&mut w, ObjectKind::Ball, 14.0, 10.0, Colour::Red, Symbol::Star);
        put(&mut w, ObjectKind::Ball, 10.0, 12.0, Colour::Blue, Symbol::Star); // nearer, unwanted
        put(&mut w, ObjectKind::HomePad, 10.0, 15.0, Colour::Red, Symbol::Star);
        let (s, c, p) = nose(&w); // the red ball straight ahead, 4 away
        assert!(s.abs() < 1e-6 && (c - 1.0).abs() < 1e-6 && (p - 0.8).abs() < 1e-6);
        assert_eq!(nose_target(&w, &wanted(&w)), Some((14.0, 10.0)));
        w.brainling.holding = Some(red); // carrying it: the nose points home (+z, 5 away)
        let (s, c, p) = nose(&w);
        assert!((s - 1.0).abs() < 1e-6 && c.abs() < 1e-6 && (p - 0.75).abs() < 1e-6);
        w.brainling.x = 1.0; // far away: proximity bottoms out at zero
        w.brainling.z = 1.0;
        w.objects[2].x = 19.0;
        w.objects[2].z = 19.0;
        assert!(nose(&w).2.abs() < 1e-6);
    }

    #[test]
    fn the_nose_picks_the_nearer_of_two_wanted_balls() {
        let mut w = World::default(); // Brainling at (10, 10)
        put(&mut w, ObjectKind::Ball, 17.0, 10.0, Colour::Red, Symbol::Star);
        put(&mut w, ObjectKind::Ball, 12.0, 10.0, Colour::Red, Symbol::Star);
        put(&mut w, ObjectKind::Ball, 3.0, 10.0, Colour::Red, Symbol::Star);
        assert_eq!(nose_target(&w, &wanted(&w)), Some((12.0, 10.0)));
    }

    #[test]
    fn wanted_follows_the_current_goal_step() {
        let mut w = World::default();
        let red = put(&mut w, ObjectKind::Ball, 5.5, 5.5, Colour::Red, Symbol::Star);
        let blue = put(&mut w, ObjectKind::Ball, 15.5, 5.5, Colour::Blue, Symbol::Star);
        let star = put(&mut w, ObjectKind::HomePad, 3.5, 15.5, Colour::Red, Symbol::Star);
        let moon = put(&mut w, ObjectKind::HomePad, 15.5, 15.5, Colour::Red, Symbol::Moon);
        let on = |colour, symbol| Condition::BallOnPad { colour, symbol };
        w.goal = Some(Goal {
            rules: vec![Rule {
                when: vec![on(Colour::Red, Symbol::Star)],
                then: Effect::Complete,
            }],
        });
        assert_eq!(wanted(&w).balls, vec![red]);
        // A red ball resting on the wrong (moon) pad is still wanted.
        w.objects[0].x = 15.5;
        w.objects[0].z = 15.5;
        assert_eq!(wanted(&w).balls, vec![red]);
        w.objects[0].x = 5.5;
        w.objects[0].z = 5.5;
        // Two conditions: both balls are wanted; a ball already on its pad isn't.
        w.goal = Some(Goal {
            rules: vec![Rule {
                when: vec![on(Colour::Red, Symbol::Star), on(Colour::Blue, Symbol::Moon)],
                then: Effect::Complete,
            }],
        });
        assert_eq!(wanted(&w).balls, vec![red, blue]);
        w.objects[1].x = 15.5;
        w.objects[1].z = 15.5;
        assert_eq!(wanted(&w).balls, vec![red]);
        // Carrying the red ball: the star pad is wanted, not the moon.
        w.brainling.holding = Some(red);
        let want = wanted(&w);
        assert!(want.holding && want.pads == vec![star] && !want.contains(moon));
        // Done: nothing is wanted.
        w.brainling.holding = None;
        w.objects[0].x = 3.5;
        w.objects[0].z = 15.5;
        crate::goal::advance(&mut w);
        assert_eq!(wanted(&w), Wanted::default());
    }

    #[test]
    fn ray_angles_cover_circle() {
        assert!(ray_angle(0.0, 0).abs() < f32::EPSILON);
        assert!((ray_angle(1.0, 8) - (1.0 + TAU / 4.0)).abs() < 1e-6);
    }
}
