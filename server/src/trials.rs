//! Time trials (#235): a kid runs their active Brainling on a family-library course whenever they
//! like, and the family's best times on it make a board.
//!
//! The server runs the trial with the same deterministic simulation the tablets use, so a time
//! can't be faked and the tablet plays back exactly what the server timed. Everyone gets the same
//! shake-up on a course (the seed comes from its layout), so times are fair to compare. Changing a
//! course's layout starts a fresh board.

use axum::extract::State;
use axum::http::StatusCode;
use axum::routing::post;
use axum::{Json, Router};
use axum_extra::extract::cookie::CookieJar;
use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use brainlings_sim::race::Race;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use sqlx::{PgPool, Row};
use uuid::Uuid;

use crate::play::{can_load, course_body, playing, CourseBody};
use crate::races::{active_brainling, Frozen};
use crate::routes::ApiError;
use crate::store::{self, StoreError, StoreResult};
use crate::AppState;

type ApiResult<T> = Result<T, ApiError>;

/// How many places the board shows.
pub const BOARD_SIZE: i64 = 5;

/// A course layout's fingerprint (hex) and the trial seed it gives: the same for everyone on it.
#[must_use]
pub fn layout(world_json: &str, try_ticks: u32) -> (String, u32) {
    let digest = Sha256::new()
        .chain_update(world_json.as_bytes())
        .chain_update(try_ticks.to_le_bytes())
        .finalize();
    let seed = u32::from_le_bytes([digest[0], digest[1], digest[2], digest[3]]);
    (crate::auth::hex(&digest), seed)
}

#[derive(Deserialize)]
struct TrialRequest {
    course: Uuid,
}

/// How a run went.
#[derive(Debug, Serialize)]
struct Outcome {
    complete: bool,
    trapped: bool,
    ticks: u32,
    progress: u32,
}

/// The Brainling that ran: what the tablet draws.
#[derive(Debug, Serialize)]
struct Runner {
    name: String,
    colour: String,
    body: String,
    eyes: String,
    hat: String,
}

/// A place on a course's board: one Brainling's best finish.
#[derive(Debug, Serialize)]
struct Place {
    brainling: String,
    brainling_colour: String,
    kid: String,
    kid_colour: String,
    ticks: i32,
    /// The kid playing's own Brainling.
    mine: bool,
}

/// A trial's result, with everything the tablet needs to play it back.
#[derive(Debug, Serialize)]
struct TrialView {
    course: CourseBody,
    seed: u32,
    limit_ticks: u32,
    runner: Runner,
    /// The brain as run (base64).
    brain: String,
    outcome: Outcome,
    /// This run is the fastest finish the family has on the course (and the first, or faster than
    /// every earlier one).
    family_best: bool,
    /// The course's board after this run: each Brainling's best finish, fastest first.
    board: Vec<Place>,
}

