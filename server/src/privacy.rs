//! The parent's control over the family's data (#107): download everything, or delete it all.
//!
//! Both need the parent's own device (signed in by email; kids' tablets get 403). Deleting also needs the parent to type the family's
//! email: it can't be undone, so it shouldn't be one slip of a finger.

use axum::extract::State;
use axum::http::{header, StatusCode};
use axum::response::IntoResponse;
use axum::routing::{get, post};
use axum::{Json, Router};
use axum_extra::extract::cookie::CookieJar;
use brainlings_sim::sensors::OBS_SIZE;
use brainlings_sim::serialize::{brain_to_b64, dataset_to_b64};
use serde::{Deserialize, Serialize};
use sqlx::{PgPool, Row};
use time::OffsetDateTime;
use uuid::Uuid;

use crate::auth::normalize_email;
use crate::routes::{grown_up, removal, ApiError, DEVICE_COOKIE, KID_COOKIE};
use crate::store::{self, StoreResult};
use crate::AppState;

/// Everything stored about a family, as the parent downloads it.
#[derive(Debug, Serialize)]
pub struct FamilyExport {
    /// What this file is.
    pub about: &'static str,
    pub parent_email: String,
    #[serde(with = "time::serde::rfc3339")]
    pub created_at: OffsetDateTime,
    pub kids: Vec<KidExport>,
    /// Devices signed in to the family (no tokens: only when they signed in and were last used).
    pub devices: Vec<DeviceExport>,
}

/// One kid and their things. Their picture code is stored only as a salted hash, so it isn't here.
#[derive(Debug, Serialize)]
pub struct KidExport {
    pub name: String,
    pub colour: String,
    #[serde(with = "time::serde::rfc3339")]
    pub created_at: OffsetDateTime,
    pub settings: Option<serde_json::Value>,
    pub brainlings: Vec<serde_json::Value>,
    pub courses: Vec<serde_json::Value>,
    /// Their races (#167): how many, how many won, and each one's result.
    pub race_record: crate::races::Record,
    pub races: Vec<serde_json::Value>,
    /// Their time trials (#235): each run's course, Brainling and time.
    pub trials: Vec<serde_json::Value>,
    /// When a brother or sister beat their top time (#243).
    pub trial_notices: Vec<serde_json::Value>,
}

/// A signed-in device.
#[derive(Debug, Serialize)]
pub struct DeviceExport {
    #[serde(with = "time::serde::rfc3339")]
    pub signed_in_at: OffsetDateTime,
    #[serde(with = "time::serde::rfc3339")]
    pub last_used_at: OffsetDateTime,
    pub signed_out: bool,
}

