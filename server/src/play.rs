//! What a kid plays with, scoped to the kid playing on this device: their Brainlings (brain,
//! lessons, record), their course library, the course on the arena, and their settings.
//!
//! Everything sent in is checked by the simulation itself (worlds, brains, lessons), and every
//! query is limited to the playing kid's own rows.

use axum::extract::{Path as UrlPath, State};
use axum::http::StatusCode;
use axum::routing::{get, post, put};
use axum::{Json, Router};
use axum_extra::extract::cookie::CookieJar;
use brainlings_sim::mlp::{Mlp, ARCHITECTURE};
use brainlings_sim::sensors::OBS_SIZE;
use brainlings_sim::serialize::{brain_from_b64, brain_to_b64, dataset_from_b64, dataset_to_b64};
use brainlings_sim::train::{Dataset, DATASET_CAP, WAIT_FACTOR, WEIGHT_CORRECTION};
use brainlings_sim::world::World;
use serde::{Deserialize, Serialize};
use sqlx::{PgPool, Row};
use uuid::Uuid;

use crate::auth;
use crate::routes::{ApiError, DEVICE_COOKIE, KID_COOKIE};
use crate::store::{self, StoreResult, StoredBrainling, StoredCourse};
use crate::AppState;

type ApiResult<T> = Result<T, ApiError>;

/// The kid playing on this device, or 401.
pub(crate) async fn playing(state: &AppState, jar: &CookieJar) -> ApiResult<Uuid> {
    let unauthorized = || ApiError::Status(StatusCode::UNAUTHORIZED);
    let device = jar
        .get(DEVICE_COOKIE)
        .ok_or_else(unauthorized)?
        .value()
        .to_owned();
    let kid = jar
        .get(KID_COOKIE)
        .ok_or_else(unauthorized)?
        .value()
        .to_owned();
    auth::device_family(&state.db, &device)
        .await?
        .ok_or_else(unauthorized)?;
    let profile = auth::session_profile(&state.db, &device, &kid)
        .await?
        .ok_or_else(unauthorized)?;
    Ok(profile.id)
}

fn bad(_: impl std::fmt::Display) -> ApiError {
    ApiError::Status(StatusCode::BAD_REQUEST)
}

fn not_found() -> ApiError {
    ApiError::Status(StatusCode::NOT_FOUND)
}

async fn owns(db: &PgPool, table: &str, profile: Uuid, id: Uuid) -> StoreResult<bool> {
    // `table` is one of two literals below, never user input.
    let sql = format!("SELECT EXISTS (SELECT 1 FROM {table} WHERE id = $1 AND profile_id = $2)");
    Ok(sqlx::query_scalar(&sql)
        .bind(id)
        .bind(profile)
        .fetch_one(db)
        .await?)
}

fn to_i32(v: u32) -> ApiResult<i32> {
    i32::try_from(v).map_err(bad)
}

// ---- Brainlings ------------------------------------------------------------------------------

/// A Brainling in a list (no brain or lessons).
#[derive(Debug, Serialize)]
pub struct BrainlingSummary {
    id: Uuid,
    name: String,
    colour: String,
    stars: i32,
    teaches: i32,
    practiced: i32,
    /// Its latest IQ (null before its first test).
    iq: Option<i32>,
}

/// A whole Brainling, as the game holds it (brain and lessons in the simulation's base64 formats).
#[derive(Debug, Serialize, Deserialize)]
pub struct BrainlingBody {
    #[serde(default)]
    id: Option<Uuid>,
    name: String,
    colour: String,
    brain: String,
    #[serde(default)]
    lessons: String,
    #[serde(default)]
    stars: u32,
    #[serde(default)]
    teaches: u32,
    #[serde(default)]
    practiced: u32,
    /// Its latest IQ, and its recent IQ tests (the server's; never sent in).
    #[serde(default, skip_deserializing)]
    iq: Option<i32>,
    #[serde(default, skip_deserializing)]
    iq_history: Vec<crate::iq::IqPoint>,
    /// Its look (#206): body, eyes and hat.
    #[serde(flatten, default)]
    look: crate::look::Look,
}

