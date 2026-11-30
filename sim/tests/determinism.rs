//! Same seed + same inputs ⇒ identical trajectory over 1,000 ticks (native side).

mod common;

use common::{trajectory_hash, EXPECTED_HASH};

#[test]
fn same_seed_same_trajectory() {
    let a = trajectory_hash(1234);
    assert_eq!(a, trajectory_hash(1234));
    assert_ne!(a, trajectory_hash(4321));
    assert_eq!(
        a, EXPECTED_HASH,
        "update EXPECTED_HASH (shared with the WASM test) deliberately"
    );
}