/// Gathers everything stored about `family`.
///
/// # Errors
/// Storage failures.
pub async fn export_family(db: &PgPool, family: Uuid) -> StoreResult<FamilyExport> {
    let f = sqlx::query("SELECT parent_email, created_at FROM families WHERE id = $1")
        .bind(family)
        .fetch_one(db)
        .await?;
    let mut kids = Vec::new();
    for p in sqlx::query("SELECT id, name, colour, created_at FROM profiles WHERE family_id = $1 ORDER BY created_at, id")
        .bind(family)
        .fetch_all(db)
        .await?
    {
        let profile: Uuid = p.get("id");
        let settings = sqlx::query("SELECT muted, glow, pads FROM profile_settings WHERE profile_id = $1")
            .bind(profile)
            .fetch_optional(db)
            .await?
            .map(|s| {
                serde_json::json!({ "muted": s.get::<bool, _>("muted"), "glow": s.get::<bool, _>("glow"), "pads": s.get::<bool, _>("pads") })
            });
        let mut brainlings = Vec::new();
        for id in sqlx::query_scalar::<_, Uuid>("SELECT id FROM brainlings WHERE profile_id = $1 ORDER BY created_at, id")
            .bind(profile)
            .fetch_all(db)
            .await?
        {
            // A row deleted meanwhile is simply skipped.
            let iq_history = crate::iq::history(db, id, i64::MAX).await?;
            let look = crate::look::get(db, id).await.ok();
            brainlings.extend(store::load_brainling(db, id).await?.map(|b| {
                serde_json::json!({
                    "name": b.name,
                    "colour": b.colour,
                    "stars": b.stars,
                    "teaches": b.teaches,
                    "brain": brain_to_b64(&b.brain),
                    "lessons": dataset_to_b64(&b.lessons, OBS_SIZE),
                    "iq_history": iq_history,
                    "look": look,
                })
            }));
        }
        let mut courses = Vec::new();
        for r in sqlx::query("SELECT id, in_library FROM courses c WHERE profile_id = $1
                                    AND NOT EXISTS (SELECT 1 FROM races r WHERE r.course_id = c.id)
                                    ORDER BY created_at, id")
            .bind(profile)
            .fetch_all(db)
            .await?
        {
            courses.extend(store::load_course(db, r.get("id")).await?.map(|c| {
                serde_json::json!({
                    "name": c.name,
                    "in_library": r.get::<bool, _>("in_library"),
                    "try_ticks": c.try_ticks,
                    "world": serde_json::from_str::<serde_json::Value>(&c.world.to_json()).unwrap_or_default(),
                })
            }));
        }
        let races = crate::races::export(db, profile).await?;
        let race_record = crate::races::record(db, profile).await?;
        let trials = crate::trials::export(db, profile).await?;
        let trial_notices = crate::trials::export_notices(db, profile).await?;
        kids.push(KidExport {
            name: p.get("name"),
            colour: p.get("colour"),
            created_at: p.get("created_at"),
            settings,
            brainlings,
            courses,
            race_record,
            races,
            trials,
            trial_notices,
        });
    }
    let devices = sqlx::query("SELECT created_at, last_seen_at, revoked_at IS NOT NULL AS signed_out FROM devices WHERE family_id = $1 ORDER BY created_at")
        .bind(family)
        .fetch_all(db)
        .await?
        .iter()
        .map(|d| DeviceExport {
            signed_in_at: d.get("created_at"),
            last_used_at: d.get("last_seen_at"),
            signed_out: d.get("signed_out"),
        })
        .collect();
    Ok(FamilyExport {
        about: "Everything Brainlings stores about your family.",
        parent_email: f.get("parent_email"),
        created_at: f.get("created_at"),
        kids,
        devices,
    })
}

/// Permanently deletes a family: kids, Brainlings, lessons, courses, settings, devices, and any
/// sign-in links sent to the parent's email. Returns false when there was no such family.
///
/// # Errors
/// Storage failures.
pub async fn delete_family(db: &PgPool, family: Uuid) -> StoreResult<bool> {
    let mut tx = db.begin().await?;
    let email: Option<String> =
        sqlx::query_scalar("DELETE FROM families WHERE id = $1 RETURNING parent_email")
            .bind(family)
            .fetch_optional(&mut *tx)
            .await?;
    if let Some(email) = &email {
        sqlx::query("DELETE FROM sign_in_links WHERE email = $1")
            .bind(email)
            .execute(&mut *tx)
            .await?;
    }
    tx.commit().await?;
    Ok(email.is_some())
}

async fn download(
    State(state): State<AppState>,
    jar: CookieJar,
) -> Result<impl IntoResponse, ApiError> {
    let (_, family) = grown_up(&state, &jar).await?;
    let export = export_family(&state.db, family).await?;
    Ok((
        [
            (
                header::CONTENT_DISPOSITION,
                "attachment; filename=\"brainlings-family-data.json\"",
            ),
            (header::CACHE_CONTROL, "no-store"),
        ],
        Json(export),
    ))
}

#[derive(Deserialize)]
struct Confirm {
    /// The family's email, typed by the parent.
    email: String,
}

async fn delete(
    State(state): State<AppState>,
    jar: CookieJar,
    Json(body): Json<Confirm>,
) -> Result<(CookieJar, StatusCode), ApiError> {
    let (_, family) = grown_up(&state, &jar).await?;
    let (email, _) = crate::auth::family_profiles(&state.db, family).await?;
    if normalize_email(&body.email).as_deref() != Some(email.as_str()) {
        return Err(ApiError::Status(StatusCode::BAD_REQUEST));
    }
    delete_family(&state.db, family).await?;
    Ok((
        jar.remove(removal(DEVICE_COOKIE))
            .remove(removal(KID_COOKIE)),
        StatusCode::NO_CONTENT,
    ))
}

/// The privacy routes, mounted under `/api`.
pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/family/export", get(download))
        .route("/family/delete", post(delete))
}
