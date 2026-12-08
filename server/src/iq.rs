//! Every Brainling has an IQ (#187): when its brain is saved and has changed, the server runs the
//! IQ test (the simulation's, the same as on the tablets) and keeps the result as a history.

use axum::extract::State;
use axum::routing::get;
use axum::{Json, Router};
use axum_extra::extract::cookie::CookieJar;
use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use serde::Serialize;
use sha2::{Digest, Sha256};
use sqlx::{PgPool, Row};
use time::OffsetDateTime;
use uuid::Uuid;

use crate::routes::{grown_up, ApiError};
use crate::store::{StoreError, StoreResult};
use crate::AppState;

/// How many past tests the API returns.
pub const HISTORY: i64 = 30;
/// The IQ shown is the average of this many latest tests (#198): one training can move a brain's
/// test score by 20+ either way, which would scare a kid and then fake a celebration.
pub const STEADY: i64 = 3;

/// SQL for the steady IQ (the rounded average of the latest [`STEADY`] tests) of the Brainling whose
/// id is the SQL expression `id_expr`.
#[must_use]
pub fn steady_column(id_expr: &str) -> String {
    format!(
        "(SELECT round(avg(iq))::int FROM (SELECT iq FROM iq_tests t WHERE t.brainling_id = {id_expr}
                                            ORDER BY t.tested_at DESC, t.id LIMIT {STEADY}) recent)"
    )
}

/// IQ tests run one at a time in the background (#194), so they never starve requests.
static ONE_AT_A_TIME: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(1);

/// Tests Brainling `id`'s brain in the background, after the save that changed it has answered.
/// The test reads the brain as it is when its turn comes: if the Brainling was retrained
/// meanwhile, only its newest brain is tested (an already-tested brain is skipped).
pub fn schedule(db: &PgPool, id: Uuid) {
    let db = db.clone();
    tokio::spawn(async move {
        let _turn = ONE_AT_A_TIME.acquire().await;
        let _ = test_current(&db, id)
            .await
            .inspect_err(|e| tracing::error!(error = %e, brainling = %id, "IQ test failed"));
    });
}

/// Tests Brainling `id`'s brain as stored now (nothing when it has been deleted).
async fn test_current(db: &PgPool, id: Uuid) -> StoreResult<()> {
    let brain: Option<Vec<u8>> = sqlx::query_scalar("SELECT brain FROM brainlings WHERE id = $1")
        .bind(id)
        .fetch_optional(db)
        .await?;
    match brain {
        Some(b) => test(db, id, &b).await,
        None => Ok(()),
    }
}

/// One IQ test, as the API and the family download show it.
#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct IqPoint {
    pub iq: i32,
    /// Lessons the Brainling had then.
    pub lessons: i32,
    #[serde(with = "time::serde::rfc3339")]
    pub at: OffsetDateTime,
    /// Courses completed at each level of the test (#217: each level is a skill), level 1 first.
    pub levels: Vec<i32>,
}