fn decode_brain(b64: &str) -> ApiResult<Mlp> {
    brain_from_b64(b64, &ARCHITECTURE).map_err(bad)
}

fn decode_lessons(b64: &str) -> ApiResult<Dataset> {
    dataset_from_b64(b64, OBS_SIZE).map_err(bad)
}

async fn list_brainlings(
    State(state): State<AppState>,
    jar: CookieJar,
) -> ApiResult<Json<Vec<BrainlingSummary>>> {
    let profile = playing(&state, &jar).await?;
    let rows = sqlx::query(&format!(
        "SELECT b.id, b.name, b.colour, b.stars, b.teaches, b.practiced, {} AS iq
         FROM brainlings b WHERE b.profile_id = $1 ORDER BY b.created_at, b.id",
        crate::iq::steady_column("b.id")
    ))
    .bind(profile)
    .fetch_all(&state.db)
    .await
    .map_err(store::StoreError::from)?;
    Ok(Json(
        rows.iter()
            .map(|r| BrainlingSummary {
                id: r.get("id"),
                name: r.get("name"),
                colour: r.get("colour"),
                stars: r.get("stars"),
                teaches: r.get("teaches"),
                practiced: r.get("practiced"),
                iq: r.get("iq"),
            })
            .collect(),
    ))
}

async fn create_brainling(
    State(state): State<AppState>,
    jar: CookieJar,
    Json(b): Json<BrainlingBody>,
) -> ApiResult<(StatusCode, Json<serde_json::Value>)> {
    let profile = playing(&state, &jar).await?;
    if !b.look.valid() {
        return Err(bad("unknown look"));
    }
    let stored = StoredBrainling {
        name: b.name,
        colour: b.colour,
        brain: decode_brain(&b.brain)?,
        lessons: decode_lessons(&b.lessons)?,
        stars: b.stars,
        teaches: b.teaches,
        practiced: b.practiced,
    };
    let id = store::save_brainling(&state.db, profile, &stored)
        .await
        .map_err(|_| bad("refused"))?;
    crate::look::set(&state.db, id, &b.look).await?;
    // Not IQ-tested yet (#229): the tablet measures IQ only after training, so the server tests only
    // brains that change after creation, and both average the same tests.
    Ok((StatusCode::CREATED, Json(serde_json::json!({ "id": id }))))
}

async fn get_brainling(
    State(state): State<AppState>,
    jar: CookieJar,
    UrlPath(id): UrlPath<Uuid>,
) -> ApiResult<Json<BrainlingBody>> {
    let profile = playing(&state, &jar).await?;
    if !owns(&state.db, "brainlings", profile, id).await? {
        return Err(not_found());
    }
    let b = store::load_brainling(&state.db, id)
        .await?
        .ok_or_else(not_found)?;
    Ok(Json(BrainlingBody {
        id: Some(id),
        name: b.name,
        colour: b.colour,
        brain: brain_to_b64(&b.brain),
        lessons: dataset_to_b64(&b.lessons, OBS_SIZE),
        stars: b.stars,
        teaches: b.teaches,
        practiced: b.practiced,
        iq: crate::iq::latest(&state.db, id).await?,
        iq_history: crate::iq::history(&state.db, id, crate::iq::HISTORY).await?,
        look: crate::look::get(&state.db, id).await?,
    }))
}

/// Changes to a Brainling's details or brain (lessons go through the lessons endpoints).
#[derive(Debug, Deserialize)]
pub struct BrainlingChange {
    name: Option<String>,
    colour: Option<String>,
    brain: Option<String>,
    stars: Option<u32>,
    teaches: Option<u32>,
    practiced: Option<u32>,
    /// Its look (#206); each part one of the known choices.
    body: Option<String>,
    eyes: Option<String>,
    hat: Option<String>,
}

