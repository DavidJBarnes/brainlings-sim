//! Course goals: an ordered list of rules, "when ⟨conditions⟩, then ⟨effect⟩".
//!
//! A goal describes an end state of the world, never a path. Conditions name objects by their
//! properties ("a red ball on the star pad"), never by position, so a goal means the same thing
//! on any layout. Rules fire once each, strictly in order: in an escape room the inner room's
//! rule opens the door before the outer room's rule can complete the course.

use serde::{Deserialize, Serialize};

use crate::world::{Colour, ObjectKind, Symbol, World};

/// Most rules a goal may have.
pub const MAX_RULES: usize = 8;
/// Most conditions one rule may require at once (one per ball).
pub const MAX_CONDITIONS: usize = 3;

/// Something that is true or false of the world.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Condition {
    /// A loose ball of `colour` rests on a drop point with `symbol`.
    BallOnPad {
        /// The ball's colour.
        colour: Colour,
        /// The drop point's symbol.
        symbol: Symbol,
    },
}

impl Condition {
    /// True when the condition holds in `world`.
    #[must_use]
    pub fn holds(&self, world: &World) -> bool {
        match *self {
            Condition::BallOnPad { colour, symbol } => world.objects.iter().any(|o| {
                o.kind == ObjectKind::Ball
                    && o.colour == colour
                    && Some(o.id) != world.brainling.holding
                    && world.pad_at(o.x, o.z).is_some_and(|p| p.symbol == symbol)
            }),
        }
    }
}

/// What happens when a rule fires.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Effect {
    /// Opens the door with this object id.
    OpenDoor {
        /// The door's object id.
        door: u32,
    },
    /// The course is complete.
    Complete,
}

/// When every condition holds, the effect happens.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Rule {
    /// Conditions that must all hold at once.
    pub when: Vec<Condition>,
    /// What happens then.
    pub then: Effect,
}

/// A course's goal: rules that fire in order; the last one completes the course.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Goal {
    /// The rules, in the order they must happen.
    pub rules: Vec<Rule>,
}

impl Goal {
    /// The default goal, today's fetch: a red ball on the star pad completes the course.
    #[must_use]
    pub fn fetch() -> Self {
        Self {
            rules: vec![Rule {
                when: vec![Condition::BallOnPad {
                    colour: Colour::Red,
                    symbol: Symbol::Star,
                }],
                then: Effect::Complete,
            }],
        }
    }

    /// Checks the goal against the world it belongs to.
    ///
    /// # Errors
    /// Returns a message when the goal is empty, too big, does not end by completing the course,
    /// completes it early, or opens something that is not a door in `world`.
    pub fn validate(&self, world: &World) -> Result<(), String> {
        if self.rules.is_empty() || self.rules.len() > MAX_RULES {
            return Err(format!("a goal needs 1 to {MAX_RULES} rules"));
        }
        let last = self.rules.len() - 1;
        for (i, rule) in self.rules.iter().enumerate() {
            if rule.when.is_empty() || rule.when.len() > MAX_CONDITIONS {
                return Err(format!("rule {} needs 1 to {MAX_CONDITIONS} conditions", i + 1));
            }
            match rule.then {
                Effect::Complete if i != last => return Err("only the last rule may complete the course".into()),
                Effect::OpenDoor { .. } if i == last => return Err("the last rule must complete the course".into()),
                Effect::OpenDoor { door } => {
                    if !world.objects.iter().any(|o| o.id == door && o.kind == ObjectKind::Door) {
                        return Err(format!("rule {} opens object {door}, which is not a door", i + 1));
                    }
                }
                Effect::Complete => {}
            }
        }
        Ok(())
    }

    /// True when any rule opens door `id`.
    #[must_use]
    pub fn opens(&self, id: u32) -> bool {
        self.rules.iter().any(|r| r.then == Effect::OpenDoor { door: id })
    }
}

