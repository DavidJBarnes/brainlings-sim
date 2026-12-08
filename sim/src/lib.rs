//! Brainlings simulation core.
//!
//! This file holds only the `wasm-bindgen` API surface; all logic lives in
//! the modules below. Everything is deterministic: same seed and same inputs
//! give the same trajectory on native and on WASM.

#![deny(missing_docs)]

pub mod avatar;
pub mod brainling;
pub mod check;
pub mod course;
pub mod goal;
pub mod iq;
pub mod mlp;
pub mod objective;
pub mod policy;
pub mod practice;
pub mod race;
pub mod recorder;
pub mod rng;
pub mod saliency;
pub mod sensors;
pub mod serialize;
pub mod shake;
pub mod train;
pub mod world;

use wasm_bindgen::prelude::wasm_bindgen;

use crate::brainling::Action;
use crate::mlp::{Mlp, ARCHITECTURE};
use crate::rng::Pcg32;
use crate::sensors::{NUM_RAYS, OBS_SIZE};
use crate::train::SampleKind;
use crate::world::{EditOp, ObjectKind, World};

/// Mode code for Build.
pub const MODE_BUILD: u8 = 0;
/// Mode code for Teach.
pub const MODE_TEACH: u8 = 1;
/// Mode code for Try.
pub const MODE_TRY: u8 = 2;
pub use policy::TEMPERATURE;

/// Parses an optional action index.
fn parse_action(index: Option<u8>) -> Result<Option<Action>, String> {
    index
        .map(|i| Action::from_index(i).ok_or_else(|| format!("invalid action {i}")))
        .transpose()
}

/// The result of one simulation tick.
#[allow(clippy::struct_excessive_bools)] // A flat transfer object for JS; each flag is an independent event.
#[wasm_bindgen]
#[derive(Clone, Debug)]
pub struct TickResult {
    /// Brainling pose after the tick: x, z, heading.
    brainling: [f32; 3],
    /// Avatar pose after the tick: x, z, heading.
    avatar: [f32; 3],
    /// Ball ids.
    ball_ids: Vec<u32>,
    /// Ball positions as flat x, z pairs.
    balls: Vec<f32>,
    /// Held ball id, if any.
    holding: Option<u32>,
    /// Executed Brainling action index.
    action: u8,
    /// True when the network chose the action.
    policy: bool,
    /// A ball was grabbed this tick.
    grabbed: bool,
    /// A ball was dropped this tick.
    dropped: bool,
    /// A loose ball rests on the home pad.
    delivered: bool,
    /// The Brainling is touching a trap (spooky block).
    trapped: bool,
    /// Indices of the goal rules that fired this tick.
    goal_fired: Vec<u32>,
    /// How many goal rules have fired so far.
    goal_progress: u32,
    /// Every goal rule has fired: the course is complete.
    goal_complete: bool,
    /// Doors that opened this tick.
    opened_doors: Vec<u32>,
    /// Per-ray saliency (Try mode; zeros otherwise).
    saliency: Vec<f32>,
    /// Nose saliency, on the same scale as `saliency`.
    sense_saliency: Vec<f32>,
    /// Where the nose points after the tick (x, z), or empty when nothing is wanted.
    nose: Vec<f32>,
    /// Per-ray hit distance.
    ray_distances: Vec<f32>,
    /// Observation seen before acting (for recording).
    observation: Vec<f32>,
}

