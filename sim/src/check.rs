//! Course check (#135): plain warnings when a course's goal can't work as designed. It uses the same
//! walking grid as the goal recorder (`course::blocked_cells`, `course::distance_field`), so what it
//! says matches what happens in play.
//!
//! - A **leaky door**: a step opens a door, but the next step can be done without it (a gap in the
//!   wall, or the next ball and pad aren't behind the door at all). The route around the door is
//!   returned so the game can show it.
//! - **Missing** or **unreachable** things a step needs, with earlier steps' doors open.
//! - **Shared symbols**: two home pads with a symbol the goal uses, so either one counts.

use serde::Serialize;

use crate::course::{blocked_cells, cell_of, distance_field, Field, UNREACHABLE};
use crate::goal::{Condition, Effect, Goal, Rule};
use crate::world::{Colour, Object, ObjectKind, Symbol, World};

/// Something a goal step needs.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Need {
    /// A ball of this colour.
    Ball {
        /// Its colour.
        colour: Colour,
    },
    /// A home pad with this symbol.
    Pad {
        /// Its symbol.
        symbol: Symbol,
    },
}

/// One thing to check about a course. Steps count from 0.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Warning {
    /// Step `step` opens `door`, but step `step + 1` can be done without it. `path` is the route (grid
    /// cells, start to target) that gets there with the door shut.
    LeakyDoor {
        /// The step that opens the door.
        step: usize,
        /// The door.
        door: u32,
        /// Cells from the Brainling's start to what the next step needs.
        path: Vec<(usize, usize)>,
    },
    /// The course has nothing that step `step` needs.
    Missing {
        /// The step.
        step: usize,
        /// What's missing.
        need: Need,
    },
    /// Step `step` needs something that can't be reached, even with earlier steps' doors open.
    Unreachable {
        /// The step.
        step: usize,
        /// What can't be reached.
        need: Need,
    },
    /// `pads` home pads share `symbol`, which the goal uses: either pad counts.
    SharedSymbol {
        /// The symbol.
        symbol: Symbol,
        /// How many pads have it.
        pads: usize,
    },
}

fn needs(rule: &Rule) -> Vec<Need> {
    rule.when
        .iter()
        .flat_map(|&Condition::BallOnPad { colour, symbol }| [Need::Ball { colour }, Need::Pad { symbol }])
        .collect()
}

fn matches(o: &Object, need: Need) -> bool {
    match need {
        Need::Ball { colour } => o.kind == ObjectKind::Ball && o.colour == colour,
        Need::Pad { symbol } => o.kind == ObjectKind::HomePad && o.symbol == symbol,
    }
}

fn reachable(field: &Field, cell: (usize, usize)) -> bool {
    field[cell.0][cell.1] < UNREACHABLE
}

/// Cells from `start` to `target` along a shortest walk (`field` is the distance from `target`).
fn path(field: &Field, start: (usize, usize)) -> Vec<(usize, usize)> {
    let mut at = start;
    let mut cells = vec![at];
    while field[at.0][at.1] > 0.0 {
        let (x, z) = at;
        let around = [(x.wrapping_sub(1), z), (x + 1, z), (x, z.wrapping_sub(1)), (x, z + 1)];
        // A cell on a shortest walk always has a neighbour one step closer.
        at = around
            .into_iter()
            .filter(|&(nx, nz)| nx < field.len() && nz < field.len())
            .min_by(|a, b| field[a.0][a.1].total_cmp(&field[b.0][b.1]))
            .unwrap_or(at);
        cells.push(at);
    }
    cells
}

