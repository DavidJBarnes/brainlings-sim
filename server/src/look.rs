//! A Brainling's look (#206), picked in Brainlings Studio: body shape, eyes and hat (its colour is
//! kept with it as before). Cosmetic only: the brain, lessons and IQ don't change.

use serde::{Deserialize, Serialize};
use sqlx::{PgPool, Row};
use uuid::Uuid;

use crate::store::StoreResult;

/// Body shapes.
pub const BODIES: [&str; 3] = ["round", "tall", "chunky"];
/// Eye styles.
pub const EYES: [&str; 4] = ["big", "sleepy", "happy", "wink"];
/// Hats.
pub const HATS: [&str; 6] = ["none", "crown", "cap", "bow", "party", "antenna"];

fn round() -> String {
    BODIES[0].into()
}
fn big() -> String {
    EYES[0].into()
}
fn none() -> String {
    HATS[0].into()
}

/// A look. Missing parts are today's look (round body, big eyes, no hat).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Look {
    #[serde(default = "round")]
    pub body: String,
    #[serde(default = "big")]
    pub eyes: String,
    #[serde(default = "none")]
    pub hat: String,
}

impl Default for Look {
    fn default() -> Self {
        Look {
            body: round(),
            eyes: big(),
            hat: none(),
        }
    }
}

impl Look {
    /// True when every part is one of the known choices.
    #[must_use]
    pub fn valid(&self) -> bool {
        BODIES.contains(&self.body.as_str())
            && EYES.contains(&self.eyes.as_str())
            && HATS.contains(&self.hat.as_str())
    }
}

/// Brainling `id`'s look.
///
/// # Errors
/// Storage failures.
pub async fn get(db: &PgPool, id: Uuid) -> StoreResult<Look> {
    let r = sqlx::query("SELECT body, eyes, hat FROM brainlings WHERE id = $1")
        .bind(id)
        .fetch_one(db)
        .await?;
    Ok(Look {
        body: r.get("body"),
        eyes: r.get("eyes"),
        hat: r.get("hat"),
    })
}

/// Sets Brainling `id`'s look.
///
/// # Errors
/// Storage failures (including a part that isn't a known choice).
pub async fn set(db: &PgPool, id: Uuid, look: &Look) -> StoreResult<()> {
    sqlx::query("UPDATE brainlings SET body = $2, eyes = $3, hat = $4 WHERE id = $1")
        .bind(id)
        .bind(&look.body)
        .bind(&look.eyes)
        .bind(&look.hat)
        .execute(db)
        .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn looks_default_to_todays_and_only_known_parts_are_valid() {
        let d = Look::default();
        assert_eq!(
            (d.body.as_str(), d.eyes.as_str(), d.hat.as_str()),
            ("round", "big", "none")
        );
        assert!(d.valid());
        let partial: Look = serde_json::from_str(r#"{"hat":"crown"}"#).unwrap();
        assert_eq!(
            partial,
            Look {
                hat: "crown".into(),
                ..Look::default()
            }
        );
        for bad in [
            Look {
                body: "blob".into(),
                ..Look::default()
            },
            Look {
                eyes: "laser".into(),
                ..Look::default()
            },
            Look {
                hat: "sombrero".into(),
                ..Look::default()
            },
        ] {
            assert!(!bad.valid());
        }
    }
}
