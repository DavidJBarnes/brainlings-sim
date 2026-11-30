//! Seeded PCG32 random number generator.
//!
//! Every random decision inside the simulation (initial weights, shuffles,
//! policy sampling, minibatch order) draws from this generator so that the
//! same seed always yields the same result on native and on WASM.

use std::f32::consts::TAU;

/// Default PCG32 stream selector.
const DEFAULT_STREAM: u64 = 0xda3e_39cb_94b9_5bdb;
/// PCG32 LCG multiplier.
const MULTIPLIER: u64 = 6_364_136_223_846_793_005;

/// A PCG32 (XSH-RR) generator with 64-bit state.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Pcg32 {
    /// Internal LCG state.
    state: u64,
    /// Stream increment (always odd).
    inc: u64,
}

impl Pcg32 {
    /// Creates a generator from a seed on the default stream.
    #[must_use]
    pub fn new(seed: u64) -> Self {
        Self::with_stream(seed, DEFAULT_STREAM)
    }

    /// Creates a generator from a seed and an explicit stream selector.
    #[must_use]
    pub fn with_stream(seed: u64, stream: u64) -> Self {
        let mut rng = Self {
            state: 0,
            inc: (stream << 1) | 1,
        };
        rng.next_u32();
        rng.state = rng.state.wrapping_add(seed);
        rng.next_u32();
        rng
    }

    /// Returns the next uniformly distributed `u32`.
    #[allow(clippy::cast_possible_truncation)] // PCG output permutation truncates by design.
    pub fn next_u32(&mut self) -> u32 {
        let old = self.state;
        self.state = old.wrapping_mul(MULTIPLIER).wrapping_add(self.inc);
        let xorshifted = (((old >> 18) ^ old) >> 27) as u32;
        let rot = (old >> 59) as u32;
        xorshifted.rotate_right(rot)
    }

    /// Returns a uniform `f32` in `[0, 1)` with 24 bits of precision.
    #[allow(clippy::cast_precision_loss)] // A 24-bit integer is exact in f32.
    pub fn next_f32(&mut self) -> f32 {
        (self.next_u32() >> 8) as f32 / 16_777_216.0
    }

    /// Returns a uniform `f32` in `[lo, hi)`.
    pub fn range(&mut self, lo: f32, hi: f32) -> f32 {
        lo + (hi - lo) * self.next_f32()
    }

    /// Returns a uniform integer in `[0, n)` without modulo bias. `n` must be non-zero.
    pub fn below(&mut self, n: u32) -> u32 {
        let threshold = n.wrapping_neg() % n;
        loop {
            let r = self.next_u32();
            if r >= threshold {
                return r % n;
            }
        }
    }

    /// Returns a standard normal sample (Box–Muller).
    pub fn normal(&mut self) -> f32 {
        let u1 = 1.0 - self.next_f32();
        let u2 = self.next_f32();
        libm::sqrtf(-2.0 * libm::logf(u1)) * libm::cosf(TAU * u2)
    }

    /// Shuffles a slice in place (Fisher–Yates).
    pub fn shuffle<T>(&mut self, items: &mut [T]) {
        for i in (1..items.len()).rev() {
            let bound = u32::try_from(i + 1).unwrap_or(u32::MAX);
            let j = self.below(bound) as usize;
            items.swap(i, j);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn known_sequence_is_stable() {
        let mut a = Pcg32::new(42);
        let mut b = Pcg32::new(42);
        let xs: Vec<u32> = (0..8).map(|_| a.next_u32()).collect();
        let ys: Vec<u32> = (0..8).map(|_| b.next_u32()).collect();
        assert_eq!(xs, ys);
        assert_ne!(Pcg32::new(1).next_u32(), Pcg32::new(2).next_u32());
        assert_ne!(Pcg32::with_stream(1, 3).next_u32(), Pcg32::with_stream(1, 5).next_u32());
    }

    #[test]
    fn floats_are_in_range() {
        let mut r = Pcg32::new(7);
        for _ in 0..10_000 {
            let f = r.next_f32();
            assert!((0.0..1.0).contains(&f));
            let g = r.range(-1.5, 1.5);
            assert!((-1.5..1.5).contains(&g));
        }
    }

    #[test]
    fn below_is_bounded_and_covers() {
        let mut r = Pcg32::new(9);
        let mut seen = [false; 7];
        for _ in 0..1_000 {
            let v = r.below(7) as usize;
            seen[v] = true;
        }
        assert!(seen.iter().all(|s| *s));
        // Large bound exercises the rejection path.
        for _ in 0..1_000 {
            assert!(r.below(0x8000_0001) < 0x8000_0001);
        }
    }

    #[test]
    fn normal_has_plausible_moments() {
        let mut r = Pcg32::new(3);
        let n = 20_000;
        let samples: Vec<f32> = (0..n).map(|_| r.normal()).collect();
        #[allow(clippy::cast_precision_loss)]
        let mean = samples.iter().sum::<f32>() / n as f32;
        #[allow(clippy::cast_precision_loss)]
        let var = samples.iter().map(|x| (x - mean) * (x - mean)).sum::<f32>() / n as f32;
        assert!(mean.abs() < 0.05);
        assert!((var - 1.0).abs() < 0.05);
    }

    #[test]
    fn shuffle_is_permutation() {
        let mut r = Pcg32::new(11);
        let mut v: Vec<u32> = (0..50).collect();
        r.shuffle(&mut v);
        let mut sorted = v.clone();
        sorted.sort_unstable();
        assert_eq!(sorted, (0..50).collect::<Vec<_>>());
        assert_ne!(v, sorted);
        let mut empty: Vec<u32> = Vec::new();
        r.shuffle(&mut empty);
        assert_eq!(empty.len(), 0);
    }
}
