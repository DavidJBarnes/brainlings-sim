//! Races (#166): two Brainlings run the same course, each in its own world (no collisions, their own
//! balls and goal), from the same seed so both get the same shake-up of the course. The server runs
//! a race to the end for the official result; each tablet steps the same race tick by tick to show
//! it. The same inputs give the same race everywhere (the simulation is deterministic, natively and
//! in WASM).

use wasm_bindgen::prelude::wasm_bindgen;

use crate::{Session, TickResult, MODE_TRY};

/// How one Brainling's race went.
#[wasm_bindgen]
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct RaceOutcome {
    /// It completed the course's goal.
    pub complete: bool,
    /// It touched a spooky block (its race ended there).
    pub trapped: bool,
    /// Ticks run (10 per second): when it finished, or the time limit.
    pub ticks: u32,
    /// Goal steps done.
    pub progress: u32,
}

/// One Brainling's race: a Try on the course with a frozen brain, run tick by tick.
#[wasm_bindgen]
pub struct Race {
    session: Session,
    limit: u32,
    outcome: RaceOutcome,
    done: bool,
}

#[wasm_bindgen]
impl Race {
    /// Sets up a race: the course (world JSON), the Brainling's brain (base64), the race's seed and
    /// its time limit in ticks.
    ///
    /// # Errors
    /// Returns a message when the course or brain can't be read.
    #[wasm_bindgen(constructor)]
    pub fn new(world_json: &str, brain_b64: &str, seed: u32, limit: u32) -> Result<Race, String> {
        let mut session = Session::new(seed);
        session.load_world(world_json)?;
        session.brain_load(brain_b64)?;
        session.begin_try();
        Ok(Race {
            session,
            limit,
            outcome: RaceOutcome::default(),
            done: limit == 0,
        })
    }

    /// Runs the next tick, or returns `None` once the race is over (goal complete, trapped, or the
    /// time limit).
    #[must_use]
    pub fn step(&mut self) -> Option<TickResult> {
        if self.done {
            return None;
        }
        // A race never takes input, and its mode is always Try, so stepping can't fail.
        let r = self.session.step(None, None, MODE_TRY).ok()?;
        self.outcome.ticks += 1;
        self.outcome.progress = r.goal_progress();
        self.outcome.complete = r.goal_complete();
        self.outcome.trapped = r.trapped() && !self.outcome.complete;
        self.done = self.outcome.complete || self.outcome.trapped || self.outcome.ticks >= self.limit;
        Some(r)
    }

    /// True once the race is over.
    #[must_use]
    pub fn done(&self) -> bool {
        self.done
    }

    /// How it has gone so far (final once [`Race::done`]).
    #[must_use]
    pub fn outcome(&self) -> RaceOutcome {
        self.outcome
    }

    /// Runs the race to the end (the server's official run) and returns how it went.
    pub fn run(&mut self) -> RaceOutcome {
        while self.step().is_some() {}
        self.outcome
    }

    /// The course as it is now (for drawing the start).
    #[must_use]
    pub fn world_json(&self) -> String {
        self.session.world_json()
    }
}

/// Who won: `0` the first Brainling, `1` the second, `2` a tie. Completing the goal beats not
/// completing it; between two that completed, fewer ticks wins; between two that didn't, more goal
/// steps done wins.
#[wasm_bindgen]
#[must_use]
pub fn race_winner(a: RaceOutcome, b: RaceOutcome) -> u8 {
    use std::cmp::Ordering;
    let order = match (a.complete, b.complete) {
        (true, false) => Ordering::Less,
        (false, true) => Ordering::Greater,
        (true, true) => a.ticks.cmp(&b.ticks),
        (false, false) => b.progress.cmp(&a.progress),
    };
    match order {
        Ordering::Less => 0,
        Ordering::Greater => 1,
        Ordering::Equal => 2,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn outcome(complete: bool, ticks: u32, progress: u32) -> RaceOutcome {
        RaceOutcome {
            complete,
            trapped: false,
            ticks,
            progress,
        }
    }

    #[test]
    fn the_winner_completes_first() {
        assert_eq!(race_winner(outcome(true, 300, 1), outcome(false, 600, 0)), 0);
        assert_eq!(race_winner(outcome(false, 600, 0), outcome(true, 300, 1)), 1);
        assert_eq!(race_winner(outcome(true, 200, 1), outcome(true, 300, 1)), 0);
        assert_eq!(race_winner(outcome(true, 300, 1), outcome(true, 300, 1)), 2);
        assert_eq!(race_winner(outcome(false, 600, 2), outcome(false, 600, 1)), 0);
        assert_eq!(race_winner(outcome(false, 600, 0), outcome(false, 40, 0)), 2);
    }
}