#[wasm_bindgen]
impl TickResult {
    /// Brainling x.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn brainling_x(&self) -> f32 {
        self.brainling[0]
    }
    /// Brainling z.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn brainling_z(&self) -> f32 {
        self.brainling[1]
    }
    /// Brainling heading in radians.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn brainling_heading(&self) -> f32 {
        self.brainling[2]
    }
    /// Avatar x.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn avatar_x(&self) -> f32 {
        self.avatar[0]
    }
    /// Avatar z.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn avatar_z(&self) -> f32 {
        self.avatar[1]
    }
    /// Avatar heading in radians.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn avatar_heading(&self) -> f32 {
        self.avatar[2]
    }
    /// Ball ids, parallel to `balls`.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn ball_ids(&self) -> Vec<u32> {
        self.ball_ids.clone()
    }
    /// Ball positions as flat x, z pairs.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn balls(&self) -> Vec<f32> {
        self.balls.clone()
    }
    /// Held ball id, if any.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn holding(&self) -> Option<u32> {
        self.holding
    }
    /// Executed Brainling action index.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn action(&self) -> u8 {
        self.action
    }
    /// True when the network chose the action.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn policy(&self) -> bool {
        self.policy
    }
    /// A ball was grabbed this tick.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn grabbed(&self) -> bool {
        self.grabbed
    }
    /// A ball was dropped this tick.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn dropped(&self) -> bool {
        self.dropped
    }
    /// A loose ball rests on the home pad.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn delivered(&self) -> bool {
        self.delivered
    }
    /// The Brainling is touching a trap (spooky block).
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn trapped(&self) -> bool {
        self.trapped
    }

    /// Indices of the goal rules that fired this tick.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn goal_fired(&self) -> Vec<u32> {
        self.goal_fired.clone()
    }

    /// How many goal rules have fired so far.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn goal_progress(&self) -> u32 {
        self.goal_progress
    }

    /// True once every goal rule has fired.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn goal_complete(&self) -> bool {
        self.goal_complete
    }

    /// Doors that opened this tick.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn opened_doors(&self) -> Vec<u32> {
        self.opened_doors.clone()
    }
    /// Nose saliency in `[0, 1]`, on the same scale as the rays.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn sense_saliency(&self) -> Vec<f32> {
        self.sense_saliency.clone()
    }

    /// Where the nose points (x, z): the nearest thing the current goal step needs; empty when
    /// nothing is wanted.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn nose(&self) -> Vec<f32> {
        self.nose.clone()
    }
    /// Per-ray saliency in `[0, 1]`.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn saliency(&self) -> Vec<f32> {
        self.saliency.clone()
    }
    /// Per-ray hit distances.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn ray_distances(&self) -> Vec<f32> {
        self.ray_distances.clone()
    }
    /// The observation seen before acting ([`sensors::OBS_SIZE`] floats).
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn observation(&self) -> Vec<f32> {
        self.observation.clone()
    }
}

/// A live simulation: world, brain and the seeded RNG for shuffles and policy sampling.
#[wasm_bindgen]
#[derive(Clone, Debug)]
pub struct Session {
    /// Current world.
    world: World,
    /// Active brain.
    brain: Mlp,
    /// Session RNG.
    rng: Pcg32,
    /// World before the current Try's shuffle.
    before_try: Option<World>,
    /// Goal recorder and the course as built, while the kid demonstrates a goal.
    recording: Option<(recorder::Recorder, World)>,
    /// Consecutive Waits the Brainling chose on its own (for the boredom rule).
    wait_streak: u32,
    /// Consecutive left/right alternations of the Brainling's own turns (for the no-dither rule).
    flips: u32,
    /// Its own turns the same way in a row (for the dizzy rule, #224).
    spin: u32,
}

#[wasm_bindgen]
impl Session {
    /// Creates a session with the default world and a fresh brain.
    #[wasm_bindgen(constructor)]
    #[must_use]
    pub fn new(seed: u32) -> Session {
        let mut rng = Pcg32::new(u64::from(seed));
        let brain = Mlp::new(&ARCHITECTURE, &mut rng);
        Session {
            world: World::default(),
            brain,
            rng,
            before_try: None,
            recording: None,
            wait_streak: 0,
            flips: 0,
            spin: 0,
        }
    }

    /// Replaces the world from JSON.
    ///
    /// # Errors
    /// Returns a message when the JSON is invalid.
    pub fn load_world(&mut self, json: &str) -> Result<(), String> {
        self.world = World::from_json(json)?;
        Ok(())
    }

    /// Serializes the world to JSON.
    #[must_use]
    pub fn world_json(&self) -> String {
        self.world.to_json()
    }

    /// The course's goal as JSON (the default fetch goal when none is set).
    #[must_use]
    pub fn goal_json(&self) -> String {
        serde_json::to_string(&self.world.goal_or_default()).unwrap_or_default()
    }