/// Tests Brainling `id`'s brain (stored bytes) unless this very brain was tested last. Runs the
/// simulation off the async threads.
///
/// # Errors
/// Storage failures.
pub async fn test(db: &PgPool, id: Uuid, brain: &[u8]) -> StoreResult<()> {
    let hash = Sha256::digest(brain).to_vec();
    let last: Option<Vec<u8>> = sqlx::query_scalar(
        "SELECT brain_hash FROM iq_tests WHERE brainling_id = $1 ORDER BY tested_at DESC, id LIMIT 1",
    )
    .bind(id)
    .fetch_optional(db)
    .await?;
    if last.as_deref() == Some(hash.as_slice()) {
        return Ok(());
    }
    let b64 = STANDARD.encode(brain);
    // A brain that couldn't be read was refused before it was stored, so the test runs.
    let report = tokio::task::spawn_blocking(move || brainlings_sim::iq::iq_test(&b64))
        .await
        .ok()
        .and_then(Result::ok)
        .ok_or(StoreError::Corrupt(
            "the IQ test couldn't run on this brain".into(),
        ))?;
    let n = |v: u32| i32::try_from(v).unwrap_or(i32::MAX);
    let mut tx = db.begin().await?;
    let test: Uuid = sqlx::query_scalar(
        "INSERT INTO iq_tests (brainling_id, iq, completed, trapped, lessons, brain_hash)
         VALUES ($1, $2, $3, $4, (SELECT count(*)::int FROM lesson_samples WHERE brainling_id = $1), $5)
         RETURNING id",
    )
    .bind(id)
    .bind(n(report.iq))
    .bind(n(report.completed))
    .bind(n(report.trapped))
    .bind(&hash)
    .fetch_one(&mut *tx)
    .await?;
    for (level, completed) in (1_i16..).zip(&report.levels) {
        sqlx::query("INSERT INTO iq_test_levels (test_id, level, completed) VALUES ($1, $2, $3)")
            .bind(test)
            .bind(level)
            .bind(i16::try_from(*completed).unwrap_or(i16::MAX))
            .execute(&mut *tx)
            .await?;
    }
    tx.commit().await?;
    Ok(())
}

/// Brainling `id`'s steady IQ: the average of its latest [`STEADY`] tests (None before its first).
///
/// # Errors
/// Storage failures.
pub async fn latest(db: &PgPool, id: Uuid) -> StoreResult<Option<i32>> {
    Ok(
        sqlx::query_scalar(&format!("SELECT {}", steady_column("$1")))
            .bind(id)
            .fetch_one(db)
            .await?,
    )
}

/// Brainling `id`'s IQ tests, oldest first: the latest `limit`.
///
/// # Errors
/// Storage failures.
pub async fn history(db: &PgPool, id: Uuid, limit: i64) -> StoreResult<Vec<IqPoint>> {
    let rows = sqlx::query(
        "SELECT iq, lessons, tested_at,
                ARRAY(SELECT completed::int FROM iq_test_levels l WHERE l.test_id = t.id ORDER BY level) AS levels
         FROM (SELECT iq, lessons, tested_at, id FROM iq_tests WHERE brainling_id = $1
               ORDER BY tested_at DESC, id LIMIT $2) t
         ORDER BY tested_at, id",
    )
    .bind(id)
    .bind(limit)
    .fetch_all(db)
    .await?;
    Ok(rows
        .iter()
        .map(|r| IqPoint {
            iq: r.get("iq"),
            lessons: r.get("lessons"),
            at: r.get("tested_at"),
            levels: r.get("levels"),
        })
        .collect())
}

/// A Brainling's IQ over time, for the grown-ups' chart.
#[derive(Debug, Serialize)]
struct BrainlingIq {
    /// The kid it belongs to.
    profile: Uuid,
    name: String,
    colour: String,
    history: Vec<IqPoint>,
}

/// Every Brainling in the family with its IQ history (#188): grown-ups' devices only.
async fn family_iq(
    State(state): State<AppState>,
    jar: CookieJar,
) -> Result<Json<Vec<BrainlingIq>>, ApiError> {
    let (_, family) = grown_up(&state, &jar).await?;
    let rows = sqlx::query(
        "SELECT b.id, b.profile_id, b.name, b.colour FROM brainlings b JOIN profiles p ON p.id = b.profile_id
         WHERE p.family_id = $1 ORDER BY p.created_at, p.id, b.created_at, b.id",
    )
    .bind(family)
    .fetch_all(&state.db)
    .await
    .map_err(StoreError::from)?;
    let mut out = Vec::new();
    for r in rows {
        out.push(BrainlingIq {
            profile: r.get("profile_id"),
            name: r.get("name"),
            colour: r.get("colour"),
            history: history(&state.db, r.get("id"), HISTORY).await?,
        });
    }
    Ok(Json(out))
}

/// The IQ API, mounted under `/api`.
pub fn routes() -> Router<AppState> {
    Router::new().route("/family/iq", get(family_iq))
}
