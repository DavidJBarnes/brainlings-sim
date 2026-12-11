//! Races between two kids of a family (#167).
//!
//! A kid challenges a sibling on a family-library course; that freezes the challenger's active
//! Brainling and a copy of the course. When the sibling accepts, their active Brainling is frozen
//! too, the server runs the race with the same simulation the tablets use, stores the official
//! result, and sets a start a few seconds ahead so both tablets play it back together.

use axum::extract::{Path as UrlPath, State};
use axum::http::StatusCode;
use axum::routing::{get, post};
use axum::{Json, Router};
use axum_extra::extract::cookie::CookieJar;
use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use brainlings_sim::race::{race_winner, Race, RaceOutcome};
use serde::{Deserialize, Serialize};
use sqlx::{PgPool, Row};
use uuid::Uuid;

use crate::play::{can_load, course_body, playing, CourseBody};
use crate::routes::ApiError;
use crate::store::{self, StoreError, StoreResult, StoredCourse};
use crate::AppState;

type ApiResult<T> = Result<T, ApiError>;

/// How long a challenge waits for an answer.
pub const CHALLENGE_SECONDS: i32 = 180;
/// How far ahead of accepting the race starts (time for both tablets to count down).
pub const START_DELAY_MS: i32 = 5000;
/// How long a race's frozen course and brains are kept for playing it back (its result stays).
pub const PLAYBACK_HOURS: i32 = 1;

fn status(code: StatusCode) -> ApiError {
    ApiError::Status(code)
}

pub(crate) async fn family_of(pool: &PgPool, profile: Uuid) -> ApiResult<Uuid> {
    Ok(
        sqlx::query_scalar("SELECT family_id FROM profiles WHERE id = $1")
            .bind(profile)
            .fetch_one(pool)
            .await
            .map_err(StoreError::from)?,
    )
}

/// The kid's active Brainling: name, colour and brain (as stored), or 409 when they have none.
/// The kid's active Brainling, frozen for a race: name, colour, brain and look (#206).
pub(crate) struct Frozen {
    pub(crate) id: Uuid,
    pub(crate) name: String,
    pub(crate) colour: String,
    pub(crate) brain: Vec<u8>,
    pub(crate) look: crate::look::Look,
}

pub(crate) async fn active_brainling(pool: &PgPool, profile: Uuid) -> ApiResult<Frozen> {
    let row = sqlx::query(
        "SELECT b.id, b.name, b.colour, b.brain, b.body, b.eyes, b.hat FROM profile_settings s
         JOIN brainlings b ON b.id = s.active_brainling
         WHERE s.profile_id = $1",
    )
    .bind(profile)
    .fetch_optional(pool)
    .await
    .map_err(StoreError::from)?
    .ok_or(status(StatusCode::CONFLICT))?;
    Ok(Frozen {
        id: row.get("id"),
        name: row.get("name"),
        colour: row.get("colour"),
        brain: row.get("brain"),
        look: crate::look::Look {
            body: row.get("body"),
            eyes: row.get("eyes"),
            hat: row.get("hat"),
        },
    })
}

/// Forgets the frozen course and brains of races older than [`PLAYBACK_HOURS`] (results stay).
async fn prune(pool: &PgPool) -> StoreResult<()> {
    let old = format!("now() - interval '{PLAYBACK_HOURS} hours'");
    sqlx::query(&format!(
        "UPDATE race_racers SET brain = NULL
         WHERE brain IS NOT NULL AND race_id IN (SELECT id FROM races WHERE created_at < {old})"
    ))
    .execute(pool)
    .await?;
    sqlx::query(&format!(
        "DELETE FROM courses WHERE id IN (SELECT course_id FROM races WHERE created_at < {old})"
    ))
    .execute(pool)
    .await?;
    // Unanswered challenges that ran out of time are over.
    sqlx::query(&format!(
        "UPDATE races SET status = 'cancelled'
         WHERE status = 'waiting' AND created_at < now() - interval '{CHALLENGE_SECONDS} seconds'"
    ))
    .execute(pool)
    .await?;
    Ok(())
}

#[derive(Deserialize)]
struct Challenge {
    opponent: Uuid,
    course: Uuid,
}