async fn change_brainling(
    State(state): State<AppState>,
    jar: CookieJar,
    UrlPath(id): UrlPath<Uuid>,
    Json(c): Json<BrainlingChange>,
) -> ApiResult<StatusCode> {
    let profile = playing(&state, &jar).await?;
    let brain = c
        .brain
        .as_deref()
        .map(decode_brain)
        .transpose()?
        .map(|b| store::brain_bytes(&b));
    let opt = |v: Option<u32>| v.map(to_i32).transpose();
    // A part that isn't a known choice is refused (the database checks it too).
    let known = |v: &Option<String>, all: &[&str]| v.as_deref().is_none_or(|v| all.contains(&v));
    if !(known(&c.body, &crate::look::BODIES)
        && known(&c.eyes, &crate::look::EYES)
        && known(&c.hat, &crate::look::HATS))
    {
        return Err(bad("unknown look"));
    }
    let done = sqlx::query(
        "UPDATE brainlings SET name = coalesce($3, name), colour = coalesce($4, colour), brain = coalesce($5, brain),
                stars = coalesce($6, stars), teaches = coalesce($7, teaches), practiced = coalesce($8, practiced),
                body = coalesce($9, body), eyes = coalesce($10, eyes), hat = coalesce($11, hat), updated_at = now()
         WHERE id = $1 AND profile_id = $2",
    )
    .bind(id)
    .bind(profile)
    .bind(c.name)
    .bind(c.colour)
    .bind(brain.as_deref())
    .bind(opt(c.stars)?)
    .bind(opt(c.teaches)?)
    .bind(opt(c.practiced)?)
    .bind(c.body)
    .bind(c.eyes)
    .bind(c.hat)
    .execute(&state.db)
    .await;
    match done {
        Ok(r) if r.rows_affected() == 1 => {
            // A new brain: its IQ is tested in the background.
            if brain.is_some() {
                crate::iq::schedule(&state.db, id);
            }
            Ok(StatusCode::NO_CONTENT)
        }
        Ok(_) => Err(not_found()),
        Err(_) => Err(bad("refused")),
    }
}

#[derive(Debug, Deserialize)]
struct LessonsBody {
    lessons: String,
}

/// Appends lessons (or replaces them all), then keeps the newest [`DATASET_CAP`], dropping the
/// oldest non-corrections first, the same rule as the simulation's dataset.
async fn write_lessons(
    state: &AppState,
    jar: &CookieJar,
    id: Uuid,
    body: &LessonsBody,
    replace: bool,
) -> ApiResult<StatusCode> {
    let profile = playing(state, jar).await?;
    let lessons = decode_lessons(&body.lessons)?;
    if !owns(&state.db, "brainlings", profile, id).await? {
        return Err(not_found());
    }
    let mut tx = state.db.begin().await.map_err(store::StoreError::from)?;
    if replace {
        sqlx::query("DELETE FROM lesson_samples WHERE brainling_id = $1")
            .bind(id)
            .execute(&mut *tx)
            .await
            .map_err(store::StoreError::from)?;
    }
    let next: i32 = sqlx::query_scalar(
        "SELECT coalesce(max(seq) + 1, 0) FROM lesson_samples WHERE brainling_id = $1",
    )
    .bind(id)
    .fetch_one(&mut *tx)
    .await
    .map_err(store::StoreError::from)?;
    store::write_lessons(&mut tx, id, &lessons, next).await?;
    cap_lessons(&mut tx, id, DATASET_CAP).await?;
    tx.commit().await.map_err(store::StoreError::from)?;
    Ok(StatusCode::NO_CONTENT)
}