/// True when the course's goal wants a ball of `colour` on a pad with `symbol` (in any of its
/// rules). Without a goal set (the default, or while a goal is being demonstrated) every pad
/// welcomes every ball, as on the original one-pad fetch courses.
#[must_use]
pub fn welcome(world: &World, colour: crate::world::Colour, symbol: crate::world::Symbol) -> bool {
    world.goal.as_ref().is_none_or(|g| {
        g.rules
            .iter()
            .flat_map(|r| &r.when)
            .any(|&Condition::BallOnPad { colour: c, symbol: s }| c == colour && s == symbol)
    })
}

/// True when a loose ball rests on a pad where the goal wants it: such a ball stays put.
#[must_use]
pub fn placed(world: &World, ball: &crate::world::Object) -> bool {
    Some(ball.id) != world.brainling.holding
        && world
            .pad_at(ball.x, ball.z)
            .is_some_and(|p| welcome(world, ball.colour, p.symbol))
}

/// What the current goal step needs right now.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Wanted {
    /// Loose balls the step still needs moved (by colour, not already where they belong).
    pub balls: Vec<u32>,
    /// While carrying a wanted ball: the pads it belongs on.
    pub pads: Vec<u32>,
    /// The Brainling is carrying a ball the step needs.
    pub holding: bool,
}

impl Wanted {
    /// True when the object with `id` is wanted.
    #[must_use]
    pub fn contains(&self, id: u32) -> bool {
        self.balls.contains(&id) || self.pads.contains(&id)
    }
}

/// What the current goal step needs: the balls of the colours its unmet conditions name, and,
/// while carrying one of those, the pads with the matching symbols. Nothing once the goal is done.
#[must_use]
pub fn wanted(world: &World) -> Wanted {
    let goal = world.goal_or_default();
    let Some(rule) = goal.rules.get(world.progress) else {
        return Wanted::default();
    };
    let unmet: Vec<(crate::world::Colour, crate::world::Symbol)> = rule
        .when
        .iter()
        .filter(|c| !c.holds(world))
        .map(|&Condition::BallOnPad { colour, symbol }| (colour, symbol))
        .collect();
    let held = world
        .brainling
        .holding
        .and_then(|id| world.objects.iter().find(|o| o.id == id));
    let holding = held.is_some_and(|b| unmet.iter().any(|&(c, _)| c == b.colour));
    let balls = world
        .objects
        .iter()
        .filter(|o| o.kind == ObjectKind::Ball && Some(o.id) != world.brainling.holding)
        .filter(|o| {
            unmet
                .iter()
                .any(|&(c, s)| c == o.colour && !world.pad_at(o.x, o.z).is_some_and(|p| p.symbol == s))
        })
        .map(|o| o.id)
        .collect();
    let pads = match held {
        Some(b) if holding => world
            .objects
            .iter()
            .filter(|p| p.kind == ObjectKind::HomePad && unmet.iter().any(|&(c, s)| c == b.colour && s == p.symbol))
            .map(|p| p.id)
            .collect(),
        _ => Vec::new(),
    };
    Wanted { balls, pads, holding }
}