/// A kid challenges a sibling on a family-library course.
async fn challenge(
    State(state): State<AppState>,
    jar: CookieJar,
    Json(c): Json<Challenge>,
) -> ApiResult<(StatusCode, Json<serde_json::Value>)> {
    let me = playing(&state, &jar).await?;
    let family = family_of(&state.db, me).await?;
    let sibling: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM profiles WHERE id = $1 AND family_id = $2 AND id <> $3)",
    )
    .bind(c.opponent)
    .bind(family)
    .bind(me)
    .fetch_one(&state.db)
    .await
    .map_err(StoreError::from)?;
    if !sibling || !can_load(&state.db, me, c.course).await? {
        return Err(status(StatusCode::NOT_FOUND));
    }
    let course = store::load_course(&state.db, c.course)
        .await?
        .ok_or(status(StatusCode::NOT_FOUND))?;
    let id = create(&state, me, family, c.opponent, &course).await?;
    Ok((StatusCode::CREATED, Json(serde_json::json!({ "id": id }))))
}

/// Sends a challenge from `me` to `opponent` on `course`: freezes `me`'s active Brainling (409
/// without one) and a copy of the course. A kid has one challenge out at a time.
async fn create(
    state: &AppState,
    me: Uuid,
    family: Uuid,
    opponent: Uuid,
    course: &StoredCourse,
) -> ApiResult<Uuid> {
    let Frozen {
        name,
        colour,
        brain,
        look,
        ..
    } = active_brainling(&state.db, me).await?;
    prune(&state.db).await?;
    // A kid has one challenge out at a time: a new one replaces the old.
    sqlx::query(
        "UPDATE races SET status = 'cancelled'
         WHERE status = 'waiting' AND id IN (SELECT race_id FROM race_racers WHERE profile_id = $1 AND side = 0)",
    )
    .bind(me)
    .execute(&state.db)
    .await
    .map_err(StoreError::from)?;
    // The course is frozen as it is now (a copy kept out of the library).
    let copy = store::save_course(&state.db, me, course).await?;
    let mut tx = state.db.begin().await.map_err(StoreError::from)?;
    sqlx::query("UPDATE courses SET in_library = false WHERE id = $1")
        .bind(copy)
        .execute(&mut *tx)
        .await
        .map_err(StoreError::from)?;
    let id: Uuid = sqlx::query_scalar(
        "INSERT INTO races (family_id, course_id, course_name, seed, limit_ticks)
         VALUES ($1, $2, $3, $4, $5) RETURNING id",
    )
    .bind(family)
    .bind(copy)
    .bind(&course.name)
    .bind(i64::from(rand::random::<u32>()))
    .bind(i32::try_from(course.try_ticks).unwrap_or(i32::MAX))
    .fetch_one(&mut *tx)
    .await
    .map_err(StoreError::from)?;
    sqlx::query(
        "INSERT INTO race_racers (race_id, side, profile_id, brainling_name, brainling_colour, brain,
                                  brainling_body, brainling_eyes, brainling_hat)
         VALUES ($1, 0, $2, $3, $4, $5, $7, $8, $9), ($1, 1, $6, NULL, NULL, NULL, NULL, NULL, NULL)",
    )
    .bind(id)
    .bind(me)
    .bind(&name)
    .bind(&colour)
    .bind(&brain)
    .bind(opponent)
    .bind(&look.body)
    .bind(&look.eyes)
    .bind(&look.hat)
    .execute(&mut *tx)
    .await
    .map_err(StoreError::from)?;
    tx.commit().await.map_err(StoreError::from)?;
    Ok(id)
}

/// A race at a glance: who, where, and where it's up to.
#[derive(Debug, Serialize)]
struct Summary {
    id: Uuid,
    /// "waiting" for an answer, or "racing" (accepted and run).
    status: String,
    /// True when the kid playing sent the challenge.
    mine: bool,
    challenger: String,
    challenger_colour: String,
    opponent: String,
    opponent_colour: String,
    course: String,
    /// Milliseconds until the start (negative once started); only when racing.
    starts_in_ms: Option<i64>,
}