    /// Sets the course's goal from JSON and starts it over.
    ///
    /// # Errors
    /// Returns a message when the JSON is malformed or the goal doesn't fit this course.
    pub fn set_goal(&mut self, json: &str) -> Result<(), String> {
        let goal: goal::Goal = serde_json::from_str(json).map_err(|e| format!("invalid goal: {e}"))?;
        goal.validate(&self.world)?;
        self.world.goal = Some(goal);
        self.world.reset_goal();
        Ok(())
    }

    /// Starts recording a goal: the kid now demonstrates it in Teach mode.
    pub fn start_recording(&mut self) {
        self.world.reset_goal();
        self.recording = Some((recorder::Recorder::new(), self.world.clone()));
        // While demonstrating there is no goal yet: every pad catches every ball (the course and
        // its old goal come back when recording stops).
        self.world.goal = None;
    }

    /// True while a goal is being recorded.
    #[must_use]
    pub fn recording(&self) -> bool {
        self.recording.is_some()
    }

    /// Stops recording, puts the course back as it was built, and returns the proposed goal as
    /// JSON, or an empty string when the demonstration achieved nothing.
    pub fn stop_recording(&mut self) -> String {
        let Some((recorder, built)) = self.recording.take() else {
            return String::new();
        };
        self.world = built;
        recorder
            .proposal()
            .map_or_else(String::new, |g| serde_json::to_string(&g).unwrap_or_default())
    }

    /// Starts the goal over: no rules fired, every door closed.
    pub fn reset_goal(&mut self) {
        self.world.reset_goal();
    }

    /// Applies a Build edit given as JSON.
    ///
    /// # Errors
    /// Returns a message when the op is malformed or not allowed.
    pub fn edit_world(&mut self, op_json: &str) -> Result<(), String> {
        let op: EditOp = serde_json::from_str(op_json).map_err(|e| format!("invalid edit: {e}"))?;
        self.world.edit(&op)
    }

    /// Advances one tick. `mode` is 0 Build, 1 Teach, 2 Try. In Try mode a
    /// missing Brainling action lets the network act; otherwise it means `Wait`.
    ///
    /// # Errors
    /// Returns a message for an unknown mode or action index.
    pub fn step(
        &mut self,
        brainling_action: Option<u8>,
        avatar_action: Option<u8>,
        mode: u8,
    ) -> Result<TickResult, String> {
        if mode > MODE_TRY {
            return Err(format!("invalid mode {mode}"));
        }
        let kid = parse_action(brainling_action)?;
        let avatar_act = parse_action(avatar_action)?;
        let (obs, hits) = sensors::observe(&self.world);
        let (action, policy) = match kid {
            Some(a) => (a, false),
            None if mode == MODE_TRY => {
                let mut banned = Vec::new();
                if self.wait_streak >= crate::policy::BOREDOM_TICKS {
                    banned.push(Action::Wait);
                }
                if self.flips >= crate::policy::DITHER_FLIPS {
                    banned.extend(crate::policy::opposite_turn(self.world.brainling.last_action));
                }
                if self.spin >= crate::policy::DIZZY_TURNS {
                    banned.push(self.world.brainling.last_action);
                }
                (crate::policy::sample(&self.brain, &obs, &mut self.rng, &banned), true)
            }
            None => (Action::Wait, false),
        };
        self.wait_streak = if policy && action == Action::Wait {
            self.wait_streak + 1
        } else {
            0
        };
        let turning = matches!(action, Action::TurnLeft | Action::TurnRight);
        self.spin = match (policy && turning, action == self.world.brainling.last_action) {
            (true, true) => self.spin + 1,
            (true, false) => 1,
            (false, _) => 0,
        };
        let undoes_last = crate::policy::opposite_turn(self.world.brainling.last_action) == Some(action);
        self.flips = match (policy, action) {
            (true, _) if undoes_last => self.flips + 1,
            (true, Action::TurnLeft | Action::TurnRight) => self.flips,
            _ => 0,
        };
        let influence = if mode == MODE_TRY {
            saliency::influence(&self.brain, &obs, usize::from(action.index()))
        } else {
            saliency::Influence {
                rays: [0.0; NUM_RAYS],
                senses: [0.0; sensors::SENSES],
            }
        };
        let outcome = brainling::apply(&mut self.world, action);
        if let Some(a) = avatar_act {
            avatar::apply(&mut self.world, a);
        }
        // Goals advance while someone is playing, never while the kid is building. While the kid
        // demonstrates a goal, the recorder watches instead (there is no goal yet).
        let mut opened_doors = Vec::new();
        let fired = match &mut self.recording {
            _ if mode == MODE_BUILD => Vec::new(),
            Some((recorder, _)) => {
                opened_doors.extend(recorder.observe(&mut self.world));
                Vec::new()
            }
            None => goal::advance(&mut self.world),
        };
        let rules = self.world.goal_or_default().rules;
        opened_doors.extend(fired.iter().filter_map(|&i| match rules.get(i).map(|r| r.then) {
            Some(goal::Effect::OpenDoor { door }) => Some(door),
            _ => None,
        }));
        let w = &self.world;
        let balls: Vec<&world::Object> = w.objects.iter().filter(|o| o.kind == ObjectKind::Ball).collect();
        Ok(TickResult {
            brainling: [w.brainling.x, w.brainling.z, w.brainling.heading],
            avatar: [w.avatar.x, w.avatar.z, w.avatar.heading],
            ball_ids: balls.iter().map(|o| o.id).collect(),
            balls: balls.iter().flat_map(|o| [o.x, o.z]).collect(),
            holding: w.brainling.holding,
            action: action.index(),
            policy,
            grabbed: outcome.grabbed,
            dropped: outcome.dropped,
            delivered: w.ball_on_home(),
            trapped: objective::trapped(w),
            goal_fired: fired.iter().map(|&i| u32::try_from(i).unwrap_or(u32::MAX)).collect(),
            goal_progress: u32::try_from(w.progress).unwrap_or(u32::MAX),
            goal_complete: w.complete(),
            opened_doors,
            saliency: influence.rays.to_vec(),
            sense_saliency: influence.senses.to_vec(),
            nose: sensors::nose_target(w, &goal::wanted(w)).map_or_else(Vec::new, |(x, z)| vec![x, z]),
            ray_distances: hits.iter().map(|h| h.distance).collect(),
            observation: obs.to_vec(),
        })
    }