/// Keeps a Brainling's newest `cap` lessons: drops the oldest non-corrections first, then the
/// oldest of any kind (the simulation's dataset rule).
///
/// # Errors
/// Storage failures.
pub async fn cap_lessons(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    id: Uuid,
    cap: usize,
) -> StoreResult<()> {
    sqlx::query(
        "DELETE FROM lesson_samples WHERE brainling_id = $1 AND seq IN (
             SELECT seq FROM lesson_samples WHERE brainling_id = $1
             ORDER BY (weight IN ($2, $3)), seq
             LIMIT greatest((SELECT count(*) FROM lesson_samples WHERE brainling_id = $1) - $4, 0))",
    )
    .bind(id)
    .bind(WEIGHT_CORRECTION)
    .bind(WEIGHT_CORRECTION * WAIT_FACTOR)
    .bind(i64::try_from(cap).unwrap_or(i64::MAX))
    .execute(&mut **tx)
    .await?;
    Ok(())
}

async fn append_lessons(
    State(state): State<AppState>,
    jar: CookieJar,
    UrlPath(id): UrlPath<Uuid>,
    Json(b): Json<LessonsBody>,
) -> ApiResult<StatusCode> {
    write_lessons(&state, &jar, id, &b, false).await
}

async fn replace_lessons(
    State(state): State<AppState>,
    jar: CookieJar,
    UrlPath(id): UrlPath<Uuid>,
    Json(b): Json<LessonsBody>,
) -> ApiResult<StatusCode> {
    write_lessons(&state, &jar, id, &b, true).await
}

async fn delete_brainling(
    State(state): State<AppState>,
    jar: CookieJar,
    UrlPath(id): UrlPath<Uuid>,
) -> ApiResult<StatusCode> {
    let profile = playing(&state, &jar).await?;
    let done = sqlx::query("DELETE FROM brainlings WHERE id = $1 AND profile_id = $2")
        .bind(id)
        .bind(profile)
        .execute(&state.db)
        .await
        .map_err(store::StoreError::from)?;
    if done.rows_affected() == 1 {
        Ok(StatusCode::NO_CONTENT)
    } else {
        Err(not_found())
    }
}

// ---- courses ---------------------------------------------------------------------------------

/// A course as the game sends and receives it (the world as the simulation's JSON).
#[derive(Debug, Serialize, Deserialize)]
pub struct CourseBody {
    #[serde(default)]
    id: Option<Uuid>,
    name: String,
    try_ticks: u32,
    world: String,
}

fn parse_course(c: CourseBody) -> ApiResult<StoredCourse> {
    let mut world = World::from_json(&c.world).map_err(bad)?;
    // Saved as built: nothing held, no goal progress, doors closed.
    world.brainling.holding = None;
    world.reset_goal();
    Ok(StoredCourse {
        name: c.name,
        try_ticks: c.try_ticks,
        world,
    })
}

pub(crate) fn course_body(id: Uuid, c: StoredCourse) -> CourseBody {
    CourseBody {
        id: Some(id),
        name: c.name,
        try_ticks: c.try_ticks,
        world: c.world.to_json(),
    }
}

/// A course in the family library: who made it, and whether it's the playing kid's own (only the
/// kid who made a course can rename or delete it).
#[derive(Debug, Serialize)]
struct CourseSummary {
    id: Uuid,
    name: String,
    by: String,
    mine: bool,
    /// The IQ a Brainling usually needs to complete it (#189); null until estimated.
    suggested_iq: Option<i32>,
    /// Even the strongest reference Brainling couldn't: shown as that IQ with a plus ("IQ 102+").
    suggested_plus: bool,
}

/// True when the playing kid may load course `id`: any library course in their family, or their own
/// arena course.
pub(crate) async fn can_load(db: &PgPool, profile: Uuid, id: Uuid) -> StoreResult<bool> {
    Ok(sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM courses c JOIN profiles p ON p.id = c.profile_id
                         WHERE c.id = $1
                           AND p.family_id = (SELECT family_id FROM profiles WHERE id = $2)
                           AND (c.in_library OR c.profile_id = $2))",
    )
    .bind(id)
    .bind(profile)
    .fetch_one(db)
    .await?)
}

