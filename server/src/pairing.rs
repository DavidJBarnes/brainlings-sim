//! Kids' tablets join the family with a one-time code (#130): the parent makes a code on their own
//! device, and the tablet claims it. No email is needed on the tablet.
//!
//! A grown-up can also play as one of their kids on their own device ("Play now").
//!
//! A tablet that joins this way is a kid's device: it plays, but every grown-up action (managing
//! kids, downloading or deleting the family's data, making codes) refuses it.

use axum::extract::State;
use axum::http::StatusCode;
use axum::routing::post;
use axum::{Json, Router};
use axum_extra::extract::cookie::CookieJar;
use rand::Rng;
use serde::{Deserialize, Serialize};
use sqlx::PgPool;
use uuid::Uuid;

use crate::auth::{hash_token, new_token};
use crate::routes::{cookie, grown_up, ApiError, DEVICE_COOKIE, DEVICE_DAYS, KID_COOKIE};
use crate::store::StoreResult;
use crate::AppState;

/// Letters and digits that can't be mistaken for each other (no 0/O, 1/I/L).
pub const ALPHABET: &[u8] = b"ABCDEFGHJKMNPQRSTUVWXYZ23456789";
/// Characters in a code (31^6 is about 887 million codes).
pub const CODE_CHARS: usize = 6;
/// How long a code works.
pub const CODE_MINUTES: i32 = 10;
/// Wrong codes allowed across the whole site per 10 minutes, so guessing gets nowhere.
pub const FAILURES_PER_10_MINUTES: i64 = 30;

/// A new code, shown as `ABC-DEF`.
#[must_use]
pub fn new_code() -> String {
    let mut rng = rand::thread_rng();
    let chars: String = (0..CODE_CHARS)
        .map(|_| char::from(ALPHABET[rng.gen_range(0..ALPHABET.len())]))
        .collect();
    format!("{}-{}", &chars[..3], &chars[3..])
}

/// A typed code as stored (upper case, letters and digits only), so `abc def` matches `ABC-DEF`.
#[must_use]
pub fn normalize_code(code: &str) -> String {
    code.chars()
        .filter(char::is_ascii_alphanumeric)
        .map(|c| c.to_ascii_uppercase())
        .collect()
}

/// Why a claim failed.
#[derive(Debug, PartialEq, Eq)]
pub enum ClaimError {
    /// Unknown, used or expired.
    BadCode,
    /// Too many wrong codes lately.
    TooMany,
}

/// Makes a code for `family`'s next tablet, for one kid or (`None`) a shared tablet. Returns
/// `None` when the kid isn't in the family.
///
/// # Errors
/// Storage failures.
pub async fn create_code(
    db: &PgPool,
    family: Uuid,
    profile: Option<Uuid>,
) -> StoreResult<Option<String>> {
    if let Some(p) = profile {
        let ours: bool = sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM profiles WHERE id = $1 AND family_id = $2)",
        )
        .bind(p)
        .bind(family)
        .fetch_one(db)
        .await?;
        if !ours {
            return Ok(None);
        }
    }
    sqlx::query("DELETE FROM device_pairings WHERE expires_at < now() - interval '1 day'")
        .execute(db)
        .await?;
    let code = new_code();
    sqlx::query(
        "INSERT INTO device_pairings (code_hash, family_id, profile_id, expires_at)
         VALUES ($1, $2, $3, now() + make_interval(mins => $4))",
    )
    .bind(hash_token(&normalize_code(&code)))
    .bind(family)
    .bind(profile)
    .bind(CODE_MINUTES)
    .execute(db)
    .await?;
    Ok(Some(code))
}