    /// Starts a Try: remembers the world, shuffles it and resets `last_action`.
    pub fn begin_try(&mut self) {
        if self.before_try.is_none() {
            self.before_try = Some(self.world.clone());
        }
        self.world.brainling.last_action = Action::Wait;
        self.wait_streak = 0;
        self.flips = 0;
        self.spin = 0;
        self.world.shuffle(&mut self.rng);
    }

    /// Starts a training attempt: like [`Session::begin_try`], but the course is shaken up the
    /// way training shakes it (`shake`: 0 none, 1 jitter, 2 mirrored or rotated and jittered), so
    /// the kid watches the same variety the Brainling practises on. [`Session::end_try`] restores it.
    pub fn begin_attempt(&mut self, shake: u8) {
        let course = self.before_try.get_or_insert_with(|| self.world.clone()).clone();
        self.world = shake::shake_up(&course, shake::Shake::from_level(shake), &mut self.rng);
        self.world.brainling.last_action = Action::Wait;
        self.wait_streak = 0;
        self.flips = 0;
        self.spin = 0;
    }

    /// Ends a Try and restores the pre-shuffle world.
    pub fn end_try(&mut self) {
        if let Some(w) = self.before_try.take() {
            self.world = w;
        }
    }

    /// Loads a brain from base64.
    ///
    /// # Errors
    /// Returns a message when the brain cannot be decoded.
    pub fn brain_load(&mut self, b64: &str) -> Result<(), String> {
        self.brain = serialize::brain_from_b64(b64, &ARCHITECTURE).map_err(|e| e.to_string())?;
        Ok(())
    }

    /// Returns the active brain as base64.
    #[must_use]
    pub fn brain_b64(&self) -> String {
        serialize::brain_to_b64(&self.brain)
    }
}

/// The result of a training run.
#[wasm_bindgen]
#[derive(Clone, Debug)]
pub struct TrainResult {
    /// Final weighted loss.
    final_loss: f32,
    /// Epochs run.
    epochs: u32,
    /// Dataset size.
    samples: u32,
    /// The trained brain as base64.
    brain: String,
}