/// The race the kid playing is in right now: a challenge waiting for an answer (theirs or for
/// them), or one accepted and not long over. `null` when there's none.
async fn current(
    State(state): State<AppState>,
    jar: CookieJar,
) -> ApiResult<Json<Option<Summary>>> {
    let me = playing(&state, &jar).await?;
    let row = sqlx::query(&format!(
        "SELECT r.id, r.status, a.profile_id = $1 AS mine, pa.name AS challenger, pa.colour AS challenger_colour,
                pb.name AS opponent, pb.colour AS opponent_colour, r.course_name,
                (extract(epoch FROM r.start_at - now()) * 1000)::bigint AS starts_in_ms
         FROM races r
         JOIN race_racers a ON a.race_id = r.id AND a.side = 0 JOIN profiles pa ON pa.id = a.profile_id
         JOIN race_racers b ON b.race_id = r.id AND b.side = 1 JOIN profiles pb ON pb.id = b.profile_id
         WHERE $1 IN (a.profile_id, b.profile_id)
           AND ((r.status = 'waiting' AND r.created_at > now() - interval '{CHALLENGE_SECONDS} seconds')
             OR (r.status = 'racing' AND r.start_at + (r.limit_ticks / 10 + 60) * interval '1 second' > now()))
         ORDER BY r.created_at DESC LIMIT 1"
    ))
    .bind(me)
    .fetch_optional(&state.db)
    .await
    .map_err(StoreError::from)?;
    Ok(Json(row.map(|r| Summary {
        id: r.get("id"),
        status: r.get("status"),
        mine: r.get("mine"),
        challenger: r.get("challenger"),
        challenger_colour: r.get("challenger_colour"),
        opponent: r.get("opponent"),
        opponent_colour: r.get("opponent_colour"),
        course: r.get("course_name"),
        starts_in_ms: r.get("starts_in_ms"),
    })))
}

/// Runs a race between two brains on a course: each Brainling's outcome and who won (see
/// [`race_winner`]). `None` when the course or a brain can't be read.
#[must_use]
pub fn official(
    world_json: &str,
    a: &str,
    b: &str,
    seed: u32,
    limit: u32,
) -> Option<(RaceOutcome, RaceOutcome, u8)> {
    let first = Race::new(world_json, a, seed, limit).ok()?.run();
    let second = Race::new(world_json, b, seed, limit).ok()?.run();
    Some((first, second, race_winner(first, second)))
}

/// The challenged kid says yes: their Brainling is frozen, the race is run and its official result
/// stored, and the start set a few seconds ahead.
async fn accept(
    State(state): State<AppState>,
    jar: CookieJar,
    UrlPath(id): UrlPath<Uuid>,
) -> ApiResult<Json<RaceView>> {
    let me = playing(&state, &jar).await?;
    Ok(Json(run(&state, me, id).await?))
}

