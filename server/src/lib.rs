//! The Brainlings backend: an HTTP API for accounts, cloud saves and races, plus the web app.
//!
//! It runs the same Rust simulation as the tablets (the `brainlings-sim` crate), so anything the
//! server decides — a race result, an IQ score — is exactly what a tablet would compute.

pub mod config;
pub mod routes;
pub mod store;

use sqlx::postgres::{PgPool, PgPoolOptions};

/// Shared state for every request.
#[derive(Clone, Debug)]
pub struct AppState {
    /// Database connection pool.
    pub db: PgPool,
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
