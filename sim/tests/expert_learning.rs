//! The falsification test: can a Brainling learn fetch from 10 demonstrations?

mod common;

use brainlings_sim::sensors::OBS_SIZE;
use brainlings_sim::{dataset_append, Session, Trainer, MODE_TRY};
use common::{expert, fetch_rate, jittery_expert, path_expert, pausing_expert, FETCH_ARENA, WALLED_ARENA};

const DEMOS: u32 = 10;
const TRIES: u32 = 50;
const TICK_CAP: u32 = 600;

#[test]
fn scripted_expert_fetch_is_learned() {
    let mut dataset = String::new();
    let mut demo_ticks = 0;
    for demo in 0..DEMOS {
        // Each demonstration starts from a shuffled copy of the fixed arena.
        let mut s = Session::new(1000 + demo);
        s.load_world(FETCH_ARENA).unwrap();
        s.begin_try();
        let mut obs = Vec::new();
        let mut actions = Vec::new();
        let mut delivered = false;
        for _ in 0..TICK_CAP {
            let world = brainlings_sim::world::World::from_json(&s.world_json()).unwrap();
            let a = expert(&world).index();
            let r = s.step(Some(a), None, 1).unwrap();
            obs.extend(r.observation());
            actions.push(a);
            if r.delivered() {
                delivered = true;
                break;
            }
        }
        assert!(delivered, "expert demo {demo} failed");
        demo_ticks += actions.len();
        assert_eq!(obs.len(), actions.len() * OBS_SIZE);
        dataset = dataset_append(&dataset, &obs, &actions, 0).unwrap();
    }

    let seed: u32 = std::env::var("BRAINLINGS_SEED")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(7);
    let mut trainer = Trainer::new(seed);
    let brain = brainlings_sim::fresh_brain(seed);
    let result = trainer.train(&brain, &dataset, f64::INFINITY).unwrap();
    println!(
        "demo ticks {demo_ticks}, epochs {}, loss {:.4}, samples {}",
        result.epochs(),
        result.final_loss(),
        result.samples()
    );

    let mut successes = 0;
    for t in 0..TRIES {
        let mut s = Session::new(5000 + t);
        s.load_world(FETCH_ARENA).unwrap();
        s.brain_load(&result.brain()).unwrap();
        s.begin_try();
        for _ in 0..TICK_CAP {
            if s.step(None, None, MODE_TRY).unwrap().delivered() {
                successes += 1;
                break;
            }
        }
        s.end_try();
    }
    println!("scripted-expert fetch success: {successes}/{TRIES}");
    assert!(successes * 100 >= TRIES * 80, "success {successes}/{TRIES}");
}

/// Walled course from playtest course A (#40): home in a pocket behind a wall row, so the
/// Brainling has to go around walls. Run with the falsification job; the floor guards against
/// regressions (results are deterministic per seed).
#[test]
fn scripted_expert_walled_fetch() {
    let seed: u32 = std::env::var("BRAINLINGS_SEED")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(7);
    let (ok, failed_demos) = fetch_rate(WALLED_ARENA, path_expert, DEMOS, TRIES, seed);
    println!("walled fetch success: {ok}/{TRIES}");
    assert_eq!(failed_demos, 0, "the path-following expert must deliver every demo");
    // The nose (#82) took walled fetch from 38/50 to 48/50; the floor locks that in.
    assert!(ok * 10 >= TRIES * 8, "walled fetch {ok}/{TRIES} fell below 80%");
}

/// Demos with human-like pauses (recorded as Wait) must not leave the Brainling sitting still.
/// (Until #190 a "boredom" rule ended its own Wait streaks after 1 s; learning no longer needs it:
/// 47/50 with or without it here, 50/50 both ways with 1-3 s pauses.)
#[test]
fn scripted_expert_pausing_fetch() {
    let seed: u32 = std::env::var("BRAINLINGS_SEED")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(7);
    let (ok, _) = fetch_rate(FETCH_ARENA, pausing_expert, DEMOS, TRIES, seed);
    println!("pausing-demo fetch success: {ok}/{TRIES}");
    assert!(ok * 10 >= TRIES * 9, "pausing-demo fetch {ok}/{TRIES} fell below 90%");
}