/// Uses a code: signs a new kid's device in to the family. Returns the device token, and a kid
/// session token when the code was made for one kid.
///
/// # Errors
/// Storage failures.
pub async fn claim_code(
    db: &PgPool,
    code: &str,
) -> StoreResult<Result<(String, Option<String>), ClaimError>> {
    sqlx::query("DELETE FROM pairing_failures WHERE at < now() - interval '1 hour'")
        .execute(db)
        .await?;
    let recent: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM pairing_failures WHERE at > now() - interval '10 minutes'",
    )
    .fetch_one(db)
    .await?;
    if recent >= FAILURES_PER_10_MINUTES {
        return Ok(Err(ClaimError::TooMany));
    }
    let mut tx = db.begin().await?;
    let found: Option<(Uuid, Option<Uuid>)> = sqlx::query_as(
        "UPDATE device_pairings SET used_at = now()
         WHERE code_hash = $1 AND used_at IS NULL AND expires_at > now()
         RETURNING family_id, profile_id",
    )
    .bind(hash_token(&normalize_code(code)))
    .fetch_optional(&mut *tx)
    .await?;
    let Some((family, profile)) = found else {
        drop(tx);
        sqlx::query("INSERT INTO pairing_failures DEFAULT VALUES")
            .execute(db)
            .await?;
        return Ok(Err(ClaimError::BadCode));
    };
    let (device, device_hash) = new_token();
    sqlx::query("INSERT INTO devices (token_hash, family_id, grown_up) VALUES ($1, $2, false)")
        .bind(&device_hash)
        .bind(family)
        .execute(&mut *tx)
        .await?;
    let mut session = None;
    if let Some(p) = profile {
        let (raw, hash) = new_token();
        sqlx::query(
            "INSERT INTO profile_sessions (token_hash, device_token_hash, profile_id) VALUES ($1, $2, $3)",
        )
        .bind(hash)
        .bind(&device_hash)
        .bind(p)
        .execute(&mut *tx)
        .await?;
        session = Some(raw);
    }
    tx.commit().await?;
    Ok(Ok((device, session)))
}

#[derive(Deserialize)]
struct NewCode {
    /// The kid the tablet is for; absent for a shared tablet.
    #[serde(default)]
    profile_id: Option<Uuid>,
}

#[derive(Serialize)]
struct CodeView {
    code: String,
    minutes: i32,
}

async fn create(
    State(state): State<AppState>,
    jar: CookieJar,
    Json(body): Json<NewCode>,
) -> Result<(StatusCode, Json<CodeView>), ApiError> {
    let (_, family) = grown_up(&state, &jar).await?;
    let code = create_code(&state.db, family, body.profile_id)
        .await?
        .ok_or(ApiError::Status(StatusCode::NOT_FOUND))?;
    Ok((
        StatusCode::CREATED,
        Json(CodeView {
            code,
            minutes: CODE_MINUTES,
        }),
    ))
}

#[derive(Deserialize)]
struct Claim {
    code: String,
}

async fn claim(
    State(state): State<AppState>,
    jar: CookieJar,
    Json(body): Json<Claim>,
) -> Result<(CookieJar, StatusCode), ApiError> {
    let (device, session) = match claim_code(&state.db, &body.code).await? {
        Ok(tokens) => tokens,
        Err(ClaimError::BadCode) => return Err(ApiError::Status(StatusCode::BAD_REQUEST)),
        Err(ClaimError::TooMany) => return Err(ApiError::Status(StatusCode::TOO_MANY_REQUESTS)),
    };
    let mut jar = jar.add(cookie(&state, DEVICE_COOKIE, device, Some(DEVICE_DAYS)));
    jar = match session {
        Some(s) => jar.add(cookie(&state, KID_COOKIE, s, None)),
        None => jar.remove(crate::routes::removal(KID_COOKIE)),
    };
    Ok((jar, StatusCode::NO_CONTENT))
}

/// Starts a kid's session on the grown-up's own device without the picture code ("Play now"), so
/// a parent can play as, or test as, one of their kids.
///
/// # Errors
/// Storage failures. Returns `None` when the kid isn't in the family.
pub async fn play_as(
    db: &PgPool,
    device_raw: &str,
    family: Uuid,
    profile: Uuid,
) -> StoreResult<Option<String>> {
    let ours: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM profiles WHERE id = $1 AND family_id = $2)",
    )
    .bind(profile)
    .bind(family)
    .fetch_one(db)
    .await?;
    if !ours {
        return Ok(None);
    }
    let (raw, hash) = new_token();
    sqlx::query(
        "INSERT INTO profile_sessions (token_hash, device_token_hash, profile_id) VALUES ($1, $2, $3)",
    )
    .bind(hash)
    .bind(hash_token(device_raw))
    .bind(profile)
    .execute(db)
    .await?;
    Ok(Some(raw))
}

async fn play(
    State(state): State<AppState>,
    jar: CookieJar,
    axum::extract::Path(id): axum::extract::Path<Uuid>,
) -> Result<(CookieJar, StatusCode), ApiError> {
    let (device, family) = grown_up(&state, &jar).await?;
    let session = play_as(&state.db, &device, family, id)
        .await?
        .ok_or(ApiError::Status(StatusCode::NOT_FOUND))?;
    Ok((
        jar.add(cookie(&state, KID_COOKIE, session, None)),
        StatusCode::NO_CONTENT,
    ))
}

/// The pairing routes, mounted under `/api`.
pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/pairings", post(create))
        .route("/pairings/claim", post(claim))
        .route("/profiles/{id}/play", post(play))
}
