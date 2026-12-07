//! A suggested IQ for every course (#189): "needs IQ 40" tells a kid to train more before trying a
//! hard course, instead of failing and getting frustrated.
//!
//! Reference Brainlings at known IQs (made by `sim/tests/reference_brains.rs`, from untrained to
//! well trained) each race the course a few times, weakest first; the course's suggested IQ is the
//! lowest reference IQ that completes it at least half the time.

use std::sync::LazyLock;

use brainlings_sim::race::Race;
use serde::Deserialize;
use sqlx::PgPool;
use uuid::Uuid;

use crate::store::{self, StoreResult};

/// Races per reference Brainling.
pub const ATTEMPTS: u32 = 6;

#[derive(Deserialize)]
struct Reference {
    iq: u32,
    brain: String,
}

/// The reference Brainlings, weakest first.
static REFERENCES: LazyLock<Vec<Reference>> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../reference/brains.json")).unwrap_or_default()
});

/// The reference Brainlings' IQs and brains, weakest first.
pub fn references() -> impl Iterator<Item = (u32, &'static str)> {
    REFERENCES.iter().map(|r| (r.iq, r.brain.as_str()))
}

/// A course's suggested IQ.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Suggestion {
    pub iq: u32,
    /// Even the strongest reference Brainling couldn't: "IQ {iq}+".
    pub plus: bool,
}

/// How often a brain completes a course in `ATTEMPTS` races.
fn wins(world_json: &str, brain: &str, limit: u32) -> u32 {
    let won = (0..ATTEMPTS)
        .filter(|&seed| {
            Race::new(world_json, brain, seed, limit).is_ok_and(|mut r| r.run().complete)
        })
        .count();
    u32::try_from(won).unwrap_or(0)
}

/// The suggested IQ for a course (world JSON) with a time limit in ticks.
#[must_use]
pub fn suggest(world_json: &str, limit: u32) -> Suggestion {
    let mut strongest = 0;
    for (iq, brain) in references() {
        strongest = iq;
        if wins(world_json, brain, limit) * 2 >= ATTEMPTS {
            return Suggestion { iq, plus: false };
        }
    }
    Suggestion {
        iq: strongest,
        plus: true,
    }
}

/// Estimates run one at a time in the background, so they never starve requests (as IQ tests, #194).
static ONE_AT_A_TIME: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(1);

/// Estimates course `id`'s suggested IQ in the background, after the save has answered.
pub fn schedule(db: &PgPool, id: Uuid) {
    let db = db.clone();
    tokio::spawn(async move {
        let _turn = ONE_AT_A_TIME.acquire().await;
        let _ = estimate(&db, id).await.inspect_err(
            |e| tracing::error!(error = %e, course = %id, "estimating a suggested IQ failed"),
        );
    });
}

/// Estimates and stores course `id`'s suggested IQ (off the async threads).
///
/// # Errors
/// Storage failures.
pub async fn estimate(db: &PgPool, id: Uuid) -> StoreResult<()> {
    let Some(course) = store::load_course(db, id).await? else {
        return Ok(());
    };
    let world = course.world.to_json();
    let limit = course.try_ticks;
    let s = tokio::task::spawn_blocking(move || suggest(&world, limit))
        .await
        .unwrap_or(Suggestion { iq: 0, plus: true });
    sqlx::query("UPDATE courses SET suggested_iq = $2, suggested_plus = $3 WHERE id = $1")
        .bind(id)
        .bind(i32::try_from(s.iq).unwrap_or(i32::MAX))
        .bind(s.plus)
        .execute(db)
        .await?;
    Ok(())
}

/// Estimates every library course that doesn't have a suggested IQ yet (courses saved before
/// suggestions existed). Run in the background when the server starts.
///
/// # Errors
/// Storage failures.
pub async fn backfill(db: &PgPool) -> StoreResult<u32> {
    let ids: Vec<Uuid> =
        sqlx::query_scalar("SELECT id FROM courses WHERE in_library AND suggested_iq IS NULL")
            .fetch_all(db)
            .await?;
    let mut done = 0;
    for &id in &ids {
        // A course that can't be read is logged and skipped, not the end of the backfill.
        let ok = estimate(db, id)
            .await
            .inspect_err(
                |e| tracing::error!(error = %e, course = %id, "estimating a suggested IQ failed"),
            )
            .is_ok();
        done += u32::from(ok);
    }
    Ok(done)
}

#[cfg(test)]
mod tests {
    use super::*;
    use brainlings_sim::iq::iq_test;

    #[test]
    fn the_reference_brainlings_still_have_their_iqs() {
        // If the simulation's brain or IQ test changes, regenerate them (see sim/tests/reference_brains.rs).
        let refs: Vec<_> = references().collect();
        assert!(refs.len() >= 5);
        assert!(refs.windows(2).all(|w| w[0].0 < w[1].0), "weakest first");
        for (iq, brain) in refs {
            assert_eq!(iq_test(brain).unwrap().iq, iq);
        }
    }

    #[test]
    fn harder_courses_need_a_higher_iq() {
        let open = brainlings_sim::iq::test_course(1, 0).to_json();
        let doors = brainlings_sim::iq::test_course(5, 0).to_json();
        let easy = suggest(&open, 300);
        let hard = suggest(&doors, 900);
        assert!(!easy.plus);
        assert!(hard.plus || hard.iq > easy.iq, "{easy:?} vs {hard:?}");
        // Stronger references really do complete an easy course more often than weaker ones.
        let all: Vec<_> = references().map(|(_, b)| wins(&open, b, 300)).collect();
        assert!(all.first() < all.last(), "{all:?}");
        assert_eq!(wins("{", "nope", 10), 0);
    }
}
