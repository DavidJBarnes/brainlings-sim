//! Family sign-in: one-time email links for the parent, signed-in devices, kid profiles with
//! picture codes, and which kid is playing on a device.
//!
//! Tokens are random (256 bits) and only their SHA-256 hashes are stored. Picture codes are a
//! convenience so siblings pick their own profile, not a security boundary: the device itself is
//! what the parent signed in.

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use rand::RngCore;
use sha2::{Digest, Sha256};
use sqlx::{PgPool, Row};
use uuid::Uuid;

use crate::mail::Mailer;
use crate::store::StoreResult;

/// How long a sign-in link works.
pub const LINK_MINUTES: i32 = 15;
/// Most sign-in links an email may request per hour.
pub const LINKS_PER_HOUR: i64 = 5;
/// Pictures in a picture code.
pub const CODE_LENGTH: usize = 3;
/// Pictures to choose from (indices 0..PICTURES).
pub const PICTURES: u8 = 9;

/// Why a sign-in step was refused.
#[derive(Debug, PartialEq, Eq)]
pub enum AuthError {
    /// Not an email address.
    BadEmail,
    /// Too many links requested for this email recently.
    TooManyLinks,
    /// The link is unknown, used, or expired.
    BadLink,
    /// A picture code must be [`CODE_LENGTH`] pictures, each below [`PICTURES`].
    BadCode,
    /// The sign-in email couldn't be sent (logged without the address, #127).
    MailFailed,
}

/// A fresh random token and its hash.
#[must_use]
pub fn new_token() -> (String, String) {
    let mut bytes = [0_u8; 32];
    rand::thread_rng().fill_bytes(&mut bytes);
    let raw = URL_SAFE_NO_PAD.encode(bytes);
    let hash = hash_token(&raw);
    (raw, hash)
}

/// Lower-case hex of bytes.
pub(crate) fn hex(bytes: &[u8]) -> String {
    use std::fmt::Write;
    bytes
        .iter()
        .fold(String::with_capacity(bytes.len() * 2), |mut s, b| {
            let _ = write!(s, "{b:02x}");
            s
        })
}

/// The stored form of a token.
#[must_use]
pub fn hash_token(raw: &str) -> String {
    hex(&Sha256::digest(raw.as_bytes()))
}

/// The stored form of a profile's picture code (salted with the profile's id).
///
/// # Errors
/// [`AuthError::BadCode`] when the code isn't [`CODE_LENGTH`] pictures below [`PICTURES`].
pub fn hash_code(profile: Uuid, code: &[u8]) -> Result<String, AuthError> {
    if code.len() != CODE_LENGTH || code.iter().any(|&p| p >= PICTURES) {
        return Err(AuthError::BadCode);
    }
    let mut h = Sha256::new();
    h.update(profile.as_bytes());
    h.update(code);
    Ok(hex(&h.finalize()))
}

/// Normalizes an email (trimmed, lower case); `None` when it isn't one.
#[must_use]
pub fn normalize_email(email: &str) -> Option<String> {
    let e = email.trim().to_lowercase();
    let (user, domain) = e.split_once('@')?;
    (!user.is_empty()
        && domain.contains('.')
        && !domain.starts_with('.')
        && !e.contains(char::is_whitespace))
    .then_some(e)
}

