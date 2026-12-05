//! Races (#166): the same inputs give the same race; both racers start on the same shaken-up course;
//! stepping and running agree; limits and bad inputs.

mod common;

use brainlings_sim::mlp::{Mlp, ARCHITECTURE};
use brainlings_sim::race::{race_winner, Race};
use brainlings_sim::rng::Pcg32;
use brainlings_sim::serialize::brain_to_b64;
use common::{race_hash, RACE_HASH};

fn brain(seed: u64) -> String {
    brain_to_b64(&Mlp::new(&ARCHITECTURE, &mut Pcg32::new(seed)))
}

#[test]
fn a_race_is_the_same_every_time_and_everywhere() {
    assert_eq!(race_hash(5), race_hash(5));
    assert_ne!(race_hash(5), race_hash(6));
    assert_eq!(
        race_hash(1234),
        RACE_HASH,
        "update RACE_HASH (shared with the WASM test) deliberately"
    );
}

#[test]
fn both_racers_start_on_the_same_shaken_up_course_and_stepping_matches_running() {
    let course = brainlings_sim::course::generate(42).to_json();
    let a = Race::new(&course, &brain(1), 7, 300).unwrap();
    let b = Race::new(&course, &brain(2), 7, 300).unwrap();
    assert_eq!(a.world_json(), b.world_json(), "the same seed gives the same shake-up");
    let other = Race::new(&course, &brain(1), 8, 300).unwrap();
    assert_ne!(a.world_json(), other.world_json());
    let mut stepped = Race::new(&course, &brain(1), 7, 300).unwrap();
    let mut ticks = 0;
    while stepped.step().is_some() {
        ticks += 1;
    }
    assert!(stepped.done());
    assert!(stepped.step().is_none());
    let mut ran = Race::new(&course, &brain(1), 7, 300).unwrap();
    let outcome = ran.run();
    assert_eq!(outcome, stepped.outcome());
    assert_eq!(outcome.ticks, ticks);
    assert!(outcome.ticks <= 300);
    assert!(outcome.complete || outcome.trapped || outcome.ticks == 300);
    assert_eq!(race_winner(outcome, outcome), 2);
}

#[test]
fn limits_and_bad_inputs() {
    let course = brainlings_sim::course::generate(1).to_json();
    let mut none = Race::new(&course, &brain(1), 1, 0).unwrap();
    assert!(none.done());
    assert_eq!(none.run().ticks, 0);
    let mut short = Race::new(&course, &brain(1), 1, 3).unwrap();
    assert!(short.run().ticks <= 3);
    assert!(Race::new("{", &brain(1), 1, 10).is_err());
    assert!(Race::new(&course, "nope", 1, 10).is_err());
}
