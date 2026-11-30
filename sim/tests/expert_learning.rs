//! The falsification test: can a Brainling learn fetch from 10 demonstrations?

mod common;

use brainlings_sim::sensors::OBS_SIZE;
use brainlings_sim::{dataset_append, Session, Trainer, MODE_TRY};
use common::{expert, FETCH_ARENA};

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