async fn list_courses(
    State(state): State<AppState>,
    jar: CookieJar,
) -> ApiResult<Json<Vec<CourseSummary>>> {
    let profile = playing(&state, &jar).await?;
    // The whole family's library (#146).
    let rows = sqlx::query(
        "SELECT c.id, c.name, p.name AS by, c.profile_id = $1 AS mine, c.suggested_iq, c.suggested_plus
         FROM courses c JOIN profiles p ON p.id = c.profile_id
         WHERE c.in_library AND p.family_id = (SELECT family_id FROM profiles WHERE id = $1)
         ORDER BY c.created_at, c.id",
    )
    .bind(profile)
    .fetch_all(&state.db)
    .await
    .map_err(store::StoreError::from)?;
    Ok(Json(
        rows.iter()
            .map(|r| CourseSummary {
                id: r.get("id"),
                name: r.get("name"),
                by: r.get("by"),
                mine: r.get("mine"),
                suggested_iq: r.get("suggested_iq"),
                suggested_plus: r.get("suggested_plus"),
            })
            .collect(),
    ))
}

async fn create_course(
    State(state): State<AppState>,
    jar: CookieJar,
    Json(c): Json<CourseBody>,
) -> ApiResult<(StatusCode, Json<serde_json::Value>)> {
    let profile = playing(&state, &jar).await?;
    let course = parse_course(c)?;
    let id = store::save_course(&state.db, profile, &course)
        .await
        .map_err(|_| bad("refused"))?;
    crate::suggest::schedule(&state.db, id);
    Ok((StatusCode::CREATED, Json(serde_json::json!({ "id": id }))))
}

async fn get_course(
    State(state): State<AppState>,
    jar: CookieJar,
    UrlPath(id): UrlPath<Uuid>,
) -> ApiResult<Json<CourseBody>> {
    let profile = playing(&state, &jar).await?;
    if !can_load(&state.db, profile, id).await? {
        return Err(not_found());
    }
    let c = store::load_course(&state.db, id)
        .await?
        .ok_or_else(not_found)?;
    Ok(Json(course_body(id, c)))
}

async fn update_course(
    State(state): State<AppState>,
    jar: CookieJar,
    UrlPath(id): UrlPath<Uuid>,
    Json(c): Json<CourseBody>,
) -> ApiResult<StatusCode> {
    let profile = playing(&state, &jar).await?;
    let course = parse_course(c)?;
    if !owns(&state.db, "courses", profile, id).await? {
        return Err(not_found());
    }
    store::update_course(&state.db, id, &course)
        .await
        .map_err(|_| bad("refused"))?;
    crate::suggest::schedule(&state.db, id);
    Ok(StatusCode::NO_CONTENT)
}

async fn delete_course(
    State(state): State<AppState>,
    jar: CookieJar,
    UrlPath(id): UrlPath<Uuid>,
) -> ApiResult<StatusCode> {
    let profile = playing(&state, &jar).await?;
    let done = sqlx::query("DELETE FROM courses WHERE id = $1 AND profile_id = $2")
        .bind(id)
        .bind(profile)
        .execute(&state.db)
        .await
        .map_err(store::StoreError::from)?;
    if done.rows_affected() == 1 {
        Ok(StatusCode::NO_CONTENT)
    } else {
        Err(not_found())
    }
}

// ---- what the kid is in the middle of --------------------------------------------------------

/// Settings and which Brainling is active.
#[derive(Debug, Serialize, Deserialize, Default)]
pub struct Settings {
    #[serde(default)]
    muted: bool,
    #[serde(default = "yes")]
    glow: bool,
    #[serde(default)]
    pads: bool,
    #[serde(default)]
    active_brainling: Option<Uuid>,
}

const fn yes() -> bool {
    true
}

#[derive(Debug, Serialize)]
struct Current {
    settings: Settings,
    course: Option<CourseBody>,
}

