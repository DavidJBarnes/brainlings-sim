//! Records a course's goal from one demonstration.
//!
//! The kid drives the Brainling through the task once. The recorder watches the world, not the
//! path: each time a ball comes to rest on a drop point, "a ⟨colour⟩ ball on the ⟨symbol⟩ pad"
//! becomes a step. At the end, the steps still true are proposed as the goal, in the order they
//! last became true.
//!
//! In an escape room the kid can only finish the demonstration if the door opens, but there is
//! no goal yet to open it. So when a step happens, the recorder opens the nearest closed door on
//! the edge of the room that step happened in, and that step becomes "… then open that door".

use crate::course::{blocked_cells, cell_of, distance_field, GRID, UNREACHABLE};
use crate::goal::{Condition, Effect, Goal, Rule, MAX_CONDITIONS, MAX_RULES};
use crate::world::{ObjectKind, World};

/// One thing the demonstration achieved.
#[derive(Clone, Debug, PartialEq)]
struct Step {
    /// What became true.
    condition: Condition,
    /// The door it opened, if any.
    door: Option<u32>,
    /// Whether it is true right now.
    active: bool,
}

/// Watches a demonstration and proposes a goal from it.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Recorder {
    steps: Vec<Step>,
}

impl Recorder {
    /// A recorder that has seen nothing yet.
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// Looks at the world after a tick. Returns the door opened by a new step, if any.
    pub fn observe(&mut self, world: &mut World) -> Option<u32> {
        let now = conditions_now(world);
        let mut opened = None;
        for &(condition, pad) in &now {
            match self.steps.iter().position(|s| s.condition == condition) {
                // True again after being undone: it moves to the end, keeping its door.
                Some(i) if !self.steps[i].active => {
                    let mut step = self.steps.remove(i);
                    step.active = true;
                    self.steps.push(step);
                }
                Some(_) => {}
                None => {
                    let door = door_for(world, pad);
                    if let Some(id) = door {
                        world.open_door(id);
                        opened = Some(id);
                    }
                    self.steps.push(Step {
                        condition,
                        door,
                        active: true,
                    });
                }
            }
        }
        for step in &mut self.steps {
            step.active = now.iter().any(|&(c, _)| c == step.condition);
        }
        opened
    }

    /// The proposed goal: steps still true, in order. Steps that opened a door become
    /// "… then open the door"; the rest are grouped into the next rule; the last rule completes
    /// the course. `None` when the demonstration achieved nothing.
    #[must_use]
    pub fn proposal(&self) -> Option<Goal> {
        let mut rules = Vec::new();
        let mut when = Vec::new();
        for step in self.steps.iter().filter(|s| s.active) {
            when.push(step.condition);
            if let Some(door) = step.door {
                rules.push(Rule {
                    when: std::mem::take(&mut when),
                    then: Effect::OpenDoor { door },
                });
            }
        }
        if when.is_empty() {
            // The last step opened a door: finishing it is what completes the course.
            rules.last_mut()?.then = Effect::Complete;
        } else {
            rules.push(Rule {
                when,
                then: Effect::Complete,
            });
        }
        rules.truncate(MAX_RULES);
        rules.last_mut()?.then = Effect::Complete;
        for rule in &mut rules {
            rule.when.truncate(MAX_CONDITIONS);
        }
        Some(Goal { rules })
    }
}

/// Every "ball of colour C on a pad of symbol S" that holds right now, without repeats, each with
/// the id of a pad where it holds.
fn conditions_now(world: &World) -> Vec<(Condition, u32)> {
    let mut now = Vec::new();
    for o in world
        .objects
        .iter()
        .filter(|o| o.kind == ObjectKind::Ball && Some(o.id) != world.brainling.holding)
    {
        if let Some(pad) = world.pad_at(o.x, o.z) {
            let c = Condition::BallOnPad {
                colour: o.colour,
                symbol: pad.symbol,
            };
            if !now.iter().any(|&(seen, _)| seen == c) {
                now.push((c, pad.id));
            }
        }
    }
    now
}

/// The nearest closed door on the edge of the room around the pad with id `pad_id`.
fn door_for(world: &World, pad_id: u32) -> Option<u32> {
    let pad = world.objects.iter().find(|p| p.id == pad_id)?;
    let room = distance_field(&blocked_cells(world), cell_of(pad.x, pad.z));
    let in_room = |x: i64, z: i64| {
        let ok = |v: i64| usize::try_from(v).ok().filter(|&v| v < GRID);
        matches!((ok(x), ok(z)), (Some(x), Some(z)) if room[x][z] < UNREACHABLE)
    };
    world
        .objects
        .iter()
        .filter(|d| d.kind == ObjectKind::Door && !d.open)
        .filter(|d| {
            let (cx, cz) = cell_of(d.x, d.z);
            let (cx, cz) = (i64::try_from(cx).unwrap_or(0), i64::try_from(cz).unwrap_or(0));
            in_room(cx - 1, cz) || in_room(cx + 1, cz) || in_room(cx, cz - 1) || in_room(cx, cz + 1)
        })
        .min_by(|a, b| {
            let d = |o: &&crate::world::Object| (o.x - pad.x) * (o.x - pad.x) + (o.z - pad.z) * (o.z - pad.z);
            d(a).total_cmp(&d(b))
        })
        .map(|d| d.id)
}