/// Checks `world`'s goal (or the default goal) from where the Brainling stands, with every door shut
/// to begin with. An empty list means nothing to worry about.
#[must_use]
pub fn check(world: &World) -> Vec<Warning> {
    let goal = world.goal.clone().unwrap_or_else(Goal::fetch);
    let mut w = world.clone();
    for o in &mut w.objects {
        if o.kind == ObjectKind::Door {
            o.open = false;
        }
    }
    let start = cell_of(w.brainling.x, w.brainling.z);
    let mut warnings = Vec::new();

    let mut symbols: Vec<Symbol> = goal
        .rules
        .iter()
        .flat_map(|r| r.when.iter())
        .map(|&Condition::BallOnPad { symbol, .. }| symbol)
        .collect();
    symbols.dedup();
    symbols.sort_by_key(|s| *s as u8);
    symbols.dedup();
    for symbol in symbols {
        let pads = w.objects.iter().filter(|o| matches(o, Need::Pad { symbol })).count();
        if pads > 1 {
            warnings.push(Warning::SharedSymbol { symbol, pads });
        }
    }

    for (step, rule) in goal.rules.iter().enumerate() {
        let from_start = distance_field(&blocked_cells(&w), start);
        for need in needs(rule) {
            let found: Vec<&Object> = w.objects.iter().filter(|o| matches(o, need)).collect();
            if found.is_empty() {
                warnings.push(Warning::Missing { step, need });
            } else if !found.iter().any(|o| reachable(&from_start, cell_of(o.x, o.z))) {
                warnings.push(Warning::Unreachable { step, need });
            }
        }
        // A door opens on a step that has a next one (a goal's last step always completes it).
        if let (Effect::OpenDoor { door }, Some(next)) = (rule.then, goal.rules.get(step + 1)) {
            // Leaky when every need of the next step is reachable with this door still shut.
            let targets: Vec<Option<&Object>> = needs(next)
                .into_iter()
                .map(|need| {
                    w.objects
                        .iter()
                        .filter(|o| matches(o, need))
                        .find(|o| reachable(&from_start, cell_of(o.x, o.z)))
                })
                .collect();
            if targets.iter().all(Option::is_some) {
                // Show the walk to the farthest of them: it's the one the door was meant to guard.
                let farthest = targets
                    .iter()
                    .flatten()
                    .map(|o| cell_of(o.x, o.z))
                    .max_by(|a, b| from_start[a.0][a.1].total_cmp(&from_start[b.0][b.1]));
                // There is one: every step needs a ball and a pad.
                warnings.extend(farthest.map(|target| Warning::LeakyDoor {
                    step,
                    door,
                    path: path(&distance_field(&blocked_cells(&w), target), start),
                }));
            }
            for d in w.objects.iter_mut().filter(|o| o.id == door) {
                d.open = true;
            }
        }
    }
    warnings
}

#[cfg(test)]
mod tests {
    use super::*;

    fn obj(id: u32, kind: ObjectKind, x: usize, z: usize) -> Object {
        #[allow(clippy::cast_precision_loss)]
        let at = |v: usize| v as f32 + 0.5;
        Object {
            id,
            kind,
            x: at(x),
            z: at(z),
            ..Object::default()
        }
    }

    fn ball(id: u32, x: usize, z: usize, colour: Colour) -> Object {
        Object {
            colour,
            ..obj(id, ObjectKind::Ball, x, z)
        }
    }

    fn pad(id: u32, x: usize, z: usize, symbol: Symbol) -> Object {
        Object {
            symbol,
            ..obj(id, ObjectKind::HomePad, x, z)
        }
    }

    fn on(colour: Colour, symbol: Symbol) -> Condition {
        Condition::BallOnPad { colour, symbol }
    }

    /// A room (x 4..=12, z 13..=18) walled on four sides, its top wall at z 12 holding door 6 at
    /// x 8; `gap` leaves one cell of its left wall open. The Brainling starts inside.
    fn room(gap: bool) -> World {
        let mut w = World::default();
        let mut id = 100;
        let mut wall = |w: &mut World, x: usize, z: usize| {
            id += 1;
            w.objects.push(obj(id, ObjectKind::Wall, x, z));
        };
        for x in 3..=13 {
            if x != 8 {
                wall(&mut w, x, 12);
            }
            wall(&mut w, x, 19);
        }
        for z in 13..=18 {
            if !(gap && z == 16) {
                wall(&mut w, 3, z);
            }
            wall(&mut w, 13, z);
        }
        w.objects.push(obj(6, ObjectKind::Door, 8, 12));
        w.objects.push(ball(1, 6, 15, Colour::Red));
        w.objects.push(pad(2, 5, 14, Symbol::Star));
        w.objects.push(ball(3, 12, 5, Colour::Green));
        w.objects.push(pad(4, 16, 5, Symbol::Moon));
        w.brainling.x = 9.5;
        w.brainling.z = 16.5;
        w.goal = Some(Goal {
            rules: vec![
                Rule {
                    when: vec![on(Colour::Red, Symbol::Star)],
                    then: Effect::OpenDoor { door: 6 },
                },
                Rule {
                    when: vec![on(Colour::Green, Symbol::Moon)],
                    then: Effect::Complete,
                },
            ],
        });
        w
    }