/// `me` accepts waiting challenge `id`: their Brainling is frozen (409 without one), the race is
/// run and its official result stored, and the start set a few seconds ahead.
async fn run(state: &AppState, me: Uuid, id: Uuid) -> ApiResult<RaceView> {
    let Frozen {
        name,
        colour,
        brain,
        look,
        ..
    } = active_brainling(&state.db, me).await?;
    let mut tx = state.db.begin().await.map_err(StoreError::from)?;
    // Only a waiting, unexpired challenge to this kid; the row lock stops a double accept.
    let race = sqlx::query(&format!(
        "SELECT r.course_id, r.seed, r.limit_ticks, a.brain FROM races r
         JOIN race_racers a ON a.race_id = r.id AND a.side = 0
         JOIN race_racers b ON b.race_id = r.id AND b.side = 1
         WHERE r.id = $1 AND b.profile_id = $2 AND r.status = 'waiting'
           AND r.created_at > now() - interval '{CHALLENGE_SECONDS} seconds'
         FOR UPDATE OF r"
    ))
    .bind(id)
    .bind(me)
    .fetch_optional(&mut *tx)
    .await
    .map_err(StoreError::from)?
    .ok_or(status(StatusCode::NOT_FOUND))?;
    let course = match race.get::<Option<Uuid>, _>("course_id") {
        Some(c) => store::load_course(&state.db, c).await?,
        None => None,
    }
    .ok_or(status(StatusCode::NOT_FOUND))?;
    let seed = u32::try_from(race.get::<i64, _>("seed")).unwrap_or_default();
    let limit = u32::try_from(race.get::<i32, _>("limit_ticks")).unwrap_or_default();
    let a = STANDARD.encode(race.get::<Option<Vec<u8>>, _>("brain").unwrap_or_default());
    let (first, second, winner) = official(
        &course.world.to_json(),
        &a,
        &STANDARD.encode(&brain),
        seed,
        limit,
    )
    .ok_or(status(StatusCode::INTERNAL_SERVER_ERROR))?;
    sqlx::query(&format!(
        "UPDATE races SET status = 'racing', winner = $2, start_at = now() + interval '{START_DELAY_MS} milliseconds'
         WHERE id = $1"
    ))
    .bind(id)
    .bind(i16::from(winner))
    .execute(&mut *tx)
    .await
    .map_err(StoreError::from)?;
    sqlx::query(
        "UPDATE race_racers SET brainling_name = $3, brainling_colour = $4, brain = $5,
                brainling_body = $6, brainling_eyes = $7, brainling_hat = $8
         WHERE race_id = $1 AND side = $2",
    )
    .bind(id)
    .bind(1_i16)
    .bind(&name)
    .bind(&colour)
    .bind(&brain)
    .bind(&look.body)
    .bind(&look.eyes)
    .bind(&look.hat)
    .execute(&mut *tx)
    .await
    .map_err(StoreError::from)?;
    for (side, o) in [(0_i16, first), (1, second)] {
        sqlx::query(
            "UPDATE race_racers SET complete = $3, trapped = $4, ticks = $5, progress = $6 WHERE race_id = $1 AND side = $2",
        )
        .bind(id)
        .bind(side)
        .bind(o.complete)
        .bind(o.trapped)
        .bind(i32::try_from(o.ticks).unwrap_or(i32::MAX))
        .bind(i32::try_from(o.progress).unwrap_or(i32::MAX))
        .execute(&mut *tx)
        .await
        .map_err(StoreError::from)?;
    }
    tx.commit().await.map_err(StoreError::from)?;
    let family = family_of(&state.db, me).await?;
    view(&state.db, family, id)
        .await?
        .ok_or(status(StatusCode::NOT_FOUND))
}

/// Either racer asks for a rematch of a race they ran (#184): the same opponent, on the same
/// course. If the other racer already asked (their rematch is waiting for this kid), this starts
/// it instead, so two kids tapping Rematch don't send each other crossing challenges.
async fn rematch(
    State(state): State<AppState>,
    jar: CookieJar,
    UrlPath(id): UrlPath<Uuid>,
) -> ApiResult<(StatusCode, Json<serde_json::Value>)> {
    let me = playing(&state, &jar).await?;
    let family = family_of(&state.db, me).await?;
    let race = sqlx::query(
        "SELECT r.course_id, o.profile_id AS opponent FROM races r
         JOIN race_racers x ON x.race_id = r.id AND x.profile_id = $2
         JOIN race_racers o ON o.race_id = r.id AND o.side <> x.side
         WHERE r.id = $1 AND r.family_id = $3 AND r.status = 'racing'",
    )
    .bind(id)
    .bind(me)
    .bind(family)
    .fetch_optional(&state.db)
    .await
    .map_err(StoreError::from)?
    .ok_or(status(StatusCode::NOT_FOUND))?;
    let opponent: Uuid = race.get("opponent");
    let theirs: Option<Uuid> = sqlx::query_scalar(&format!(
        "SELECT r.id FROM races r
         JOIN race_racers a ON a.race_id = r.id AND a.side = 0 AND a.profile_id = $2
         JOIN race_racers b ON b.race_id = r.id AND b.side = 1 AND b.profile_id = $1
         WHERE r.status = 'waiting' AND r.created_at > now() - interval '{CHALLENGE_SECONDS} seconds'
         ORDER BY r.created_at DESC LIMIT 1"
    ))
    .bind(me)
    .bind(opponent)
    .fetch_optional(&state.db)
    .await
    .map_err(StoreError::from)?;
    if let Some(theirs) = theirs {
        run(&state, me, theirs).await?;
        return Ok((
            StatusCode::OK,
            Json(serde_json::json!({ "id": theirs, "started": true })),
        ));
    }
    let course = match race.get::<Option<Uuid>, _>("course_id") {
        Some(c) => store::load_course(&state.db, c).await?,
        None => None,
    }
    .ok_or(status(StatusCode::NOT_FOUND))?;
    let new = create(&state, me, family, opponent, &course).await?;
    Ok((
        StatusCode::CREATED,
        Json(serde_json::json!({ "id": new, "started": false })),
    ))
}

