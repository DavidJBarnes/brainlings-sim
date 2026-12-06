//! Determinism on WASM: the trajectory hash must equal the native one.

#![cfg(target_arch = "wasm32")]

mod common;

use common::{race_hash, trajectory_hash, EXPECTED_HASH, RACE_HASH};
use wasm_bindgen_test::wasm_bindgen_test;

#[wasm_bindgen_test]
fn wasm_trajectory_matches_native() {
    assert_eq!(trajectory_hash(1234), EXPECTED_HASH);
}

#[wasm_bindgen_test]
fn wasm_race_matches_native() {
    assert_eq!(race_hash(1234), RACE_HASH);
}
