//! The Brainlings backend: an HTTP API for accounts, cloud saves and races, plus the web app.
//!
//! It runs the same Rust simulation as the tablets (the `brainlings-sim` crate), so anything the
//! server decides — a race result, an IQ score — is exactly what a tablet would compute.

pub mod auth;
pub mod config;
pub mod iq;
pub mod look;
pub mod mail;
pub mod pairing;
pub mod play;
pub mod privacy;
pub mod races;
pub mod routes;
pub mod store;
pub mod suggest;
pub mod trials;

use sqlx::postgres::{PgPool, PgPoolOptions};

/// Shared state for every request.
#[derive(Clone, Debug)]
pub struct AppState {
    /// Database connection pool.
    pub db: PgPool,
    /// Sends sign-in emails.
    pub mailer: mail::Mailer,
    /// Public address of the site (sign-in links point here; https means secure cookies).
    pub public_url: String,
}

/// Connects to Postgres and applies any pending migrations.
///
/// # Errors
/// Returns an error when the database can't be reached or a migration fails.
pub async fn connect(database_url: &str) -> Result<PgPool, sqlx::Error> {
    let db = PgPoolOptions::new()
        .max_connections(10)
        .connect(database_url)
        .await?;
    sqlx::migrate!("./migrations").run(&db).await?;
    Ok(db)
}