/// Either racer calls a waiting challenge off: the challenged kid declines, the challenger cancels.
async fn decline(
    State(state): State<AppState>,
    jar: CookieJar,
    UrlPath(id): UrlPath<Uuid>,
) -> ApiResult<StatusCode> {
    let me = playing(&state, &jar).await?;
    let done = sqlx::query(
        "UPDATE races r SET status = CASE WHEN x.side = 0 THEN 'cancelled' ELSE 'declined' END
         FROM race_racers x
         WHERE r.id = $1 AND x.race_id = r.id AND x.profile_id = $2 AND r.status = 'waiting'",
    )
    .bind(id)
    .bind(me)
    .execute(&state.db)
    .await
    .map_err(StoreError::from)?;
    if done.rows_affected() == 0 {
        return Err(status(StatusCode::NOT_FOUND));
    }
    Ok(StatusCode::NO_CONTENT)
}

/// One racer, as a tablet draws and plays them.
#[derive(Debug, Serialize)]
struct Racer {
    /// 0: the challenger, 1: the challenged kid.
    side: i16,
    profile: Uuid,
    /// The kid's name and colour.
    name: String,
    colour: String,
    /// Their Brainling (once frozen).
    brainling: Option<String>,
    brainling_colour: Option<String>,
    /// Its look (#206), frozen with it.
    brainling_body: Option<String>,
    brainling_eyes: Option<String>,
    brainling_hat: Option<String>,
    /// The frozen brain (base64), until the playback copy is pruned.
    brain: Option<String>,
    /// How it went (once run).
    outcome: Option<RaceOutcomeBody>,
}

/// How a Brainling's race went.
#[derive(Debug, Serialize)]
struct RaceOutcomeBody {
    complete: bool,
    trapped: bool,
    ticks: i32,
    progress: i32,
}

/// Everything a tablet needs to play a race back, and its official result.
#[derive(Debug, Serialize)]
pub struct RaceView {
    id: Uuid,
    status: String,
    seed: i64,
    limit_ticks: i32,
    /// The frozen course (until pruned).
    course: Option<CourseBody>,
    course_name: String,
    /// Side 0 then side 1.
    racers: Vec<Racer>,
    /// 0 or 1: that side won; 2: a tie (once run).
    winner: Option<i16>,
    /// Milliseconds until the start (negative once started); a duration, not a time of day, so
    /// tablets with different clocks start together.
    starts_in_ms: Option<i64>,
}

async fn view(pool: &PgPool, family: Uuid, id: Uuid) -> ApiResult<Option<RaceView>> {
    let Some(r) = sqlx::query(
        "SELECT id, status, seed, limit_ticks, course_id, course_name, winner,
                (extract(epoch FROM start_at - now()) * 1000)::bigint AS starts_in_ms
         FROM races WHERE id = $1 AND family_id = $2",
    )
    .bind(id)
    .bind(family)
    .fetch_optional(pool)
    .await
    .map_err(StoreError::from)?
    else {
        return Ok(None);
    };
    let racers: Vec<Racer> = sqlx::query(
        "SELECT x.side, x.profile_id, p.name, p.colour, x.brainling_name, x.brainling_colour, x.brain,
                x.brainling_body, x.brainling_eyes, x.brainling_hat, x.complete, x.trapped, x.ticks, x.progress
         FROM race_racers x JOIN profiles p ON p.id = x.profile_id
         WHERE x.race_id = $1 ORDER BY x.side",
    )
    .bind(id)
    .fetch_all(pool)
    .await
    .map_err(StoreError::from)?
    .iter()
    .map(|x| Racer {
        side: x.get("side"),
        profile: x.get("profile_id"),
        name: x.get("name"),
        colour: x.get("colour"),
        brainling: x.get("brainling_name"),
        brainling_colour: x.get("brainling_colour"),
        brainling_body: x.get("brainling_body"),
        brainling_eyes: x.get("brainling_eyes"),
        brainling_hat: x.get("brainling_hat"),
        brain: x.get::<Option<Vec<u8>>, _>("brain").map(|b| STANDARD.encode(b)),
        outcome: x.get::<Option<bool>, _>("complete").map(|complete| RaceOutcomeBody {
            complete,
            trapped: x.get("trapped"),
            ticks: x.get("ticks"),
            progress: x.get("progress"),
        }),
    })
    .collect();
    // A racer who was deleted leaves a race nobody can play.
    if racers.len() != 2 {
        return Ok(None);
    }
    let course = match r.get::<Option<Uuid>, _>("course_id") {
        Some(c) => store::load_course(pool, c)
            .await?
            .map(|course| course_body(c, course)),
        None => None,
    };
    Ok(Some(RaceView {
        id: r.get("id"),
        status: r.get("status"),
        seed: r.get("seed"),
        limit_ticks: r.get("limit_ticks"),
        course,
        course_name: r.get("course_name"),
        racers,
        winner: r.get("winner"),
        starts_in_ms: r.get("starts_in_ms"),
    }))
}

