//! Brain and dataset (de)serialization: little-endian binary wrapped in base64.

use base64::engine::general_purpose::STANDARD;
use base64::Engine;

use crate::brainling::NUM_ACTIONS;
use crate::mlp::{param_count, Mlp};
use crate::train::{Dataset, Sample};

/// Current brain format version.
pub const BRAIN_VERSION: u32 = 1;
/// Current dataset format version.
pub const DATASET_VERSION: u32 = 1;

/// Errors produced while decoding brains or datasets.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum FormatError {
    /// The text is not valid base64.
    Base64,
    /// The payload ends early.
    Truncated,
    /// The version field is not one this build understands.
    UnknownVersion(u32),
    /// The architecture header is malformed or does not match the expected one.
    BadShape,
    /// Extra bytes follow a complete payload.
    TrailingBytes,
    /// A sample's action index is out of range.
    InvalidAction(u8),
}

impl std::fmt::Display for FormatError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            FormatError::Base64 => write!(f, "invalid base64"),
            FormatError::Truncated => write!(f, "payload is truncated"),
            FormatError::UnknownVersion(v) => write!(f, "unknown format version {v}"),
            FormatError::BadShape => write!(f, "unexpected network or observation shape"),
            FormatError::TrailingBytes => write!(f, "unexpected trailing bytes"),
            FormatError::InvalidAction(a) => write!(f, "invalid action index {a}"),
        }
    }
}

impl std::error::Error for FormatError {}

/// Sequential little-endian reader.
struct Reader<'a> {
    /// Remaining bytes.
    bytes: &'a [u8],
}

impl Reader<'_> {
    /// Takes `n` bytes.
    fn take(&mut self, n: usize) -> Result<&[u8], FormatError> {
        if self.bytes.len() < n {
            return Err(FormatError::Truncated);
        }
        let (head, tail) = self.bytes.split_at(n);
        self.bytes = tail;
        Ok(head)
    }

    /// Reads a `u32`.
    fn u32(&mut self) -> Result<u32, FormatError> {
        let b = self.take(4)?;
        Ok(u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
    }

    /// Reads an `f32`.
    fn f32(&mut self) -> Result<f32, FormatError> {
        let b = self.take(4)?;
        Ok(f32::from_le_bytes([b[0], b[1], b[2], b[3]]))
    }

    /// Reads a `u8`.
    fn u8(&mut self) -> Result<u8, FormatError> {
        Ok(self.take(1)?[0])
    }

    /// Fails when bytes remain.
    fn finish(&self) -> Result<(), FormatError> {
        if self.bytes.is_empty() {
            Ok(())
        } else {
            Err(FormatError::TrailingBytes)
        }
    }
}

/// Converts a length to `u32` (all lengths here are far below 2^32).
fn len_u32(n: usize) -> u32 {
    u32::try_from(n).unwrap_or(u32::MAX)
}

/// Decodes base64 text.
fn decode(b64: &str) -> Result<Vec<u8>, FormatError> {
    STANDARD.decode(b64).map_err(|_| FormatError::Base64)
}

/// Encodes a brain: version, layer count, layer sizes, then weights as LE `f32`.
#[must_use]
pub fn brain_to_b64(net: &Mlp) -> String {
    let mut out = Vec::with_capacity(12 + net.params().len() * 4);
    out.extend_from_slice(&BRAIN_VERSION.to_le_bytes());
    out.extend_from_slice(&len_u32(net.sizes().len()).to_le_bytes());
    for &s in net.sizes() {
        out.extend_from_slice(&len_u32(s).to_le_bytes());
    }
    for p in net.params() {
        out.extend_from_slice(&p.to_le_bytes());
    }
    STANDARD.encode(out)
}

/// Decodes a brain and checks it matches `expected` layer sizes.
///
/// # Errors
/// Returns a [`FormatError`] for bad base64, unknown versions, wrong shapes or truncation.
pub fn brain_from_b64(b64: &str, expected: &[usize]) -> Result<Mlp, FormatError> {
    let bytes = decode(b64)?;
    let mut r = Reader { bytes: &bytes };
    let version = r.u32()?;
    if version != BRAIN_VERSION {
        return Err(FormatError::UnknownVersion(version));
    }
    let layers = r.u32()? as usize;
    if layers != expected.len() {
        return Err(FormatError::BadShape);
    }
    for &e in expected {
        if r.u32()? as usize != e {
            return Err(FormatError::BadShape);
        }
    }
    let params = (0..param_count(expected))
        .map(|_| r.f32())
        .collect::<Result<Vec<_>, _>>()?;
    r.finish()?;
    Mlp::from_params(expected, params).ok_or(FormatError::BadShape)
}

/// Encodes a dataset: version, observation size, count, then per sample
/// observation (`f32` × size), action (`u8`) and weight (`f32`).
#[must_use]
pub fn dataset_to_b64(data: &Dataset, obs_size: usize) -> String {
    let mut out = Vec::with_capacity(12 + data.len() * (obs_size * 4 + 5));
    out.extend_from_slice(&DATASET_VERSION.to_le_bytes());
    out.extend_from_slice(&len_u32(obs_size).to_le_bytes());
    out.extend_from_slice(&len_u32(data.len()).to_le_bytes());
    for s in &data.samples {
        for v in &s.obs {
            out.extend_from_slice(&v.to_le_bytes());
        }
        out.push(s.action);
        out.extend_from_slice(&s.weight.to_le_bytes());
    }
    STANDARD.encode(out)
}

