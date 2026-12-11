//! HTTP routes: the API under `/api`, and the web app for everything else.

use std::path::Path;

use axum::extract::{Path as UrlPath, Query, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, patch, post};
use axum::{Json, Router};
use axum_extra::extract::cookie::{Cookie, CookieJar, SameSite};
use serde::{Deserialize, Serialize};
use tower_http::services::{ServeDir, ServeFile};
use uuid::Uuid;

use crate::auth::{self, AuthError, Profile};
use crate::mail::Mailer;
use crate::store::StoreError;
use crate::AppState;

/// The cookie holding a signed-in device's token.
pub const DEVICE_COOKIE: &str = "bl_device";
/// The cookie holding the playing kid's session on this device.
pub const KID_COOKIE: &str = "bl_kid";
/// How long a device stays signed in (400 days, the most browsers keep a cookie).
pub(crate) const DEVICE_DAYS: i64 = 400;

/// What `/api/health` reports.
#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct Health {
    /// "ok" when the server can serve requests.
    pub status: &'static str,
    /// "ok" when the database answers.
    pub database: &'static str,
    /// Server version.
    pub version: &'static str,
    /// Inputs of the simulation's brains. A tablet whose simulation differs can't share brains or
    /// race fairly with this server, so it checks this first.
    pub brain_inputs: usize,
}

/// Checks the server and its database.
async fn health(State(state): State<AppState>) -> (StatusCode, Json<Health>) {
    let db_ok = sqlx::query_scalar::<_, i32>("SELECT 1")
        .fetch_one(&state.db)
        .await
        .is_ok();
    let body = Health {
        status: if db_ok { "ok" } else { "degraded" },
        database: if db_ok { "ok" } else { "unreachable" },
        version: env!("CARGO_PKG_VERSION"),
        brain_inputs: brainlings_sim::sensors::OBS_SIZE,
    };
    (
        if db_ok {
            StatusCode::OK
        } else {
            StatusCode::SERVICE_UNAVAILABLE
        },
        Json(body),
    )
}

/// A failed request.
pub enum ApiError {
    /// A status with no body.
    Status(StatusCode),
    /// Storage failed (logged; the client sees a 500).
    Store(StoreError),
}

impl From<StoreError> for ApiError {
    fn from(e: StoreError) -> Self {
        ApiError::Store(e)
    }
}

impl From<AuthError> for ApiError {
    fn from(e: AuthError) -> Self {
        ApiError::Status(match e {
            AuthError::TooManyLinks => StatusCode::TOO_MANY_REQUESTS,
            AuthError::BadEmail | AuthError::BadLink | AuthError::BadCode => {
                StatusCode::BAD_REQUEST
            }
            // Not "can't reach Brainlings": the email couldn't go out; try again later.
            AuthError::MailFailed => StatusCode::SERVICE_UNAVAILABLE,
        })
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        match self {
            ApiError::Status(s) => s.into_response(),
            ApiError::Store(e) => {
                tracing::error!(error = %e, "storage failed");
                StatusCode::INTERNAL_SERVER_ERROR.into_response()
            }
        }
    }
}

type ApiResult<T> = Result<T, ApiError>;

pub(crate) fn cookie(
    state: &AppState,
    name: &'static str,
    value: String,
    days: Option<i64>,
) -> Cookie<'static> {
    let mut c = Cookie::build((name, value))
        .path("/")
        .http_only(true)
        .same_site(SameSite::Lax)
        .secure(state.public_url.starts_with("https://"));
    if let Some(d) = days {
        c = c.max_age(time::Duration::days(d));
    }
    c.build()
}