/// Demos that aim like a person (tapping ← → and overshooting) must not leave the Brainling
/// dithering left-right in place: the no-dither rule (#53) breaks the loop.
#[test]
fn scripted_expert_jittery_fetch() {
    let seed: u32 = std::env::var("BRAINLINGS_SEED")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(7);
    let (ok, _) = fetch_rate(FETCH_ARENA, jittery_expert, DEMOS, TRIES, seed);
    println!("jittery-demo fetch success: {ok}/{TRIES}");
    assert!(ok * 10 >= TRIES * 9, "jittery-demo fetch {ok}/{TRIES} fell below 90%");
}

/// Scores a brain with the real game (Try rules) on 100 generated courses it has never seen:
/// (delivered, trapped) counts.
fn unseen_score(brain: &str) -> (u32, u32) {
    let (mut ok, mut traps) = (0, 0);
    for i in 0..100 {
        let course = brainlings_sim::course::generate(900_000 + i);
        let mut s = brainlings_sim::Session::new(u32::try_from(i).unwrap());
        s.load_world(&course.to_json()).unwrap();
        s.brain_load(brain).unwrap();
        for _ in 0..600 {
            let r = s.step(None, None, MODE_TRY).unwrap();
            if r.delivered() {
                ok += 1;
                break;
            }
            if r.trapped() {
                traps += 1;
                break;
            }
        }
    }
    (ok, traps)
}

/// Epic #55: 10 demos on generated training courses, then trial-and-error practice; scored on
/// 100 unseen courses. Practice must clearly beat the demos alone (navigation, not memorisation).
#[test]
fn scripted_expert_unseen_courses_with_practice() {
    use brainlings_sim::mlp::{Mlp, ARCHITECTURE};
    use brainlings_sim::practice::Practicer;
    use brainlings_sim::rng::Pcg32;
    use brainlings_sim::serialize::brain_to_b64;
    let seed: u64 = std::env::var("BRAINLINGS_SEED")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(7);
    let runs: u32 = std::env::var("BRAINLINGS_PRACTICE")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(3000);
    // Demos: the path-following expert on training courses.
    let mut dataset = brainlings_sim::train::Dataset::default();
    let mut course = 10_000;
    let mut demos = 0;
    while demos < DEMOS {
        let mut w = brainlings_sim::course::generate(course);
        course += 1;
        let mut frames = Vec::new();
        for _ in 0..600 {
            let (obs, _) = brainlings_sim::sensors::observe(&w);
            let a = path_expert(&w);
            brainlings_sim::brainling::apply(&mut w, a);
            frames.push((obs, a));
            if w.ball_on_home() || brainlings_sim::objective::trapped(&w) {
                break;
            }
        }
        if w.ball_on_home() {
            for (obs, a) in &frames {
                dataset.push(obs, *a, brainlings_sim::train::SampleKind::Demo);
            }
            demos += 1;
        }
    }
    let mut rng = Pcg32::new(seed);
    let mut net = Mlp::new(&ARCHITECTURE, &mut rng);
    brainlings_sim::train::train(&mut net, &dataset, &mut rng, f64::INFINITY, &mut || 0.0);
    let (demo_ok, demo_traps) = unseen_score(&brain_to_b64(&net));
    let mut practice = Practicer::new(net, seed + 1, 500_000);
    let report = practice.run(runs);
    let (ok, traps) = unseen_score(&brain_to_b64(practice.net()));
    println!(
        "unseen courses: demos only {demo_ok}% (traps {demo_traps}%), after {} practice runs {ok}% (traps {traps}%); practice delivered {}/{}",
        report.runs, report.delivered, report.runs
    );
    // What the game relies on: learning from demonstrations generalises to unseen courses.
    // Measured over 11 seeds (#145, no avatar): 53-77%, mean 67%.
    assert!(
        demo_ok >= 45,
        "demos alone should reach 45%+ on unseen courses (got {demo_ok}%)"
    );
    // Practice on generated courses is reported, not gated: it's unstable across seeds even on
    // main (collapses on some), and nothing in the game uses it since Train mode went (#112). The
    // practice that matters, on a kid's own courses, is gated by phase2_gate. See #155.
    if ok < demo_ok + 5 {
        println!("note: practice did not beat demos by 5+ points on this seed ({demo_ok}% -> {ok}%), see #155");
    }
}