#[cfg(test)]
#[allow(clippy::many_single_char_names)] // w: world, r: recorder, as in the other modules.
mod tests {
    use super::*;
    use crate::world::{Colour, EditOp, Symbol};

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

    fn on(colour: Colour, symbol: Symbol) -> Condition {
        Condition::BallOnPad { colour, symbol }
    }

    #[test]
    fn nothing_achieved_proposes_nothing() {
        let mut w = World::default();
        place(&mut w, ObjectKind::HomePad, 3, 3, Colour::Red, Symbol::Star);
        place(&mut w, ObjectKind::Ball, 15, 15, Colour::Red, Symbol::Star);
        let mut r = Recorder::new();
        assert_eq!(r.observe(&mut w), None);
        assert_eq!(r.proposal(), None);
    }

    #[test]
    fn fetch_demo_proposes_fetch() {
        let mut w = World::default();
        place(&mut w, ObjectKind::HomePad, 3, 3, Colour::Red, Symbol::Moon);
        let ball = place(&mut w, ObjectKind::Ball, 15, 15, Colour::Blue, Symbol::Star);
        let mut r = Recorder::new();
        // Carried over the pad: not resting there yet.
        move_to(&mut w, ball, 3.5, 3.5);
        w.brainling.holding = Some(ball);
        r.observe(&mut w);
        assert_eq!(r.proposal(), None);
        w.brainling.holding = None;
        assert_eq!(r.observe(&mut w), None, "no door to open");
        r.observe(&mut w);
        let goal = r.proposal().unwrap();
        assert_eq!(
            goal,
            Goal {
                rules: vec![Rule {
                    when: vec![on(Colour::Blue, Symbol::Moon)],
                    then: Effect::Complete
                }]
            }
        );
        goal.validate(&w).unwrap();
    }

    #[test]
    fn two_balls_become_one_rule_and_undone_steps_drop_out() {
        let mut w = World::default();
        place(&mut w, ObjectKind::HomePad, 3, 3, Colour::Red, Symbol::Star);
        place(&mut w, ObjectKind::HomePad, 16, 3, Colour::Red, Symbol::Moon);
        let red = place(&mut w, ObjectKind::Ball, 5, 15, Colour::Red, Symbol::Star);
        let blue = place(&mut w, ObjectKind::Ball, 15, 15, Colour::Blue, Symbol::Star);
        let mut r = Recorder::new();
        // Red goes on the moon pad by mistake, then moves to the star pad.
        move_to(&mut w, red, 16.5, 3.5);
        r.observe(&mut w);
        move_to(&mut w, red, 3.5, 3.5);
        r.observe(&mut w);
        move_to(&mut w, blue, 16.5, 3.5);
        r.observe(&mut w);
        assert_eq!(
            r.proposal().unwrap().rules,
            vec![Rule {
                when: vec![on(Colour::Red, Symbol::Star), on(Colour::Blue, Symbol::Moon)],
                then: Effect::Complete
            }]
        );
        // Picking red up and putting it back moves it to the end.
        move_to(&mut w, red, 10.5, 10.5);
        r.observe(&mut w);
        move_to(&mut w, red, 3.5, 3.5);
        r.observe(&mut w);
        assert_eq!(
            r.proposal().unwrap().rules[0].when,
            vec![on(Colour::Blue, Symbol::Moon), on(Colour::Red, Symbol::Star)]
        );
        // Two red balls on two star pads are one condition.
        let mut v = World::default();
        place(&mut v, ObjectKind::HomePad, 3, 3, Colour::Red, Symbol::Star);
        place(&mut v, ObjectKind::HomePad, 16, 3, Colour::Red, Symbol::Star);
        let a = place(&mut v, ObjectKind::Ball, 5, 15, Colour::Red, Symbol::Star);
        let b = place(&mut v, ObjectKind::Ball, 15, 15, Colour::Red, Symbol::Star);
        move_to(&mut v, a, 3.5, 3.5);
        move_to(&mut v, b, 16.5, 3.5);
        let mut r = Recorder::new();
        r.observe(&mut v);
        assert_eq!(r.proposal().unwrap().rules[0].when, vec![on(Colour::Red, Symbol::Star)]);
    }

