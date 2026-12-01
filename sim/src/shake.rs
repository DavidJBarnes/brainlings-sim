//! Course shake-up: every training attempt starts from a slightly different copy of the kid's
//! course, so the Brainling learns a family of courses instead of one exact layout.
//!
//! The whole layout may be mirrored or rotated by quarter turns around the arena centre, then
//! loose objects and the start are jittered. Goals name colours and symbols, never positions, so
//! they mean the same after a shake-up. A shake-up that leaves the course invalid or unsolvable is
//! retried with less shaking.

use crate::course::solvable;
use crate::rng::Pcg32;
use crate::world::{World, ARENA_SIZE};

/// How much a course is shaken up before each attempt.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Shake {
    /// The course exactly as built.
    None,
    /// Loose objects and the start move a little.
    Jitter,
    /// Jitter, and the whole layout may be mirrored or rotated.
    #[default]
    Full,
}

impl Shake {
    /// Parses a level from its number (0 none, 1 jitter, 2 full); anything else is full.
    #[must_use]
    pub fn from_level(level: u8) -> Self {
        match level {
            0 => Shake::None,
            1 => Shake::Jitter,
            _ => Shake::Full,
        }
    }
}

/// A rigid change of the whole layout.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Transform {
    /// Unchanged.
    Identity,
    /// Flip left-right (x).
    MirrorX,
    /// Flip front-back (z).
    MirrorZ,
    /// A quarter turn.
    Rotate90,
    /// A half turn.
    Rotate180,
    /// Three quarter turns.
    Rotate270,
}

/// Every transform, identity first.
pub const TRANSFORMS: [Transform; 6] = [
    Transform::Identity,
    Transform::MirrorX,
    Transform::MirrorZ,
    Transform::Rotate90,
    Transform::Rotate180,
    Transform::Rotate270,
];

impl Transform {
    /// Where a point goes.
    #[must_use]
    pub fn point(self, x: f32, z: f32) -> (f32, f32) {
        let s = ARENA_SIZE;
        match self {
            Transform::Identity => (x, z),
            Transform::MirrorX => (s - x, z),
            Transform::MirrorZ => (x, s - z),
            Transform::Rotate90 => (s - z, x),
            Transform::Rotate180 => (s - x, s - z),
            Transform::Rotate270 => (z, s - x),
        }
    }

    /// Where a heading goes (radians; heading 0 faces +x, +π/2 faces +z).
    #[must_use]
    pub fn heading(self, h: f32) -> f32 {
        use std::f32::consts::{FRAC_PI_2, PI};
        match self {
            Transform::Identity => h,
            Transform::MirrorX => PI - h,
            Transform::MirrorZ => -h,
            Transform::Rotate90 => h + FRAC_PI_2,
            Transform::Rotate180 => h + PI,
            Transform::Rotate270 => h - FRAC_PI_2,
        }
    }

    /// The whole world, transformed (objects, Brainling, avatar; the goal is unchanged).
    #[must_use]
    pub fn apply(self, world: &World) -> World {
        let mut w = world.clone();
        for o in &mut w.objects {
            (o.x, o.z) = self.point(o.x, o.z);
        }
        (w.brainling.x, w.brainling.z) = self.point(w.brainling.x, w.brainling.z);
        w.brainling.heading = crate::brainling::wrap_angle(self.heading(w.brainling.heading));
        (w.avatar.x, w.avatar.z) = self.point(w.avatar.x, w.avatar.z);
        w.avatar.heading = crate::brainling::wrap_angle(self.heading(w.avatar.heading));
        w
    }
}

/// Tries before falling back to less shaking.
pub const SHAKE_ATTEMPTS: u32 = 8;