/// Decodes a dataset whose observations must have `obs_size` floats. Empty text is an empty dataset.
///
/// # Errors
/// Returns a [`FormatError`] for bad base64, unknown versions, wrong shapes, bad actions or truncation.
pub fn dataset_from_b64(b64: &str, obs_size: usize) -> Result<Dataset, FormatError> {
    if b64.is_empty() {
        return Ok(Dataset::default());
    }
    let bytes = decode(b64)?;
    let mut r = Reader { bytes: &bytes };
    let version = r.u32()?;
    if version != DATASET_VERSION {
        return Err(FormatError::UnknownVersion(version));
    }
    if r.u32()? as usize != obs_size {
        return Err(FormatError::BadShape);
    }
    let count = r.u32()? as usize;
    let mut samples = Vec::with_capacity(count.min(bytes.len()));
    for _ in 0..count {
        let obs = (0..obs_size).map(|_| r.f32()).collect::<Result<Vec<_>, _>>()?;
        let action = r.u8()?;
        if usize::from(action) >= NUM_ACTIONS {
            return Err(FormatError::InvalidAction(action));
        }
        let weight = r.f32()?;
        samples.push(Sample { obs, action, weight });
    }
    r.finish()?;
    Ok(Dataset { samples })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::brainling::Action;
    use crate::mlp::ARCHITECTURE;
    use crate::rng::Pcg32;
    use crate::train::SampleKind;

    #[test]
    fn brain_roundtrip_is_exact() {
        let net = Mlp::new(&ARCHITECTURE, &mut Pcg32::new(8));
        let b64 = brain_to_b64(&net);
        let back = brain_from_b64(&b64, &ARCHITECTURE).unwrap();
        assert_eq!(back, net);
        assert_eq!(brain_to_b64(&back), b64);
    }

    fn raw(words: &[u32]) -> String {
        STANDARD.encode(words.iter().flat_map(|w| w.to_le_bytes()).collect::<Vec<_>>())
    }

    #[test]
    fn brain_errors() {
        assert_eq!(brain_from_b64("!!", &ARCHITECTURE), Err(FormatError::Base64));
        assert_eq!(
            brain_from_b64(&raw(&[2]), &ARCHITECTURE),
            Err(FormatError::UnknownVersion(2))
        );
        assert_eq!(brain_from_b64(&raw(&[1, 3]), &ARCHITECTURE), Err(FormatError::BadShape));
        assert_eq!(
            brain_from_b64(&raw(&[1, 4, 231, 47]), &ARCHITECTURE),
            Err(FormatError::BadShape)
        );
        assert_eq!(
            brain_from_b64(&raw(&[1, 4, 299, 48, 48, 6, 0]), &ARCHITECTURE),
            Err(FormatError::Truncated)
        );
        assert_eq!(brain_from_b64(&raw(&[]), &ARCHITECTURE), Err(FormatError::Truncated));
        let small = Mlp::new(&[1, 1], &mut Pcg32::new(1));
        let mut bytes = STANDARD.decode(brain_to_b64(&small)).unwrap();
        bytes.push(0);
        assert_eq!(
            brain_from_b64(&STANDARD.encode(bytes), &[1, 1]),
            Err(FormatError::TrailingBytes)
        );
        assert_eq!(brain_from_b64(&brain_to_b64(&small), &[]), Err(FormatError::BadShape));
    }

    #[test]
    fn dataset_roundtrip_and_errors() {
        let mut d = Dataset::default();
        d.push(&[0.5, 1.0, 0.0], Action::Grab, SampleKind::Demo);
        d.push(&[0.0, 0.0, 0.25], Action::Wait, SampleKind::Correction);
        let b64 = dataset_to_b64(&d, 3);
        assert_eq!(dataset_from_b64(&b64, 3).unwrap(), d);
        assert!(dataset_from_b64("", 3).unwrap().is_empty());
        assert_eq!(dataset_from_b64("@", 3), Err(FormatError::Base64));
        assert_eq!(dataset_from_b64(&raw(&[9]), 3), Err(FormatError::UnknownVersion(9)));
        assert_eq!(dataset_from_b64(&raw(&[1, 4, 0]), 3), Err(FormatError::BadShape));
        assert_eq!(dataset_from_b64(&raw(&[1, 3, 1]), 3), Err(FormatError::Truncated));
        let mut bytes = STANDARD.decode(&b64).unwrap();
        bytes[12 + 12] = 7;
        assert_eq!(
            dataset_from_b64(&STANDARD.encode(&bytes), 3),
            Err(FormatError::InvalidAction(7))
        );
        let mut bytes = STANDARD.decode(&b64).unwrap();
        bytes.push(1);
        assert_eq!(
            dataset_from_b64(&STANDARD.encode(&bytes), 3),
            Err(FormatError::TrailingBytes)
        );
    }

    #[test]
    fn errors_display() {
        for (e, s) in [
            (FormatError::Base64, "invalid base64"),
            (FormatError::Truncated, "payload is truncated"),
            (FormatError::UnknownVersion(3), "unknown format version 3"),
            (FormatError::BadShape, "unexpected network or observation shape"),
            (FormatError::TrailingBytes, "unexpected trailing bytes"),
            (FormatError::InvalidAction(9), "invalid action index 9"),
        ] {
            assert_eq!(e.to_string(), s);
        }
    }
}