/// Fires every rule that is next in line and whose conditions hold, applying its effect.
/// Returns the indices of the rules fired, in order.
pub fn advance(world: &mut World) -> Vec<usize> {
    let goal = world.goal_or_default();
    let mut fired = Vec::new();
    while let Some(rule) = goal.rules.get(world.progress) {
        if !rule.when.iter().all(|c| c.holds(world)) {
            break;
        }
        if let Effect::OpenDoor { door } = rule.then {
            world.open_door(door);
        }
        fired.push(world.progress);
        world.progress += 1;
    }
    fired
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::world::{EditOp, Object};

    fn place(w: &mut World, kind: ObjectKind, x: i32, z: i32, colour: Colour, symbol: Symbol) -> u32 {
        w.edit(&EditOp::Place {
            kind,
            x,
            z,
            colour,
            symbol,
        })
        .unwrap();
        w.next_id - 1
    }

    fn move_to(w: &mut World, id: u32, x: f32, z: f32) {
        let o = w.objects.iter_mut().find(|o| o.id == id).unwrap();
        o.x = x;
        o.z = z;
    }

    #[test]
    fn fetch_is_the_default_goal() {
        let mut w = World::default();
        let pad = place(&mut w, ObjectKind::HomePad, 3, 3, Colour::Red, Symbol::Star);
        let ball = place(&mut w, ObjectKind::Ball, 15, 15, Colour::Red, Symbol::Star);
        assert_eq!(w.goal_or_default(), Goal::fetch());
        assert_eq!(advance(&mut w), Vec::<usize>::new());
        assert!(!w.complete());
        // A held ball over the pad doesn't count.
        move_to(&mut w, ball, 3.5, 3.5);
        w.brainling.holding = Some(ball);
        assert_eq!(advance(&mut w), Vec::<usize>::new());
        w.brainling.holding = None;
        assert_eq!(advance(&mut w), vec![0]);
        assert!(w.complete());
        assert_eq!(advance(&mut w), Vec::<usize>::new(), "each rule fires once");
        // A blue ball or a moon pad is not fetch.
        w.reset_goal();
        w.objects.iter_mut().find(|o| o.id == pad).unwrap().symbol = Symbol::Moon;
        assert_eq!(advance(&mut w), Vec::<usize>::new());
    }

    #[test]
    fn two_balls_two_pads_need_both_at_once() {
        let mut w = World::default();
        place(&mut w, ObjectKind::HomePad, 3, 3, Colour::Red, Symbol::Star);
        place(&mut w, ObjectKind::HomePad, 16, 3, Colour::Red, Symbol::Moon);
        let red = place(&mut w, ObjectKind::Ball, 5, 15, Colour::Red, Symbol::Star);
        let blue = place(&mut w, ObjectKind::Ball, 15, 15, Colour::Blue, Symbol::Star);
        w.goal = Some(Goal {
            rules: vec![Rule {
                when: vec![
                    Condition::BallOnPad {
                        colour: Colour::Red,
                        symbol: Symbol::Star,
                    },
                    Condition::BallOnPad {
                        colour: Colour::Blue,
                        symbol: Symbol::Moon,
                    },
                ],
                then: Effect::Complete,
            }],
        });
        w.validate().unwrap();
        // Swapped balls don't count.
        move_to(&mut w, red, 16.5, 3.5);
        move_to(&mut w, blue, 3.5, 3.5);
        assert_eq!(advance(&mut w), Vec::<usize>::new());
        move_to(&mut w, red, 3.5, 3.5);
        assert_eq!(advance(&mut w), Vec::<usize>::new(), "only one of two");
        move_to(&mut w, blue, 16.5, 3.5);
        assert_eq!(advance(&mut w), vec![0]);
        assert!(w.complete());
    }

    #[test]
    fn escape_room_rules_fire_in_order_and_open_the_door() {
        let mut w = World::default();
        place(&mut w, ObjectKind::HomePad, 3, 3, Colour::Red, Symbol::Star);
        place(&mut w, ObjectKind::HomePad, 16, 16, Colour::Red, Symbol::Moon);
        let door = place(&mut w, ObjectKind::Door, 8, 3, Colour::Red, Symbol::Star);
        let red = place(&mut w, ObjectKind::Ball, 5, 5, Colour::Red, Symbol::Star);
        let blue = place(&mut w, ObjectKind::Ball, 14, 14, Colour::Blue, Symbol::Star);
        let room = |colour, symbol, then| Rule {
            when: vec![Condition::BallOnPad { colour, symbol }],
            then,
        };
        w.goal = Some(Goal {
            rules: vec![
                room(Colour::Red, Symbol::Star, Effect::OpenDoor { door }),
                room(Colour::Blue, Symbol::Moon, Effect::Complete),
            ],
        });
        w.validate().unwrap();
        // The outer room first does nothing: rules happen in order.
        move_to(&mut w, blue, 16.5, 16.5);
        assert_eq!(advance(&mut w), Vec::<usize>::new());
        assert_eq!(w.progress, 0);
        // Solving the inner room opens the door, and the already-solved outer room then completes.
        move_to(&mut w, red, 3.5, 3.5);
        assert_eq!(advance(&mut w), vec![0, 1]);
        assert!(w.objects.iter().any(|o| o.id == door && o.open));
        assert!(w.complete());
        // Resetting closes the doors and starts over.
        w.reset_goal();
        assert_eq!(w.progress, 0);
        assert!(w.objects.iter().all(|o| !o.open));
        // Removing the door a rule opens clears the goal; removing another object doesn't.
        let mut v = w.clone();
        v.edit(&EditOp::Remove { x: 16, z: 16 }).unwrap();
        assert!(v.goal.is_some());
        v.edit(&EditOp::Remove { x: 8, z: 3 }).unwrap();
        assert!(v.goal.is_none());
        assert!(w.goal.as_ref().unwrap().opens(door) && !w.goal.as_ref().unwrap().opens(red));
    }

    #[test]
    fn invalid_goals_are_rejected() {
        let mut w = World::default();
        let wall = place(&mut w, ObjectKind::Wall, 2, 2, Colour::Red, Symbol::Star);
        let red_star = Condition::BallOnPad {
            colour: Colour::Red,
            symbol: Symbol::Star,
        };
        let rule = |n: usize, then| Rule {
            when: vec![red_star; n],
            then,
        };
        let check = |rules: Vec<Rule>| Goal { rules }.validate(&w).unwrap_err();
        assert!(check(vec![]).contains("1 to 8 rules"));
        assert!(check(vec![rule(1, Effect::Complete); 9]).contains("1 to 8 rules"));
        assert!(check(vec![rule(0, Effect::Complete)]).contains("conditions"));
        assert!(check(vec![rule(4, Effect::Complete)]).contains("conditions"));
        assert!(check(vec![rule(1, Effect::Complete), rule(1, Effect::Complete)]).contains("only the last"));
        assert!(check(vec![rule(1, Effect::OpenDoor { door: wall })]).contains("last rule must"));
        assert!(check(vec![
            rule(1, Effect::OpenDoor { door: wall }),
            rule(1, Effect::Complete)
        ])
        .contains("not a door"));
        // A goal is validated as part of the world, and progress can't run past it.
        let mut bad = w.clone();
        bad.goal = Some(Goal { rules: vec![] });
        assert!(bad.validate().is_err());
        let mut bad = w.clone();
        bad.progress = 2;
        assert!(bad.validate().unwrap_err().contains("progress"));
    }

    #[test]
    fn goal_and_progress_round_trip_and_stay_out_of_default_json() {
        let mut w = World::default();
        assert!(!w.to_json().contains("goal") && !w.to_json().contains("progress"));
        w.objects.push(Object {
            id: 1,
            kind: ObjectKind::Door,
            x: 4.5,
            z: 4.5,
            ..Default::default()
        });
        w.next_id = 2;
        w.goal = Some(Goal {
            rules: vec![
                Rule {
                    when: vec![Condition::BallOnPad {
                        colour: Colour::Green,
                        symbol: Symbol::Heart,
                    }],
                    then: Effect::OpenDoor { door: 1 },
                },
                Rule {
                    when: vec![Condition::BallOnPad {
                        colour: Colour::Yellow,
                        symbol: Symbol::Sun,
                    }],
                    then: Effect::Complete,
                },
            ],
        });
        w.progress = 1;
        let json = w.to_json();
        assert!(json.contains(r#""then":{"type":"open_door","door":1}"#), "{json}");
        assert!(
            json.contains(r#""type":"ball_on_pad","colour":"green","symbol":"heart""#),
            "{json}"
        );
        assert_eq!(World::from_json(&json).unwrap(), w);
    }
}