/// Runs the kid's active Brainling on a family course (404 for a course they can't see, 409 with
/// no Brainling), stores the result, and returns it with the course's board.
async fn run_trial(
    State(state): State<AppState>,
    jar: CookieJar,
    Json(t): Json<TrialRequest>,
) -> ApiResult<(StatusCode, Json<TrialView>)> {
    let me = playing(&state, &jar).await?;
    if !can_load(&state.db, me, t.course).await? {
        return Err(ApiError::Status(StatusCode::NOT_FOUND));
    }
    let course = store::load_course(&state.db, t.course)
        .await?
        .ok_or(ApiError::Status(StatusCode::NOT_FOUND))?;
    let Frozen {
        id: brainling,
        name,
        colour,
        brain,
        look,
    } = active_brainling(&state.db, me).await?;
    let world = course.world.to_json();
    let (fingerprint, seed) = layout(&world, course.try_ticks);
    let brain = STANDARD.encode(&brain);
    // Stored brains are always readable; a broken one is the server's fault.
    let o = Race::new(&world, &brain, seed, course.try_ticks)
        .ok()
        .map(|mut r| r.run())
        .ok_or(ApiError::Status(StatusCode::INTERNAL_SERVER_ERROR))?;
    let best_before: Option<i32> = sqlx::query_scalar(
        "SELECT min(ticks) FROM trials WHERE course_id = $1 AND layout = $2 AND complete",
    )
    .bind(t.course)
    .bind(&fingerprint)
    .fetch_one(&state.db)
    .await
    .map_err(StoreError::from)?;
    let ticks = i32::try_from(o.ticks).unwrap_or(i32::MAX);
    sqlx::query(
        "INSERT INTO trials (course_id, layout, profile_id, brainling_id, brainling_name, complete, trapped, ticks, progress)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)",
    )
    .bind(t.course)
    .bind(&fingerprint)
    .bind(me)
    .bind(brainling)
    .bind(&name)
    .bind(o.complete)
    .bind(o.trapped)
    .bind(ticks)
    .bind(i32::try_from(o.progress).unwrap_or(i32::MAX))
    .execute(&state.db)
    .await
    .map_err(StoreError::from)?;
    let board = board(&state.db, t.course, &fingerprint, me).await?;
    Ok((
        StatusCode::CREATED,
        Json(TrialView {
            seed,
            limit_ticks: course.try_ticks,
            course: course_body(t.course, course),
            runner: Runner {
                name,
                colour,
                body: look.body,
                eyes: look.eyes,
                hat: look.hat,
            },
            brain,
            family_best: o.complete && best_before.is_none_or(|b| ticks < b),
            outcome: Outcome {
                complete: o.complete,
                trapped: o.trapped,
                ticks: o.ticks,
                progress: o.progress,
            },
            board,
        }),
    ))
}

/// Course `course`'s board on layout `fingerprint`: each Brainling's best finish, fastest first
/// (the earlier run first on a tie).
async fn board(
    pool: &PgPool,
    course: Uuid,
    fingerprint: &str,
    me: Uuid,
) -> StoreResult<Vec<Place>> {
    Ok(sqlx::query(
        "SELECT * FROM (
             SELECT DISTINCT ON (t.brainling_id) b.name AS brainling, b.colour AS brainling_colour,
                    p.name AS kid, p.colour AS kid_colour, t.ticks, t.profile_id = $3 AS mine, t.created_at
             FROM trials t JOIN brainlings b ON b.id = t.brainling_id JOIN profiles p ON p.id = t.profile_id
             WHERE t.course_id = $1 AND t.layout = $2 AND t.complete
             ORDER BY t.brainling_id, t.ticks, t.created_at
         ) best ORDER BY ticks, created_at LIMIT $4",
    )
    .bind(course)
    .bind(fingerprint)
    .bind(me)
    .bind(BOARD_SIZE)
    .fetch_all(pool)
    .await?
    .iter()
    .map(|r| Place {
        brainling: r.get("brainling"),
        brainling_colour: r.get("brainling_colour"),
        kid: r.get("kid"),
        kid_colour: r.get("kid_colour"),
        ticks: r.get("ticks"),
        mine: r.get("mine"),
    })
    .collect())
}

/// Kid `profile`'s time trials for the family download.
///
/// # Errors
/// Storage failures.
pub async fn export(pool: &PgPool, profile: Uuid) -> StoreResult<Vec<serde_json::Value>> {
    Ok(sqlx::query(
        "SELECT c.name AS course, t.brainling_name, t.complete, t.ticks, t.created_at
         FROM trials t JOIN courses c ON c.id = t.course_id
         WHERE t.profile_id = $1 ORDER BY t.created_at",
    )
    .bind(profile)
    .fetch_all(pool)
    .await?
    .iter()
    .map(|r| {
        serde_json::json!({
            "course": r.get::<String, _>("course"),
            "brainling": r.get::<String, _>("brainling_name"),
            "finished": r.get::<bool, _>("complete"),
            "ticks": r.get::<i32, _>("ticks"),
            "at": r.get::<time::OffsetDateTime, _>("created_at")
                .format(&time::format_description::well_known::Rfc3339)
                .unwrap_or_default(),
        })
    })
    .collect())
}

/// The time trials API, mounted under `/api`.
pub fn routes() -> Router<AppState> {
    Router::new().route("/trials", post(run_trial))
}
