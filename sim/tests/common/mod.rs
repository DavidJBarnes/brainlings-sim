//! Shared helpers for integration tests.

#![allow(dead_code)]

use brainlings_sim::brainling::{wrap_angle, Action, DROP_DISTANCE, GRAB_ANGLE, GRAB_RANGE};
use brainlings_sim::world::{ObjectKind, World, PAD_HALF};
use brainlings_sim::{Session, MODE_BUILD, MODE_TEACH, MODE_TRY};

/// A fixed fetch arena: Brainling west, ball south-east, home pad north-east.
pub const FETCH_ARENA: &str = r#"{"objects":[
 {"id":1,"kind":"ball","x":10.5,"z":5.5},
 {"id":2,"kind":"home_pad","x":15.5,"z":14.5},
 {"id":3,"kind":"wall","x":3.5,"z":3.5},
 {"id":4,"kind":"spooky","x":16.5,"z":4.5}],
 "brainling":{"x":5.0,"z":10.0,"heading":0.0,"holding":null,"last_action":"wait"},
 "avatar":{"x":2.5,"z":17.5,"heading":0.0},
 "next_id":5}"#;

/// Turns toward a target angle, or returns `None` when within 10°.
fn steer(heading: f32, dx: f32, dz: f32) -> Option<Action> {
    let err = wrap_angle(libm::atan2f(dz, dx) - heading);
    if err > 10f32.to_radians() {
        Some(Action::TurnLeft)
    } else if err < -10f32.to_radians() {
        Some(Action::TurnRight)
    } else {
        None
    }
}

/// Hand-coded fetch expert: turn to ball → approach → grab → turn to home → approach → drop.
pub fn expert(world: &World) -> Action {
    let b = &world.brainling;
    let pad = world.home_pad().expect("pad");
    if b.holding.is_some() {
        let (fx, fz) = b.ahead(DROP_DISTANCE);
        if (fx - pad.x).abs() < PAD_HALF - 0.35 && (fz - pad.z).abs() < PAD_HALF - 0.35 {
            return Action::Drop;
        }
        return steer(b.heading, pad.x - b.x, pad.z - b.z).unwrap_or(Action::Forward);
    }
    let ball = world.objects.iter().find(|o| o.kind == ObjectKind::Ball).expect("ball");
    let (dx, dz) = (ball.x - b.x, ball.z - b.z);
    let dist = libm::sqrtf(dx * dx + dz * dz);
    let off = wrap_angle(libm::atan2f(dz, dx) - b.heading).abs();
    if dist <= GRAB_RANGE && off <= GRAB_ANGLE {
        return Action::Grab;
    }
    steer(b.heading, dx, dz).unwrap_or(Action::Forward)
}

/// FNV-1a over the bit patterns of a tick's state.
fn mix(hash: &mut u64, bits: u32) {
    for b in bits.to_le_bytes() {
        *hash ^= u64::from(b);
        *hash = hash.wrapping_mul(0x0100_0000_01b3);
    }
}

/// Runs the fixed 1,000-tick input script and returns the trajectory hash.
pub fn trajectory_hash(seed: u32) -> u64 {
    let mut s = Session::new(seed);
    s.load_world(FETCH_ARENA).unwrap();
    let mut hash = 0xcbf2_9ce4_8422_2325_u64;
    for tick in 0u32..1000 {
        let (b, a, mode) = match tick {
            0..=299 => (
                Some(u8::try_from(tick % 7 % 6).unwrap()),
                Some(u8::try_from(tick % 3).unwrap()),
                MODE_TEACH,
            ),
            300 => {
                s.begin_try();
                (None, None, MODE_TRY)
            }
            301..=699 => (if tick % 50 == 0 { Some(1) } else { None }, None, MODE_TRY),
            700 => {
                s.end_try();
                (None, Some(0), MODE_BUILD)
            }
            _ => (None, Some(u8::try_from(tick % 2).unwrap()), MODE_BUILD),
        };
        let r = s.step(b, a, mode).unwrap();
        for v in [
            r.brainling_x(),
            r.brainling_z(),
            r.brainling_heading(),
            r.avatar_x(),
            r.avatar_z(),
            r.avatar_heading(),
        ] {
            mix(&mut hash, v.to_bits());
        }
        for v in r.balls().iter().chain(&r.saliency()) {
            mix(&mut hash, v.to_bits());
        }
        mix(&mut hash, u32::from(r.action()));
    }
    hash
}

/// The trajectory hash shared by the native and WASM determinism tests.
pub const EXPECTED_HASH: u64 = 0x1078_9d70_a28e_de41;