/// A shaken-up copy of `course` for one training attempt. Falls back to jitter only, then to the
/// course unchanged, when shaking keeps producing an invalid or unsolvable course.
#[must_use]
pub fn shake_up(course: &World, shake: Shake, rng: &mut Pcg32) -> World {
    let ok = |w: &World| w.validate().is_ok() && solvable(w);
    if shake == Shake::Full {
        for _ in 0..SHAKE_ATTEMPTS {
            let t = TRANSFORMS[rng.below(6) as usize];
            let mut w = t.apply(course);
            w.shuffle(rng);
            if ok(&w) {
                return w;
            }
        }
    }
    if shake != Shake::None {
        for _ in 0..SHAKE_ATTEMPTS {
            let mut w = course.clone();
            w.shuffle(rng);
            if ok(&w) {
                return w;
            }
        }
    }
    course.clone()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::course::{generate, generate_varied};
    use crate::goal::{advance, Condition};
    use crate::world::ObjectKind;

    /// Puts each goal ball onto a pad with its symbol (as a perfect player would).
    fn solve(w: &mut World) {
        let goal = w.goal_or_default();
        for &Condition::BallOnPad { colour, symbol } in &goal.rules[0].when {
            let pad = w
                .objects
                .iter()
                .find(|p| p.kind == ObjectKind::HomePad && p.symbol == symbol)
                .map(|p| (p.x, p.z))
                .unwrap();
            let ball = w
                .objects
                .iter_mut()
                .find(|b| b.kind == ObjectKind::Ball && b.colour == colour)
                .unwrap();
            (ball.x, ball.z) = pad;
        }
    }

    #[test]
    fn transforms_keep_courses_valid_and_goals_meaningful() {
        for seed in 0..60 {
            let course = generate_varied(seed);
            for t in TRANSFORMS {
                let mut w = t.apply(&course);
                w.validate().unwrap();
                assert!(solvable(&w), "seed {seed} {t:?}");
                assert_eq!(w.goal, course.goal);
                solve(&mut w);
                advance(&mut w);
                assert!(w.complete(), "seed {seed} {t:?}");
            }
        }
    }

    #[test]
    fn transforms_undo_and_compose() {
        let w = generate(5);
        let close = |a: &World, b: &World| {
            a.objects
                .iter()
                .zip(&b.objects)
                .all(|(p, q)| (p.x - q.x).abs() < 1e-4 && (p.z - q.z).abs() < 1e-4)
                && (a.brainling.x - b.brainling.x).abs() < 1e-4
                && (crate::brainling::wrap_angle(a.brainling.heading - b.brainling.heading)).abs() < 1e-4
        };
        for t in [Transform::MirrorX, Transform::MirrorZ, Transform::Rotate180] {
            assert!(close(&t.apply(&t.apply(&w)), &w), "{t:?} twice");
        }
        assert!(close(&Transform::Rotate270.apply(&Transform::Rotate90.apply(&w)), &w));
        assert!(close(
            &Transform::Rotate90.apply(&Transform::Rotate90.apply(&w)),
            &Transform::Rotate180.apply(&w)
        ));
        assert!(close(&Transform::Identity.apply(&w), &w));
        // A heading follows its layout: facing +x, then a quarter turn, faces +z.
        let (x, z) = Transform::Rotate90.point(11.0, 10.0);
        assert!((x - 10.0).abs() < 1e-6 && (z - 11.0).abs() < 1e-6);
        assert!((Transform::Rotate90.heading(0.0) - std::f32::consts::FRAC_PI_2).abs() < 1e-6);
        // Mirroring left-right turns a +x heading into -x, and +z stays +z.
        assert!((Transform::MirrorX.heading(0.0) - std::f32::consts::PI).abs() < 1e-6);
        assert!((Transform::MirrorX.heading(std::f32::consts::FRAC_PI_2) - std::f32::consts::FRAC_PI_2).abs() < 1e-6);
    }

    #[test]
    fn shake_ups_are_valid_solvable_and_varied() {
        let course = generate_varied(11);
        let mut rng = Pcg32::new(3);
        let mut moved = 0;
        for _ in 0..100 {
            let w = shake_up(&course, Shake::Full, &mut rng);
            w.validate().unwrap();
            assert!(solvable(&w));
            moved += usize::from(
                (w.objects[0].x - course.objects[0].x).abs() > 1e-4
                    || (w.objects[0].z - course.objects[0].z).abs() > 1e-4,
            );
        }
        assert!(moved > 50, "walls move with mirroring and rotation: {moved}");
        // Jitter never moves walls; none changes nothing.
        let w = shake_up(&course, Shake::Jitter, &mut rng);
        assert!(course
            .objects
            .iter()
            .zip(&w.objects)
            .filter(|(o, _)| o.kind == ObjectKind::Wall)
            .all(|(o, p)| (o.x - p.x).abs() < 1e-6 && (o.z - p.z).abs() < 1e-6));
        assert_eq!(shake_up(&course, Shake::None, &mut rng), course);
        // Deterministic for a given RNG.
        assert_eq!(
            shake_up(&course, Shake::Full, &mut Pcg32::new(9)),
            shake_up(&course, Shake::Full, &mut Pcg32::new(9))
        );
    }

    #[test]
    fn an_unsolvable_course_comes_back_unchanged() {
        let mut course = generate_varied(12);
        course.objects.retain(|o| o.kind != ObjectKind::HomePad);
        assert_eq!(shake_up(&course, Shake::Full, &mut Pcg32::new(1)), course);
    }

    #[test]
    fn levels_parse() {
        assert_eq!(Shake::from_level(0), Shake::None);
        assert_eq!(Shake::from_level(1), Shake::Jitter);
        assert_eq!(Shake::from_level(2), Shake::Full);
        assert_eq!(Shake::from_level(9), Shake::Full);
        assert_eq!(Shake::default(), Shake::Full);
    }
}
