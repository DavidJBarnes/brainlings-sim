//! The IQ test is the same everywhere (#186): this fixed Brainling's report is checked natively
//! here and in WASM (`tests/wasm.rs`), so a tablet and the server agree on every IQ.

mod common;

#[test]
fn iq_of_a_fixed_brainling() {
    let got = common::iq_fingerprint();
    println!("IQ fingerprint: {got:?}");
    assert_eq!(got, (59, 17, 2, vec![6, 5, 3, 3, 0, 0, 0, 0]));
}