#[wasm_bindgen]
impl TrainResult {
    /// Final weighted loss.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn final_loss(&self) -> f32 {
        self.final_loss
    }
    /// Epochs run.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn epochs(&self) -> u32 {
        self.epochs
    }
    /// Dataset size.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn samples(&self) -> u32 {
        self.samples
    }
    /// The trained brain as base64.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn brain(&self) -> String {
        self.brain.clone()
    }
}

/// Trains brains; runs inside the Web Worker.
#[wasm_bindgen]
#[derive(Clone, Debug)]
pub struct Trainer {
    /// Minibatch shuffling RNG.
    rng: Pcg32,
}

/// Milliseconds from the host clock (supplied to the training loop, never read by it).
#[cfg(target_arch = "wasm32")]
fn now_ms() -> f64 {
    js_sys::Date::now()
}

/// Milliseconds from the host clock (supplied to the training loop, never read by it).
#[cfg(not(target_arch = "wasm32"))]
fn now_ms() -> f64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0.0, |d| d.as_secs_f64() * 1000.0)
}

#[wasm_bindgen]
impl Trainer {
    /// Creates a trainer with a seeded RNG.
    #[wasm_bindgen(constructor)]
    #[must_use]
    pub fn new(seed: u32) -> Trainer {
        Trainer {
            rng: Pcg32::new(u64::from(seed)),
        }
    }

    /// Trains `brain_b64` on `dataset_b64` within `budget_ms` and returns the result.
    ///
    /// # Errors
    /// Returns a message when the brain or dataset cannot be decoded.
    pub fn train(&mut self, brain_b64: &str, dataset_b64: &str, budget_ms: f64) -> Result<TrainResult, String> {
        self.train_for(brain_b64, dataset_b64, budget_ms, train::MAX_EPOCHS)
    }

    /// Like [`Trainer::train`], stopping after at most `max_epochs` epochs (a short fine-tune for
    /// a Brainling that has practised, so a lesson adds to practice instead of erasing it).
    ///
    /// # Errors
    /// Returns a message when the brain or dataset cannot be decoded.
    pub fn train_for(
        &mut self,
        brain_b64: &str,
        dataset_b64: &str,
        budget_ms: f64,
        max_epochs: u32,
    ) -> Result<TrainResult, String> {
        let mut net = serialize::brain_from_b64(brain_b64, &ARCHITECTURE).map_err(|e| e.to_string())?;
        let data = serialize::dataset_from_b64(dataset_b64, OBS_SIZE).map_err(|e| e.to_string())?;
        let report = train::train_for(&mut net, &data, &mut self.rng, max_epochs, budget_ms, &mut now_ms);
        Ok(TrainResult {
            final_loss: report.final_loss,
            epochs: report.epochs,
            samples: u32::try_from(report.samples).unwrap_or(u32::MAX),
            brain: serialize::brain_to_b64(&net),
        })
    }
}

/// Returns a freshly initialized brain as base64.
#[wasm_bindgen]
#[must_use]
pub fn fresh_brain(seed: u32) -> String {
    serialize::brain_to_b64(&Mlp::new(&ARCHITECTURE, &mut Pcg32::new(u64::from(seed))))
}

/// Appends recorded frames to a dataset. `observations` holds 237 floats per
/// frame, `actions` one index per frame, and `kind` is 0 Teach, 1 correction,
/// 2 Good job. Applies the weighting rules and the 20,000-sample cap.
///
/// # Errors
/// Returns a message for a bad dataset, kind, action or length mismatch.
#[wasm_bindgen]
pub fn dataset_append(dataset_b64: &str, observations: &[f32], actions: &[u8], kind: u8) -> Result<String, String> {
    let mut data = serialize::dataset_from_b64(dataset_b64, OBS_SIZE).map_err(|e| e.to_string())?;
    let kind = SampleKind::from_index(kind).ok_or_else(|| format!("invalid sample kind {kind}"))?;
    if observations.len() != actions.len() * OBS_SIZE {
        return Err("observations and actions lengths differ".into());
    }
    for (obs, &a) in observations.chunks(OBS_SIZE).zip(actions) {
        let action = Action::from_index(a).ok_or_else(|| format!("invalid action {a}"))?;
        data.push(obs, action, kind);
    }
    Ok(serialize::dataset_to_b64(&data, OBS_SIZE))
}