pub(crate) fn removal(name: &'static str) -> Cookie<'static> {
    Cookie::build((name, "")).path("/").build()
}

/// The signed-in device's token and family, or 401.
pub(crate) async fn signed_in(state: &AppState, jar: &CookieJar) -> ApiResult<(String, Uuid)> {
    let (device, family, _) = access(state, jar).await?;
    Ok((device, family))
}

/// The signed-in device's token, family and whether it's a grown-up's device, or 401.
async fn access(state: &AppState, jar: &CookieJar) -> ApiResult<(String, Uuid, bool)> {
    let device = jar
        .get(DEVICE_COOKIE)
        .map(|c| c.value().to_owned())
        .ok_or(ApiError::Status(StatusCode::UNAUTHORIZED))?;
    let (family, grown_up) = auth::device_access(&state.db, &device)
        .await?
        .ok_or(ApiError::Status(StatusCode::UNAUTHORIZED))?;
    Ok((device, family, grown_up))
}

/// Like [`signed_in`], but only on a grown-up's device (signed in by email): a kid's tablet
/// (joined with a code) gets 403.
pub(crate) async fn grown_up(state: &AppState, jar: &CookieJar) -> ApiResult<(String, Uuid)> {
    let (device, family, grown_up) = access(state, jar).await?;
    if grown_up {
        Ok((device, family))
    } else {
        Err(ApiError::Status(StatusCode::FORBIDDEN))
    }
}

#[derive(Deserialize)]
struct EmailBody {
    email: String,
}

/// Sends a sign-in link. Always the same answer for a valid email, so it doesn't reveal whether a
/// family exists.
async fn request_link(
    State(state): State<AppState>,
    Json(body): Json<EmailBody>,
) -> ApiResult<StatusCode> {
    auth::request_link(&state.db, &state.mailer, &state.public_url, &body.email).await??;
    Ok(StatusCode::ACCEPTED)
}

#[derive(Deserialize)]
struct TokenBody {
    token: String,
}

/// Uses a sign-in link: this device is now signed in to the family.
async fn verify_link(
    State(state): State<AppState>,
    jar: CookieJar,
    Json(body): Json<TokenBody>,
) -> ApiResult<(CookieJar, StatusCode)> {
    let device = auth::verify_link(&state.db, &body.token).await??;
    let jar = jar
        .add(cookie(&state, DEVICE_COOKIE, device, Some(DEVICE_DAYS)))
        .remove(removal(KID_COOKIE));
    Ok((jar, StatusCode::NO_CONTENT))
}

/// Signs this device out.
async fn sign_out(
    State(state): State<AppState>,
    jar: CookieJar,
) -> ApiResult<(CookieJar, StatusCode)> {
    if let Some(device) = jar.get(DEVICE_COOKIE) {
        auth::sign_out(&state.db, device.value()).await?;
    }
    Ok((
        jar.remove(removal(DEVICE_COOKIE))
            .remove(removal(KID_COOKIE)),
        StatusCode::NO_CONTENT,
    ))
}

#[derive(Serialize)]
struct FamilyView {
    /// The parent's email: only on a grown-up's device.
    email: Option<String>,
    grown_up: bool,
    profiles: Vec<Profile>,
}

/// The family this device is signed in to.
async fn family(State(state): State<AppState>, jar: CookieJar) -> ApiResult<Json<FamilyView>> {
    let (_, family, grown_up) = access(&state, &jar).await?;
    let (email, profiles) = auth::family_profiles(&state.db, family).await?;
    Ok(Json(FamilyView {
        email: grown_up.then_some(email),
        grown_up,
        profiles,
    }))
}

#[derive(Deserialize)]
struct NewProfile {
    name: String,
    colour: String,
    picture_code: Vec<u8>,
}

/// Adds a kid to the family.
async fn add_profile(
    State(state): State<AppState>,
    jar: CookieJar,
    Json(body): Json<NewProfile>,
) -> ApiResult<(StatusCode, Json<Profile>)> {
    let (_, family) = grown_up(&state, &jar).await?;
    let profile = auth::add_profile(
        &state.db,
        family,
        &body.name,
        &body.colour,
        &body.picture_code,
    )
    .await??
    .ok_or(ApiError::Status(StatusCode::CONFLICT))?;
    Ok((StatusCode::CREATED, Json(profile)))
}

#[derive(Deserialize)]
struct ProfileChange {
    name: Option<String>,
    colour: Option<String>,
    picture_code: Option<Vec<u8>>,
    can_build: Option<bool>,
    can_teach: Option<bool>,
    can_stop: Option<bool>,
    can_camera: Option<bool>,
    can_sound: Option<bool>,
    joystick_right: Option<bool>,
}

/// Changes a kid's name, colour, picture code, or what they can do (Build, Teach).
async fn edit_profile(
    State(state): State<AppState>,
    jar: CookieJar,
    UrlPath(id): UrlPath<Uuid>,
    Json(body): Json<ProfileChange>,
) -> ApiResult<StatusCode> {
    let (_, family) = grown_up(&state, &jar).await?;
    let done = auth::edit_profile(
        &state.db,
        family,
        id,
        body.name.as_deref(),
        body.colour.as_deref(),
        body.picture_code.as_deref(),
        auth::Switches {
            can_build: body.can_build,
            can_teach: body.can_teach,
            can_stop: body.can_stop,
            can_camera: body.can_camera,
            can_sound: body.can_sound,
            joystick_right: body.joystick_right,
        },
    )
    .await??;
    Ok(if done {
        StatusCode::NO_CONTENT
    } else {
        StatusCode::NOT_FOUND
    })
}

/// Removes a kid and everything they own.
async fn remove_profile(
    State(state): State<AppState>,
    jar: CookieJar,
    UrlPath(id): UrlPath<Uuid>,
) -> ApiResult<StatusCode> {
    let (_, family) = grown_up(&state, &jar).await?;
    Ok(if auth::remove_profile(&state.db, family, id).await? {
        StatusCode::NO_CONTENT
    } else {
        StatusCode::NOT_FOUND
    })
}

#[derive(Deserialize)]
struct CodeBody {
    picture_code: Vec<u8>,
}

/// A kid picks their profile with their picture code.
async fn unlock(
    State(state): State<AppState>,
    jar: CookieJar,
    UrlPath(id): UrlPath<Uuid>,
    Json(body): Json<CodeBody>,
) -> ApiResult<(CookieJar, StatusCode)> {
    let (device, family) = signed_in(&state, &jar).await?;
    let session = auth::unlock_profile(&state.db, &device, family, id, &body.picture_code)
        .await?
        .ok_or(ApiError::Status(StatusCode::UNAUTHORIZED))?;
    Ok((
        jar.add(cookie(&state, KID_COOKIE, session, None)),
        StatusCode::NO_CONTENT,
    ))
}

/// The kid stops playing (back to the profile picker).
async fn lock(State(state): State<AppState>, jar: CookieJar) -> ApiResult<(CookieJar, StatusCode)> {
    if let Some(kid) = jar.get(KID_COOKIE) {
        auth::lock_profile(&state.db, kid.value()).await?;
    }
    Ok((jar.remove(removal(KID_COOKIE)), StatusCode::NO_CONTENT))
}

#[derive(Serialize)]
struct Me {
    /// The parent's email: only on a grown-up's device.
    email: Option<String>,
    grown_up: bool,
    profile: Option<Profile>,
}

/// Who is here: the family, and the kid playing (if one picked their profile).
async fn me(State(state): State<AppState>, jar: CookieJar) -> ApiResult<Json<Me>> {
    let (device, family, grown_up) = access(&state, &jar).await?;
    let (email, _) = auth::family_profiles(&state.db, family).await?;
    let profile = match jar.get(KID_COOKIE) {
        Some(kid) => auth::session_profile(&state.db, &device, kid.value()).await?,
        None => None,
    };
    Ok(Json(Me {
        email: grown_up.then_some(email),
        grown_up,
        profile,
    }))
}

#[derive(Deserialize)]
struct MailQuery {
    to: String,
}

/// Development and tests only (the capturing mailer): the last sign-in link sent to an email.
async fn dev_mail(State(state): State<AppState>, Query(q): Query<MailQuery>) -> ApiResult<String> {
    match &state.mailer {
        Mailer::Capture(_) => state
            .mailer
            .last_link(&q.to)
            .ok_or(ApiError::Status(StatusCode::NOT_FOUND)),
        Mailer::Log | Mailer::Ses { .. } => Err(ApiError::Status(StatusCode::NOT_FOUND)),
    }
}

/// Unknown API paths are a plain 404 (never the web app).
async fn api_not_found() -> StatusCode {
    StatusCode::NOT_FOUND
}

/// The whole app: the API, and the web app (served from `web_dir`, with `index.html` for any
/// other path so the single-page app handles it).
pub fn router(state: AppState, web_dir: &Path) -> Router {
    let api = Router::new()
        .route("/health", get(health))
        .route("/auth/request", post(request_link))
        .route("/auth/verify", post(verify_link))
        .route("/auth/sign-out", post(sign_out))
        .route("/family", get(family))
        .route("/me", get(me))
        .route("/profiles", post(add_profile))
        .route("/profiles/lock", post(lock))
        .route("/profiles/{id}", patch(edit_profile).delete(remove_profile))
        .route("/profiles/{id}/unlock", post(unlock))
        .route("/dev/mail", get(dev_mail))
        .merge(crate::play::routes())
        .merge(crate::privacy::routes())
        .merge(crate::pairing::routes())
        .merge(crate::races::routes())
        .merge(crate::trials::routes())
        .merge(crate::iq::routes())
        .fallback(api_not_found);
    let web = ServeDir::new(web_dir).fallback(ServeFile::new(web_dir.join("index.html")));
    Router::new()
        .nest("/api", api)
        .fallback_service(web)
        .layer(tower_http::trace::TraceLayer::new_for_http())
        .with_state(state)
}