/// Sends a parent a one-time sign-in link to `{public_url}/sign-in?token=…`. Signing in for the
/// first time creates the family.
///
/// # Errors
/// A bad email, too many links, or a storage or mail failure.
pub async fn request_link(
    db: &PgPool,
    mailer: &Mailer,
    public_url: &str,
    email: &str,
) -> StoreResult<Result<(), AuthError>> {
    let Some(email) = normalize_email(email) else {
        return Ok(Err(AuthError::BadEmail));
    };
    sqlx::query("DELETE FROM sign_in_links WHERE expires_at < now() - interval '1 day'")
        .execute(db)
        .await?;
    let recent: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM sign_in_links WHERE email = $1 AND created_at > now() - interval '1 hour'",
    )
    .bind(&email)
    .fetch_one(db)
    .await?;
    if recent >= LINKS_PER_HOUR {
        return Ok(Err(AuthError::TooManyLinks));
    }
    let (raw, hash) = new_token();
    sqlx::query("INSERT INTO sign_in_links (token_hash, email, expires_at) VALUES ($1, $2, now() + make_interval(mins => $3))")
        .bind(hash)
        .bind(&email)
        .bind(LINK_MINUTES)
        .execute(db)
        .await?;
    let link = format!("{}/sign-in?token={raw}", public_url.trim_end_matches('/'));
    // A failed send is the mail service's problem, not storage's; its message never names the
    // address (#127), so it can be logged.
    if let Err(reason) = mailer.send_sign_in(&email, &link).await {
        tracing::error!(%reason, "sign-in email couldn't be sent");
        return Ok(Err(AuthError::MailFailed));
    }
    Ok(Ok(()))
}

/// Uses a sign-in link: signs a new device in to the family (creating the family the first time)
/// and returns the device's token.
///
/// # Errors
/// [`AuthError::BadLink`] for an unknown, used or expired link; storage failures.
pub async fn verify_link(db: &PgPool, raw: &str) -> StoreResult<Result<String, AuthError>> {
    let mut tx = db.begin().await?;
    let Some(row) = sqlx::query(
        "UPDATE sign_in_links SET used_at = now()
         WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now() RETURNING email",
    )
    .bind(hash_token(raw))
    .fetch_optional(&mut *tx)
    .await?
    else {
        return Ok(Err(AuthError::BadLink));
    };
    let email: String = row.get("email");
    let family: Uuid = sqlx::query_scalar(
        "INSERT INTO families (parent_email) VALUES ($1)
         ON CONFLICT (parent_email) DO UPDATE SET parent_email = EXCLUDED.parent_email RETURNING id",
    )
    .bind(&email)
    .fetch_one(&mut *tx)
    .await?;
    let (device, hash) = new_token();
    sqlx::query("INSERT INTO devices (token_hash, family_id) VALUES ($1, $2)")
        .bind(hash)
        .bind(family)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(Ok(device))
}

/// The family a device token is signed in to (and marks the device as seen).
///
/// # Errors
/// Storage failures.
pub async fn device_family(db: &PgPool, raw: &str) -> StoreResult<Option<Uuid>> {
    Ok(device_access(db, raw).await?.map(|(family, _)| family))
}

/// The family of a signed-in device and whether it's a grown-up's (signed in by email) rather
/// than a kid's tablet (joined with a code); `None` when the device isn't signed in.
///
/// # Errors
/// Storage failures.
pub async fn device_access(db: &PgPool, raw: &str) -> StoreResult<Option<(Uuid, bool)>> {
    let row: Option<(Uuid, bool)> = sqlx::query_as(
        "UPDATE devices SET last_seen_at = now() WHERE token_hash = $1 AND revoked_at IS NULL RETURNING family_id, grown_up",
    )
    .bind(hash_token(raw))
    .fetch_optional(db)
    .await?;
    Ok(row)
}

/// Signs a device out (and ends any kid's session on it).
///
/// # Errors
/// Storage failures.
pub async fn sign_out(db: &PgPool, raw: &str) -> StoreResult<()> {
    let hash = hash_token(raw);
    sqlx::query("DELETE FROM profile_sessions WHERE device_token_hash = $1")
        .bind(&hash)
        .execute(db)
        .await?;
    sqlx::query("UPDATE devices SET revoked_at = now() WHERE token_hash = $1")
        .bind(&hash)
        .execute(db)
        .await?;
    Ok(())
}