    /// A walled room around (2..=6, 2..=6) with a door at (6, 4); a star pad and red ball inside,
    /// a moon pad and blue ball outside.
    fn escape_room() -> (World, u32, u32, u32) {
        let mut w = World::default();
        let mut ring = Vec::new();
        for i in 1..=7 {
            for cell in [(i, 1), (i, 7), (1, i), (7, i)] {
                if cell != (7, 4) && !ring.contains(&cell) {
                    ring.push(cell);
                }
            }
        }
        for (x, z) in ring {
            place(&mut w, ObjectKind::Wall, x, z, Colour::Red, Symbol::Star);
        }
        let door = place(&mut w, ObjectKind::Door, 7, 4, Colour::Red, Symbol::Star);
        // A door outside the room, nearer the pad as the crow flies, but not on the room's edge.
        place(&mut w, ObjectKind::Door, 0, 3, Colour::Red, Symbol::Star);
        assert_eq!(w.objects.len(), 25);
        place(&mut w, ObjectKind::HomePad, 3, 3, Colour::Red, Symbol::Star);
        place(&mut w, ObjectKind::HomePad, 16, 16, Colour::Red, Symbol::Moon);
        let red = place(&mut w, ObjectKind::Ball, 5, 5, Colour::Red, Symbol::Star);
        let blue = place(&mut w, ObjectKind::Ball, 14, 10, Colour::Blue, Symbol::Star);
        w.brainling.x = 4.5;
        w.brainling.z = 4.5;
        w.validate().unwrap();
        (w, door, red, blue)
    }

    #[test]
    fn escape_room_demo_opens_the_door_and_proposes_two_rules() {
        let (mut w, door, red, blue) = escape_room();
        let mut r = Recorder::new();
        move_to(&mut w, red, 3.5, 3.5);
        assert_eq!(r.observe(&mut w), Some(door));
        assert!(w.objects.iter().any(|o| o.id == door && o.open));
        assert!(
            !w.blocked(7.5, 4.5, 0.3, crate::world::Body::Brainling),
            "the kid can get out"
        );
        // The outer room's edge has the other door; the demo opens it, but as the last step this
        // becomes "complete" in the proposal, and recording closes every door again.
        move_to(&mut w, blue, 16.5, 16.5);
        assert!(r.observe(&mut w).is_some());
        let goal = r.proposal().unwrap();
        assert_eq!(
            goal.rules,
            vec![
                Rule {
                    when: vec![on(Colour::Red, Symbol::Star)],
                    then: Effect::OpenDoor { door }
                },
                Rule {
                    when: vec![on(Colour::Blue, Symbol::Moon)],
                    then: Effect::Complete
                },
            ]
        );
        w.reset_goal();
        goal.validate(&w).unwrap();
    }

    #[test]
    fn a_demo_that_ends_on_a_door_completes_there() {
        let (mut w, _, red, _) = escape_room();
        let mut r = Recorder::new();
        move_to(&mut w, red, 3.5, 3.5);
        r.observe(&mut w);
        assert_eq!(
            r.proposal().unwrap().rules,
            vec![Rule {
                when: vec![on(Colour::Red, Symbol::Star)],
                then: Effect::Complete
            }]
        );
    }

    #[test]
    fn the_nearest_door_on_the_rooms_edge_opens() {
        let mut w = World::default();
        place(&mut w, ObjectKind::HomePad, 3, 3, Colour::Red, Symbol::Star);
        let far = place(&mut w, ObjectKind::Door, 12, 12, Colour::Red, Symbol::Star);
        let near = place(&mut w, ObjectKind::Door, 6, 6, Colour::Red, Symbol::Star);
        let ball = place(&mut w, ObjectKind::Ball, 15, 3, Colour::Red, Symbol::Star);
        move_to(&mut w, ball, 3.5, 3.5);
        let mut r = Recorder::new();
        assert_eq!(r.observe(&mut w), Some(near));
        assert!(w.objects.iter().any(|o| o.id == far && !o.open));
    }

    #[test]
    fn proposals_are_capped_to_a_valid_goal() {
        let mut r = Recorder::new();
        for i in 0..(MAX_RULES + 2) {
            let door = u32::try_from(i).unwrap();
            r.steps.push(Step {
                condition: on(Colour::Red, Symbol::Star),
                door: Some(door),
                active: true,
            });
        }
        let goal = r.proposal().unwrap();
        assert_eq!(goal.rules.len(), MAX_RULES);
        assert_eq!(goal.rules.last().unwrap().then, Effect::Complete);
        let mut r = Recorder::new();
        for colour in [Colour::Red, Colour::Blue, Colour::Green, Colour::Yellow] {
            r.steps.push(Step {
                condition: on(colour, Symbol::Star),
                door: None,
                active: true,
            });
        }
        assert_eq!(r.proposal().unwrap().rules[0].when.len(), MAX_CONDITIONS);
    }
}