/// A race, for any kid playing in the racers' family.
async fn get_race(
    State(state): State<AppState>,
    jar: CookieJar,
    UrlPath(id): UrlPath<Uuid>,
) -> ApiResult<Json<RaceView>> {
    let me = playing(&state, &jar).await?;
    let family = family_of(&state.db, me).await?;
    Ok(Json(
        view(&state.db, family, id)
            .await?
            .ok_or(status(StatusCode::NOT_FOUND))?,
    ))
}

/// A kid's race record.
#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct Record {
    /// Races run.
    pub races: i64,
    /// Races won (ties don't count).
    pub wins: i64,
}

/// The race record of kid `profile`.
///
/// # Errors
/// Storage failures.
pub async fn record(pool: &PgPool, profile: Uuid) -> StoreResult<Record> {
    let r = sqlx::query(
        "SELECT count(*) AS races, count(*) FILTER (WHERE r.winner = x.side) AS wins
         FROM race_racers x JOIN races r ON r.id = x.race_id
         WHERE x.profile_id = $1 AND r.status = 'racing'",
    )
    .bind(profile)
    .fetch_one(pool)
    .await?;
    Ok(Record {
        races: r.get("races"),
        wins: r.get("wins"),
    })
}

async fn my_record(State(state): State<AppState>, jar: CookieJar) -> ApiResult<Json<Record>> {
    let me = playing(&state, &jar).await?;
    Ok(Json(record(&state.db, me).await?))
}

/// Kid `profile`'s race results for the family download. A race's frozen course copy and brains
/// are playback copies of things already in the download, so only results are here.
///
/// # Errors
/// Storage failures.
pub async fn export(pool: &PgPool, profile: Uuid) -> StoreResult<Vec<serde_json::Value>> {
    Ok(sqlx::query(
        "SELECT r.course_name, r.created_at, r.winner = x.side AS won, r.winner = 2 AS tie, p.name AS against,
                x.complete, x.ticks
         FROM race_racers x JOIN races r ON r.id = x.race_id
         JOIN race_racers o ON o.race_id = r.id AND o.side <> x.side JOIN profiles p ON p.id = o.profile_id
         WHERE x.profile_id = $1 AND r.status = 'racing' ORDER BY r.created_at",
    )
    .bind(profile)
    .fetch_all(pool)
    .await?
    .iter()
    .map(|r| {
        serde_json::json!({
            "course": r.get::<String, _>("course_name"),
            "at": r.get::<time::OffsetDateTime, _>("created_at")
                .format(&time::format_description::well_known::Rfc3339)
                .unwrap_or_default(),
            "against": r.get::<String, _>("against"),
            "won": r.get::<bool, _>("won"),
            "tie": r.get::<bool, _>("tie"),
            "finished": r.get::<bool, _>("complete"),
            "ticks": r.get::<i32, _>("ticks"),
        })
    })
    .collect())
}

/// The races API, mounted under `/api`.
pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/races", post(challenge))
        .route("/races/current", get(current))
        .route("/races/record", get(my_record))
        .route("/races/{id}", get(get_race))
        .route("/races/{id}/accept", post(accept))
        .route("/races/{id}/decline", post(decline))
        .route("/races/{id}/rematch", post(rematch))
}