/// A kid's profile as the family sees it.
#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize)]
#[allow(clippy::struct_excessive_bools)] // Independent grown-up switches, one per control.
pub struct Profile {
    /// Its id.
    pub id: Uuid,
    /// Name or nickname.
    pub name: String,
    /// Colour (`#rrggbb`).
    pub colour: String,
    /// The kid can build courses (Build mode).
    pub can_build: bool,
    /// The kid can use Teach mode (Try is always on).
    pub can_teach: bool,
    /// The kid sees the Stop button in Try.
    pub can_stop: bool,
    /// The kid sees the Camera button.
    pub can_camera: bool,
    /// The kid sees the Sound button.
    pub can_sound: bool,
    /// The kid's joystick sits on the right of the screen (left otherwise).
    pub joystick_right: bool,
}

/// The profile columns, for queries that read a whole profile.
const PROFILE_COLUMNS: &str =
    "id, name, colour, can_build, can_teach, can_stop, can_camera, can_sound, joystick_right";

/// A profile from a row with its columns.
fn profile_row(r: &sqlx::postgres::PgRow) -> Profile {
    Profile {
        id: r.get("id"),
        name: r.get("name"),
        colour: r.get("colour"),
        can_build: r.get("can_build"),
        can_teach: r.get("can_teach"),
        can_stop: r.get("can_stop"),
        can_camera: r.get("can_camera"),
        can_sound: r.get("can_sound"),
        joystick_right: r.get("joystick_right"),
    }
}

/// The family's parent email and kids.
///
/// # Errors
/// Storage failures.
pub async fn family_profiles(db: &PgPool, family: Uuid) -> StoreResult<(String, Vec<Profile>)> {
    let email = sqlx::query_scalar("SELECT parent_email FROM families WHERE id = $1")
        .bind(family)
        .fetch_one(db)
        .await?;
    let profiles = sqlx::query(&format!(
        "SELECT {PROFILE_COLUMNS} FROM profiles WHERE family_id = $1 ORDER BY created_at, name"
    ))
    .bind(family)
    .fetch_all(db)
    .await?
    .iter()
    .map(profile_row)
    .collect();
    Ok((email, profiles))
}

/// Adds a kid to the family with a picture code. `None` when the name is taken or a field is
/// out of range.
///
/// # Errors
/// [`AuthError::BadCode`] for a bad picture code; storage failures.
pub async fn add_profile(
    db: &PgPool,
    family: Uuid,
    name: &str,
    colour: &str,
    code: &[u8],
) -> StoreResult<Result<Option<Profile>, AuthError>> {
    let id = Uuid::new_v4();
    let hash = match hash_code(id, code) {
        Ok(h) => h,
        Err(e) => return Ok(Err(e)),
    };
    let created = sqlx::query(
        "INSERT INTO profiles (id, family_id, name, colour, picture_code_hash) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT DO NOTHING",
    )
    .bind(id)
    .bind(family)
    .bind(name.trim())
    .bind(colour)
    .bind(hash)
    .execute(db)
    .await;
    Ok(Ok(match created {
        Ok(r) if r.rows_affected() == 1 => Some(Profile {
            id,
            name: name.trim().into(),
            colour: colour.into(),
            can_build: false,
            can_teach: false,
            can_stop: false,
            can_camera: false,
            can_sound: false,
            joystick_right: false,
        }),
        _ => None,
    }))
}

/// Changes to what a kid can do (`None` leaves a switch as it is).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Switches {
    /// Can build courses.
    pub can_build: Option<bool>,
    /// Can use Teach.
    pub can_teach: Option<bool>,
    /// Sees the Stop button in Try.
    pub can_stop: Option<bool>,
    /// Sees the Camera button.
    pub can_camera: Option<bool>,
    /// Sees the Sound button.
    pub can_sound: Option<bool>,
    /// Joystick on the right.
    pub joystick_right: Option<bool>,
}

