//! Exercises the wasm-bindgen API surface natively.

mod common;

use brainlings_sim::sensors::OBS_SIZE;
use brainlings_sim::{dataset_append, dataset_len, fresh_brain, Session, Trainer, MODE_BUILD, MODE_TEACH, MODE_TRY};

#[test]
fn session_world_roundtrip_and_edits() {
    let mut s = Session::new(1);
    assert!(s.load_world("nope").is_err());
    s.load_world(common::FETCH_ARENA).unwrap();
    let json = s.world_json();
    let mut t = Session::new(2);
    t.load_world(&json).unwrap();
    assert_eq!(t.world_json(), json);
    assert!(s.edit_world("{}").is_err());
    s.edit_world(r#"{"op":"place","kind":"wall","x":8,"z":8}"#).unwrap();
    assert!(s.edit_world(r#"{"op":"place","kind":"wall","x":15,"z":14}"#).is_err()); // the pad's cell
    s.edit_world(r#"{"op":"remove","x":8,"z":8}"#).unwrap();
    assert_eq!(s.world_json(), json.replace(r#""next_id":5"#, r#""next_id":6"#));
}

#[test]
fn step_reports_everything() {
    let mut s = Session::new(3);
    s.load_world(common::FETCH_ARENA).unwrap();
    assert!(s.step(None, None, 3).is_err());
    assert!(s.step(Some(9), None, MODE_TEACH).is_err());
    assert!(s.step(None, Some(9), MODE_TEACH).is_err());

    let r = s.step(Some(0), Some(0), MODE_TEACH).unwrap();
    assert!((r.brainling_x() - 5.15).abs() < 1e-5);
    assert!((r.brainling_z() - 10.0).abs() < 1e-6);
    assert!(r.brainling_heading().abs() < 1e-6);
    assert!((r.avatar_x() - 2.65).abs() < 1e-5);
    assert!((r.avatar_z() - 17.5).abs() < 1e-6);
    assert!(r.avatar_heading().abs() < 1e-6);
    assert_eq!(r.ball_ids(), vec![1]);
    assert_eq!(r.balls(), vec![10.5, 5.5]);
    assert_eq!(r.holding(), None);
    assert_eq!(r.action(), 0);
    assert!(!r.policy() && !r.grabbed() && !r.dropped() && !r.delivered());
    assert!(r.saliency().iter().all(|v| *v == 0.0));
    assert!(r.sense_saliency().iter().all(|v| *v == 0.0));
    assert_eq!(r.ray_distances().len(), 32);
    assert_eq!(r.observation().len(), OBS_SIZE);

    // No input outside Try is Wait.
    let r = s.step(None, None, MODE_BUILD).unwrap();
    assert_eq!(r.action(), 5);
    // Try: the policy acts and saliency is reported.
    let r = s.step(None, None, MODE_TRY).unwrap();
    assert!(r.policy());
    let strongest = r
        .saliency()
        .into_iter()
        .chain(r.sense_saliency())
        .fold(0.0_f32, f32::max);
    assert!((strongest - 1.0).abs() < 1e-6);
    assert_eq!(r.sense_saliency().len(), 1);
    // The nose points at the wanted ball (FETCH_ARENA: red ball 1 at (10.5, 5.5)).
    assert_eq!(r.nose(), vec![10.5, 5.5]);
    // Take the wheel in Try.
    let r = s.step(Some(1), None, MODE_TRY).unwrap();
    assert!(!r.policy());
    assert_eq!(r.action(), 1);
}

#[test]
fn grab_drop_and_delivery_flags() {
    let mut s = Session::new(4);
    s.load_world(common::FETCH_ARENA).unwrap();
    let mut grabbed = false;
    let mut dropped = false;
    let mut delivered = false;
    for _ in 0..600 {
        let w = brainlings_sim::world::World::from_json(&s.world_json()).unwrap();
        let r = s.step(Some(common::expert(&w).index()), None, MODE_TEACH).unwrap();
        grabbed |= r.grabbed();
        if r.holding().is_some() {
            assert!(grabbed);
        }
        dropped |= r.dropped();
        if r.delivered() {
            delivered = true;
            break;
        }
    }
    assert!(grabbed && dropped && delivered);
}

#[test]
fn try_shuffles_and_restores() {
    let mut s = Session::new(5);
    s.load_world(common::FETCH_ARENA).unwrap();
    let before = s.world_json();
    s.begin_try();
    s.begin_try();
    assert_ne!(s.world_json(), before);
    s.step(None, None, MODE_TRY).unwrap();
    s.end_try();
    assert_eq!(s.world_json(), before);
    s.end_try();
    assert_eq!(s.world_json(), before);
}

#[test]
fn brains_load_and_train() {
    let mut s = Session::new(6);
    let b = fresh_brain(9);
    assert_eq!(b, fresh_brain(9));
    s.brain_load(&b).unwrap();
    assert_eq!(s.brain_b64(), b);
    assert!(s.brain_load("AAAA").is_err());

    let mut trainer = Trainer::new(1);
    assert!(trainer.train("x", "", 10.0).is_err());
    assert!(trainer.train(&b, "x", 10.0).is_err());
    let empty = trainer.train(&b, "", 10.0).unwrap();
    assert_eq!((empty.epochs(), empty.samples()), (0, 0));
    assert_eq!(empty.brain(), b);

    let obs = vec![0.25_f32; OBS_SIZE * 3];
    let data = dataset_append("", &obs, &[0, 3, 5], 0).unwrap();
    let data = dataset_append(&data, &obs[..OBS_SIZE], &[2], 1).unwrap();
    assert_eq!(dataset_len(&data).unwrap(), 4);
    assert!(dataset_len("?").is_err());
    assert!(dataset_append("?", &[], &[], 0).is_err());
    assert!(dataset_append("", &[], &[], 7).is_err());
    assert!(dataset_append("", &obs, &[0], 0).is_err());
    assert!(dataset_append("", &obs[..OBS_SIZE], &[6], 2).is_err());

    let r = trainer.train(&b, &data, 60_000.0).unwrap();
    assert!(r.epochs() > 0);
    assert_eq!(r.samples(), 4);
    assert!(r.final_loss() >= 0.0);
    assert_ne!(r.brain(), b);
}

#[test]
fn a_bored_brainling_stops_waiting() {
    // A brain that strongly prefers Wait: after 1 s of its own Waits it must do something else.
    let mut net = brainlings_sim::mlp::Mlp::new(
        &brainlings_sim::mlp::ARCHITECTURE,
        &mut brainlings_sim::rng::Pcg32::new(1),
    );
    let n = net.params().len();
    net.params_mut()[n - 1] = 50.0;
    let mut s = Session::new(8);
    s.load_world(common::FETCH_ARENA).unwrap();
    s.brain_load(&brainlings_sim::serialize::brain_to_b64(&net)).unwrap();
    let actions: Vec<u8> = (0..12)
        .map(|_| s.step(None, None, MODE_TRY).unwrap().action())
        .collect();
    assert!(actions[..10].iter().all(|&a| a == 5), "{actions:?}");
    assert_ne!(actions[10], 5);
    assert_eq!(actions[11], 5, "after acting once it may wait again");
    s.begin_try();
    assert_eq!(s.step(None, None, MODE_TRY).unwrap().action(), 5);
}

#[test]
fn a_dizzy_brainling_stops_spinning() {
    // A brain that strongly prefers turning left (#224): after a full circle of its own turns the
    // same way it must do something else, then it may turn again.
    let mut net = brainlings_sim::mlp::Mlp::new(
        &brainlings_sim::mlp::ARCHITECTURE,
        &mut brainlings_sim::rng::Pcg32::new(1),
    );
    let n = net.params().len();
    net.params_mut()[n - 5] = 50.0; // TurnLeft
    let mut s = Session::new(8);
    s.load_world(common::FETCH_ARENA).unwrap();
    s.brain_load(&brainlings_sim::serialize::brain_to_b64(&net)).unwrap();
    let turns = brainlings_sim::policy::DIZZY_TURNS as usize;
    let actions: Vec<u8> = (0..turns + 12)
        .map(|_| s.step(None, None, MODE_TRY).unwrap().action())
        .collect();
    assert!(actions[..turns].iter().all(|&a| a == 1), "{actions:?}");
    // A full circle: something else now; a pause doesn't count (#239).
    let other = turns + actions[turns..].iter().position(|&a| a != 5).unwrap();
    assert_ne!(actions[other], 1, "{actions:?}");
    assert!(actions[other + 1..].contains(&1), "then it may turn again: {actions:?}");
    s.begin_try();
    assert_eq!(s.step(None, None, MODE_TRY).unwrap().action(), 1);
}

/// A Session in the fetch arena whose brain strongly prefers `favourites` (action indices).
fn keen(favourites: &[(usize, f32)], seed: u32) -> Session {
    let mut net = brainlings_sim::mlp::Mlp::new(
        &brainlings_sim::mlp::ARCHITECTURE,
        &mut brainlings_sim::rng::Pcg32::new(1),
    );
    let n = net.params().len();
    for &(a, w) in favourites {
        net.params_mut()[n - 6 + a] = w;
    }
    let mut s = Session::new(seed);
    s.load_world(common::FETCH_ARENA).unwrap();
    s.brain_load(&brainlings_sim::serialize::brain_to_b64(&net)).unwrap();
    s
}

#[test]
fn a_brainling_stops_walking_into_a_wall() {
    // A brain that loves Forward (#239): it walks to the arena wall, then must turn away until a
    // step forward gets it somewhere, rather than pushing against the wall for good.
    let mut s = keen(&[(0, 50.0)], 2);
    let (mut against, mut longest, mut last) = (0, 0, (f32::NAN, f32::NAN));
    for _ in 0..600 {
        let t = s.step(None, None, MODE_TRY).unwrap();
        let p = (t.brainling_x(), t.brainling_z());
        let stuck = t.action() == 0 && (p.0 - last.0).hypot(p.1 - last.1) < 0.01;
        against = if stuck { against + 1 } else { 0 };
        longest = longest.max(against);
        last = p;
    }
    assert!(longest >= 5, "it did reach a wall ({longest})");
    assert!(
        longest <= brainlings_sim::policy::BUMP_TICKS as usize,
        "{longest} Forwards into the wall"
    );
}

#[test]
fn a_pause_doesnt_end_a_spin() {
    // A brain that loves turning left and, a bit less, waiting (#239): pauses don't let it spin on.
    let mut s = keen(&[(1, 50.0), (5, 49.0)], 4);
    let (mut lefts, mut most) = (0, 0);
    for _ in 0..600 {
        match s.step(None, None, MODE_TRY).unwrap().action() {
            1 => lefts += 1,
            5 => {}
            _ => lefts = 0,
        }
        most = most.max(lefts);
    }
    assert!(most >= 10, "it did spin ({most})");
    assert!(
        most <= brainlings_sim::policy::DIZZY_TURNS as usize,
        "{most} turns with pauses"
    );
}

#[test]
fn a_brainling_that_only_looks_around_gets_going() {
    // A brain that loves both turns and never walks (#239): after 3 s on the spot it can't turn back,
    // then it's dizzy, so it has to move.
    let mut s = keen(&[(1, 50.0), (2, 50.0)], 5);
    let start = s.step(None, None, MODE_TRY).unwrap();
    let from = (start.brainling_x(), start.brainling_z());
    let moved = (0..200).any(|_| {
        let t = s.step(None, None, MODE_TRY).unwrap();
        (t.brainling_x() - from.0).hypot(t.brainling_z() - from.1) > 0.05
    });
    assert!(moved);
}

#[test]
fn a_brainling_never_dithers_left_right_for_long() {
    // A brain that loves both turns equally: without the rule it alternates at random forever.
    let mut net = brainlings_sim::mlp::Mlp::new(
        &brainlings_sim::mlp::ARCHITECTURE,
        &mut brainlings_sim::rng::Pcg32::new(1),
    );
    let n = net.params().len();
    net.params_mut()[n - 6 + 1] = 50.0;
    net.params_mut()[n - 6 + 2] = 50.0;
    let mut s = Session::new(3);
    s.load_world(common::FETCH_ARENA).unwrap();
    s.brain_load(&brainlings_sim::serialize::brain_to_b64(&net)).unwrap();
    let mut alternations = 0;
    let mut longest = 0;
    let mut prev = 0;
    for _ in 0..200 {
        let a = s.step(None, None, MODE_TRY).unwrap().action();
        alternations = if (a == 1 && prev == 2) || (a == 2 && prev == 1) {
            alternations + 1
        } else {
            0
        };
        longest = longest.max(alternations);
        prev = a;
    }
    assert!(longest <= 3, "alternated {longest} times in a row");
    // The kid's own turns never count, and a new Try starts fresh.
    s.step(Some(1), None, MODE_TRY).unwrap();
    s.step(Some(2), None, MODE_TRY).unwrap();
    s.begin_try();
    s.step(None, None, MODE_TRY).unwrap();
}

#[test]
fn practice_runs_from_a_brain_and_reports() {
    use brainlings_sim::Practice;
    assert!(Practice::new("nope", 1, 0).is_err());
    let brain = fresh_brain(4);
    let mut p = Practice::new(&brain, 1, 0).unwrap();
    let r = p.run(8);
    assert_eq!(r.runs(), 8);
    // A run can both touch a ghost and still complete the goal.
    assert!(r.delivered() <= 8 && r.trapped() <= 8 && r.steps() >= r.delivered());
    assert_ne!(r.brain(), brain);
    // The new brain loads into a session.
    let mut s = Session::new(1);
    s.brain_load(&r.brain()).unwrap();
}

#[test]
fn tick_reports_traps() {
    let mut s = Session::new(2);
    s.edit_world(r#"{"op":"place","kind":"spooky","x":11,"z":9}"#).unwrap();
    s.edit_world(r#"{"op":"move_brainling","x":10.0,"z":9.5}"#).unwrap();
    assert!(!s.step(None, None, MODE_BUILD).unwrap().trapped());
    // Walk into the block: the step that reaches it registers the trap.
    let trapped = (0..5).any(|_| s.step(Some(0), None, MODE_BUILD).unwrap().trapped());
    assert!(trapped);
}

#[test]
fn goals_advance_while_playing_and_can_be_set() {
    let on_pad = common::FETCH_ARENA.replace(r#""x":10.5,"z":5.5"#, r#""x":15.5,"z":14.5"#);
    let mut s = Session::new(4);
    s.load_world(&on_pad).unwrap();
    assert_eq!(
        s.goal_json(),
        r#"{"rules":[{"when":[{"type":"ball_on_pad","colour":"red","symbol":"star"}],"then":{"type":"complete"}}]}"#
    );
    // Building never advances the goal; playing does, once.
    let r = s.step(None, None, MODE_BUILD).unwrap();
    assert!(r.goal_fired().is_empty() && r.goal_progress() == 0 && !r.goal_complete());
    let r = s.step(None, None, MODE_TEACH).unwrap();
    assert_eq!(r.goal_fired(), vec![0]);
    assert!(r.goal_progress() == 1 && r.goal_complete());
    let r = s.step(None, None, MODE_TEACH).unwrap();
    assert!(r.goal_fired().is_empty() && r.goal_complete());
    s.reset_goal();
    assert!(!s.world_json().contains("progress"));

    // A blue-ball goal isn't met by the red ball.
    assert!(s.set_goal("{").unwrap_err().contains("invalid goal"));
    assert!(s
        .set_goal(r#"{"rules":[{"when":[{"type":"ball_on_pad","colour":"red","symbol":"star"}],"then":{"type":"open_door","door":3}}]}"#)
        .is_err());
    s.set_goal(
        r#"{"rules":[{"when":[{"type":"ball_on_pad","colour":"blue","symbol":"star"}],"then":{"type":"complete"}}]}"#,
    )
    .unwrap();
    assert!(s.world_json().contains(r#""colour":"blue""#));
    let r = s.step(None, None, MODE_TRY).unwrap();
    assert!(r.goal_fired().is_empty() && !r.goal_complete());
}

#[test]
fn recording_a_goal_proposes_it_and_restores_the_course() {
    let mut s = Session::new(5);
    s.load_world(common::FETCH_ARENA).unwrap();
    let built = s.world_json();
    assert!(!s.recording());
    assert_eq!(s.stop_recording(), "", "not recording");
    s.start_recording();
    assert!(s.recording());
    // Nothing achieved: nothing proposed, and the course is back as built.
    s.step(Some(0), None, MODE_TEACH).unwrap();
    assert_eq!(s.stop_recording(), "");
    assert_eq!(s.world_json(), built);

    // The ball lands on the pad during the demonstration.
    s.start_recording();
    let on_pad = s.world_json().replace(r#""x":10.5,"z":5.5"#, r#""x":15.5,"z":14.5"#);
    s.load_world(&on_pad).unwrap();
    assert_eq!(
        s.step(None, None, MODE_BUILD).unwrap().opened_doors(),
        Vec::<u32>::new()
    );
    let r = s.step(None, None, MODE_TEACH).unwrap();
    assert!(r.goal_fired().is_empty(), "the goal doesn't advance while recording");
    assert_eq!(r.opened_doors(), Vec::<u32>::new());
    let proposal = s.stop_recording();
    assert_eq!(
        proposal,
        r#"{"rules":[{"when":[{"type":"ball_on_pad","colour":"red","symbol":"star"}],"then":{"type":"complete"}}]}"#
    );
    assert_eq!(s.world_json(), built);
    s.set_goal(&proposal).unwrap();
}

#[test]
fn opened_doors_are_reported() {
    let room = r#"{"objects":[
     {"id":1,"kind":"ball","x":3.5,"z":3.5},
     {"id":2,"kind":"home_pad","x":3.5,"z":3.5},
     {"id":3,"kind":"door","x":8.5,"z":8.5},
     {"id":4,"kind":"home_pad","x":15.5,"z":15.5,"symbol":"moon"},
     {"id":5,"kind":"ball","x":12.5,"z":12.5,"colour":"blue"}],
     "brainling":{"x":10.0,"z":10.0,"heading":0.0,"holding":null,"last_action":"wait"},
     "avatar":{"x":2.5,"z":17.5,"heading":0.0},
     "next_id":6,
     "goal":{"rules":[
       {"when":[{"type":"ball_on_pad","colour":"red","symbol":"star"}],"then":{"type":"open_door","door":3}},
       {"when":[{"type":"ball_on_pad","colour":"blue","symbol":"moon"}],"then":{"type":"complete"}}]}}"#;
    let mut s = Session::new(6);
    s.load_world(room).unwrap();
    let r = s.step(None, None, MODE_TRY).unwrap();
    assert_eq!(r.goal_fired(), vec![0]);
    assert_eq!(r.opened_doors(), vec![3]);
    assert!(!r.goal_complete());
    // Recording: the red ball resting on the star pad opens the nearest door on that room's edge.
    s.start_recording();
    let r = s.step(None, None, MODE_TEACH).unwrap();
    assert_eq!(r.opened_doors(), vec![3]);
}

#[test]
fn practice_on_courses_validates_and_runs() {
    use brainlings_sim::Practice;
    let brain = fresh_brain(1);
    let course = brainlings_sim::course::generate_varied(3).to_json();
    let courses = format!("[{course}]");
    assert!(Practice::with_courses("nope", 1, &courses, "", 2).is_err());
    assert!(Practice::with_courses(&brain, 1, "{", "", 2).is_err());
    assert!(Practice::with_courses(&brain, 1, "[]", "", 2).is_err());
    // A course that breaks the world rules (an object outside the arena) is refused.
    let outside = course.replacen(r#""x":"#, r#""x":99,"old_x":"#, 1);
    assert!(Practice::with_courses(&brain, 1, &format!("[{outside}]"), "", 2).is_err());
    assert!(Practice::with_courses(&brain, 1, &courses, "!!", 2).is_err());
    let mut p = Practice::with_courses(&brain, 1, &courses, "", 2).unwrap();
    let r = p.run(8);
    assert_eq!(r.runs(), 8);
    assert_ne!(r.brain(), brain);
}

#[test]
fn trainer_can_stop_after_a_few_epochs() {
    let obs = vec![0.25_f32; OBS_SIZE * 2];
    let data = dataset_append("", &obs, &[0, 1], 0).unwrap();
    let brain = fresh_brain(2);
    let mut t = Trainer::new(1);
    let short = t.train_for(&brain, &data, 10_000.0, 3).unwrap();
    assert!(short.epochs() <= 3);
    assert!(t.train_for("nope", &data, 10.0, 3).is_err());
    assert!(t.train_for(&brain, "!!", 10.0, 3).is_err());
}

#[test]
fn training_attempts_shake_the_course_and_restore_it() {
    let course = brainlings_sim::course::generate_varied(21).to_json();
    let mut s = Session::new(3);
    s.load_world(&course).unwrap();
    let built = s.world_json();
    let mut changed = 0;
    for _ in 0..10 {
        s.begin_attempt(2);
        changed += usize::from(s.world_json() != built);
        s.begin_attempt(2); // a new attempt starts from the course as built, not the last shake
        s.end_try();
        assert_eq!(s.world_json(), built);
    }
    assert!(changed >= 8);
    s.begin_attempt(0);
    assert_eq!(
        brainlings_sim::world::World::from_json(&s.world_json())
            .unwrap()
            .objects,
        brainlings_sim::world::World::from_json(&built).unwrap().objects
    );
    s.end_try();
}

#[test]
fn demonstrating_a_new_goal_ignores_the_old_one() {
    let mut s = Session::new(8);
    s.load_world(common::FETCH_ARENA).unwrap();
    s.set_goal(
        r#"{"rules":[{"when":[{"type":"ball_on_pad","colour":"blue","symbol":"moon"}],"then":{"type":"complete"}}]}"#,
    )
    .unwrap();
    s.start_recording();
    // While demonstrating, there is no goal: any pad catches any ball.
    assert!(!s.world_json().contains("\"goal\""));
    s.stop_recording();
    assert!(s.world_json().contains("\"goal\""), "the course keeps its goal");
}

#[test]
fn check_course_reports_goal_problems_as_json() {
    // An empty field with the default goal: no red ball, no star pad.
    let empty = r#"{"objects":[],"brainling":{"x":10,"z":10,"heading":0,"holding":null,"last_action":"wait"},"avatar":{"x":3,"z":17,"heading":0},"next_id":1}"#;
    assert_eq!(
        brainlings_sim::check_course(empty).unwrap(),
        r#"[{"kind":"missing","step":0,"need":{"type":"ball","colour":"red"}},{"kind":"missing","step":0,"need":{"type":"pad","symbol":"star"}}]"#
    );
    assert!(brainlings_sim::check_course("{").is_err());
}