async fn ensure_settings(db: &PgPool, profile: Uuid) -> StoreResult<()> {
    sqlx::query("INSERT INTO profile_settings (profile_id) VALUES ($1) ON CONFLICT DO NOTHING")
        .bind(profile)
        .execute(db)
        .await?;
    Ok(())
}

async fn get_current(State(state): State<AppState>, jar: CookieJar) -> ApiResult<Json<Current>> {
    let profile = playing(&state, &jar).await?;
    ensure_settings(&state.db, profile).await?;
    let r = sqlx::query("SELECT muted, glow, pads, active_brainling, current_course FROM profile_settings WHERE profile_id = $1")
        .bind(profile)
        .fetch_one(&state.db)
        .await
        .map_err(store::StoreError::from)?;
    let course = match r.get::<Option<Uuid>, _>("current_course") {
        Some(id) => store::load_course(&state.db, id)
            .await?
            .map(|c| course_body(id, c)),
        None => None,
    };
    Ok(Json(Current {
        settings: Settings {
            muted: r.get("muted"),
            glow: r.get("glow"),
            pads: r.get("pads"),
            active_brainling: r.get("active_brainling"),
        },
        course,
    }))
}

async fn put_settings(
    State(state): State<AppState>,
    jar: CookieJar,
    Json(s): Json<Settings>,
) -> ApiResult<StatusCode> {
    let profile = playing(&state, &jar).await?;
    if let Some(b) = s.active_brainling {
        if !owns(&state.db, "brainlings", profile, b).await? {
            return Err(not_found());
        }
    }
    ensure_settings(&state.db, profile).await?;
    sqlx::query(
        "UPDATE profile_settings SET muted = $2, glow = $3, pads = $4, active_brainling = $5, updated_at = now()
         WHERE profile_id = $1",
    )
    .bind(profile)
    .bind(s.muted)
    .bind(s.glow)
    .bind(s.pads)
    .bind(s.active_brainling)
    .execute(&state.db)
    .await
    .map_err(store::StoreError::from)?;
    Ok(StatusCode::NO_CONTENT)
}

/// Saves the course on the arena (kept out of the library).
async fn put_current_course(
    State(state): State<AppState>,
    jar: CookieJar,
    Json(c): Json<CourseBody>,
) -> ApiResult<StatusCode> {
    let profile = playing(&state, &jar).await?;
    let course = parse_course(c)?;
    ensure_settings(&state.db, profile).await?;
    let current: Option<Uuid> =
        sqlx::query_scalar("SELECT current_course FROM profile_settings WHERE profile_id = $1")
            .bind(profile)
            .fetch_one(&state.db)
            .await
            .map_err(store::StoreError::from)?;
    let refused = |_| bad("refused");
    if let Some(id) = current {
        store::update_course(&state.db, id, &course)
            .await
            .map_err(refused)?;
    } else {
        let id = store::save_course(&state.db, profile, &course)
            .await
            .map_err(refused)?;
        sqlx::query("UPDATE courses SET in_library = false WHERE id = $1")
            .bind(id)
            .execute(&state.db)
            .await
            .map_err(store::StoreError::from)?;
        sqlx::query("UPDATE profile_settings SET current_course = $2 WHERE profile_id = $1")
            .bind(profile)
            .bind(id)
            .execute(&state.db)
            .await
            .map_err(store::StoreError::from)?;
    }
    Ok(StatusCode::NO_CONTENT)
}

/// The play API, mounted under `/api`.
pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/brainlings", get(list_brainlings).post(create_brainling))
        .route(
            "/brainlings/{id}",
            get(get_brainling)
                .patch(change_brainling)
                .delete(delete_brainling),
        )
        .route(
            "/brainlings/{id}/lessons",
            post(append_lessons).put(replace_lessons),
        )
        .route("/courses", get(list_courses).post(create_course))
        .route(
            "/courses/{id}",
            get(get_course).put(update_course).delete(delete_course),
        )
        .route("/current", get(get_current))
        .route("/current/settings", put(put_settings))
        .route("/current/course", put(put_current_course))
}