/// Changes a kid's name, colour and/or picture code. `false` when there is no such profile in
/// the family, or the change is refused (a taken name, a bad colour).
///
/// # Errors
/// [`AuthError::BadCode`] for a bad picture code; storage failures.
pub async fn edit_profile(
    db: &PgPool,
    family: Uuid,
    id: Uuid,
    name: Option<&str>,
    colour: Option<&str>,
    code: Option<&[u8]>,
    switches: Switches,
) -> StoreResult<Result<bool, AuthError>> {
    let hash = match code.map(|c| hash_code(id, c)).transpose() {
        Ok(h) => h,
        Err(e) => return Ok(Err(e)),
    };
    let done = sqlx::query(
        "UPDATE profiles SET name = coalesce($3, name), colour = coalesce($4, colour),
                picture_code_hash = coalesce($5, picture_code_hash),
                can_build = coalesce($6, can_build), can_teach = coalesce($7, can_teach),
                can_stop = coalesce($8, can_stop), can_camera = coalesce($9, can_camera),
                can_sound = coalesce($10, can_sound), joystick_right = coalesce($11, joystick_right)
         WHERE id = $1 AND family_id = $2",
    )
    .bind(id)
    .bind(family)
    .bind(name.map(str::trim))
    .bind(colour)
    .bind(hash)
    .bind(switches.can_build)
    .bind(switches.can_teach)
    .bind(switches.can_stop)
    .bind(switches.can_camera)
    .bind(switches.can_sound)
    .bind(switches.joystick_right)
    .execute(db)
    .await;
    Ok(Ok(matches!(done, Ok(r) if r.rows_affected() == 1)))
}

/// Removes a kid (and everything they own). `false` when there is no such profile in the family.
///
/// # Errors
/// Storage failures.
pub async fn remove_profile(db: &PgPool, family: Uuid, id: Uuid) -> StoreResult<bool> {
    let done = sqlx::query("DELETE FROM profiles WHERE id = $1 AND family_id = $2")
        .bind(id)
        .bind(family)
        .execute(db)
        .await?;
    Ok(done.rows_affected() == 1)
}

/// A kid picks their profile on a signed-in device: with the right picture code, returns a token
/// for the kid's session on that device; `None` for a wrong code or a profile not in the family.
///
/// # Errors
/// Storage failures.
pub async fn unlock_profile(
    db: &PgPool,
    device_raw: &str,
    family: Uuid,
    id: Uuid,
    code: &[u8],
) -> StoreResult<Option<String>> {
    let Ok(hash) = hash_code(id, code) else {
        return Ok(None);
    };
    let ok: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM profiles WHERE id = $1 AND family_id = $2 AND picture_code_hash = $3)",
    )
    .bind(id)
    .bind(family)
    .bind(hash)
    .fetch_one(db)
    .await?;
    if !ok {
        return Ok(None);
    }
    let (raw, session) = new_token();
    sqlx::query("INSERT INTO profile_sessions (token_hash, device_token_hash, profile_id) VALUES ($1, $2, $3)")
        .bind(session)
        .bind(hash_token(device_raw))
        .bind(id)
        .execute(db)
        .await?;
    Ok(Some(raw))
}

/// The kid playing on this device, if a profile session is open on it.
///
/// # Errors
/// Storage failures.
pub async fn session_profile(
    db: &PgPool,
    device_raw: &str,
    session_raw: &str,
) -> StoreResult<Option<Profile>> {
    let row = sqlx::query(
        "SELECT p.id, p.name, p.colour, p.can_build, p.can_teach, p.can_stop, p.can_camera, p.can_sound, p.joystick_right
         FROM profile_sessions s JOIN profiles p ON p.id = s.profile_id
         WHERE s.token_hash = $1 AND s.device_token_hash = $2",
    )
    .bind(hash_token(session_raw))
    .bind(hash_token(device_raw))
    .fetch_optional(db)
    .await?;
    Ok(row.as_ref().map(profile_row))
}

/// Ends a kid's session (back to the profile picker).
///
/// # Errors
/// Storage failures.
pub async fn lock_profile(db: &PgPool, session_raw: &str) -> StoreResult<()> {
    sqlx::query("DELETE FROM profile_sessions WHERE token_hash = $1")
        .bind(hash_token(session_raw))
        .execute(db)
        .await?;
    Ok(())
}