    #[test]
    fn a_closed_room_is_fine() {
        assert_eq!(check(&room(false)), vec![]);
    }

    #[test]
    fn a_gap_makes_the_door_leaky_and_shows_the_way_around() {
        let warnings = check(&room(true));
        assert_eq!(warnings.len(), 1);
        // From the Brainling, through the gap, to the farther need (the moon pad), one cell at a time.
        let ok = |path: &[(usize, usize)]| {
            path.first() == Some(&(9, 16))
                && path.contains(&(3, 16))
                && path.last() == Some(&(16, 5))
                && path
                    .windows(2)
                    .all(|p| p[0].0.abs_diff(p[1].0) + p[0].1.abs_diff(p[1].1) == 1)
        };
        assert!(
            matches!(&warnings[0], Warning::LeakyDoor { step: 0, door: 6, path } if ok(path)),
            "{warnings:?}"
        );
    }

    #[test]
    fn missing_and_unreachable_things_and_shared_symbols() {
        let mut w = room(false);
        // No green ball at all; the moon pad walled in on every side.
        w.objects.retain(|o| o.id != 3);
        for (x, z) in [(15, 5), (17, 5), (16, 4), (16, 6)] {
            w.objects
                .push(obj(200 + u32::try_from(x * 20 + z).unwrap(), ObjectKind::Wall, x, z));
        }
        // A second star pad.
        w.objects.push(pad(9, 1, 1, Symbol::Star));
        assert_eq!(
            check(&w),
            vec![
                Warning::SharedSymbol {
                    symbol: Symbol::Star,
                    pads: 2
                },
                Warning::Missing {
                    step: 1,
                    need: Need::Ball { colour: Colour::Green }
                },
                Warning::Unreachable {
                    step: 1,
                    need: Need::Pad { symbol: Symbol::Moon }
                },
            ]
        );
    }

    #[test]
    fn the_default_goal_and_an_open_door_are_checked_as_shut() {
        // No goal: the default (red on star) is checked; an empty course has neither.
        let w = World::default();
        assert_eq!(
            check(&w),
            vec![
                Warning::Missing {
                    step: 0,
                    need: Need::Ball { colour: Colour::Red }
                },
                Warning::Missing {
                    step: 0,
                    need: Need::Pad { symbol: Symbol::Star }
                },
            ]
        );
        // A door left open (e.g. mid-Teach) is shut for the check, so the room still counts as closed.
        let mut w = room(false);
        for o in &mut w.objects {
            o.open |= o.kind == ObjectKind::Door;
        }
        assert_eq!(check(&w), vec![]);
        // A step that opens a door that isn't there opens nothing: what's behind the real door is
        // locked out.
        let mut w = room(false);
        w.goal.as_mut().unwrap().rules[0].then = Effect::OpenDoor { door: 999 };
        assert_eq!(
            check(&w),
            vec![
                Warning::Unreachable {
                    step: 1,
                    need: Need::Ball { colour: Colour::Green }
                },
                Warning::Unreachable {
                    step: 1,
                    need: Need::Pad { symbol: Symbol::Moon }
                },
            ]
        );
    }

    #[test]
    fn warnings_serialize_for_the_game() {
        let json = serde_json::to_string(&Warning::Unreachable {
            step: 1,
            need: Need::Pad { symbol: Symbol::Moon },
        })
        .unwrap();
        assert_eq!(
            json,
            r#"{"kind":"unreachable","step":1,"need":{"type":"pad","symbol":"moon"}}"#
        );
    }
}