/// Checks a course (world JSON) for goal problems: a JSON list of [`check::Warning`]s, empty when
/// all is well.
///
/// # Errors
/// Returns a message when the world JSON is invalid.
#[wasm_bindgen]
pub fn check_course(world_json: &str) -> Result<String, String> {
    let world = World::from_json(world_json)?;
    // A list of plain structs always serializes.
    Ok(serde_json::to_string(&check::check(&world)).unwrap_or_default())
}

/// Returns the number of samples in a dataset.
///
/// # Errors
/// Returns a message when the dataset cannot be decoded.
#[wasm_bindgen]
pub fn dataset_len(dataset_b64: &str) -> Result<u32, String> {
    let data = serialize::dataset_from_b64(dataset_b64, OBS_SIZE).map_err(|e| e.to_string())?;
    Ok(u32::try_from(data.len()).unwrap_or(u32::MAX))
}

/// The result of a practice chunk.
#[wasm_bindgen]
#[derive(Clone, Debug)]
pub struct PracticeResult {
    /// Runs completed.
    runs: u32,
    /// Runs that completed the course's goal.
    delivered: u32,
    /// Runs that touched a ghost at least once.
    trapped: u32,
    /// Goal rules fired, over all runs.
    steps: u32,
    /// The brain after practice, as base64.
    brain: String,
}

#[wasm_bindgen]
impl PracticeResult {
    /// Runs completed.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn runs(&self) -> u32 {
        self.runs
    }
    /// Runs that completed the course's goal.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn delivered(&self) -> u32 {
        self.delivered
    }
    /// Runs that touched a ghost at least once.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn trapped(&self) -> u32 {
        self.trapped
    }
    /// Goal rules fired, over all runs.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn steps(&self) -> u32 {
        self.steps
    }
    /// The brain after practice, as base64.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn brain(&self) -> String {
        self.brain.clone()
    }
}

/// A Brainling practising on generated courses, scored by their goals (runs in the Web Worker).
#[wasm_bindgen]
#[derive(Clone, Debug)]
pub struct Practice {
    /// The practice state.
    inner: practice::Practicer,
}

#[wasm_bindgen]
impl Practice {
    /// Starts practising from a brain, sampling with `seed`, on courses numbered from `course_start`.
    ///
    /// # Errors
    /// Returns a message when the brain cannot be decoded.
    #[wasm_bindgen(constructor)]
    pub fn new(brain_b64: &str, seed: u32, course_start: u32) -> Result<Practice, String> {
        let net = serialize::brain_from_b64(brain_b64, &ARCHITECTURE).map_err(|e| e.to_string())?;
        Ok(Practice {
            inner: practice::Practicer::new(net, u64::from(seed), u64::from(course_start)),
        })
    }

    /// Starts practising on the kid's courses: `courses_json` is a JSON array of worlds (the
    /// chosen course first, then earlier ones), `dataset_b64` the Brainling's lessons, and
    /// `shake` the shake-up level (0 none, 1 jitter, 2 full).
    ///
    /// # Errors
    /// Returns a message when the brain, a course, or the lessons cannot be decoded, or there
    /// are no courses.
    pub fn with_courses(
        brain_b64: &str,
        seed: u32,
        courses_json: &str,
        dataset_b64: &str,
        shake: u8,
    ) -> Result<Practice, String> {
        let net = serialize::brain_from_b64(brain_b64, &ARCHITECTURE).map_err(|e| e.to_string())?;
        let courses: Vec<World> = serde_json::from_str(courses_json).map_err(|e| format!("invalid courses: {e}"))?;
        for c in &courses {
            c.validate()?;
        }
        let lessons = serialize::dataset_from_b64(dataset_b64, OBS_SIZE).map_err(|e| e.to_string())?;
        let inner =
            practice::Practicer::with_courses(net, u64::from(seed), courses, shake::Shake::from_level(shake), lessons)
                .ok_or("no courses to practise on")?;
        Ok(Practice { inner })
    }

    /// Practises `runs` runs (whole batches of 8) and returns how they went and the new brain.
    pub fn run(&mut self, runs: u32) -> PracticeResult {
        let r = self.inner.run(runs);
        PracticeResult {
            runs: r.runs,
            delivered: r.delivered,
            trapped: r.trapped,
            steps: r.steps,
            brain: serialize::brain_to_b64(self.inner.net()),
        }
    }
}
