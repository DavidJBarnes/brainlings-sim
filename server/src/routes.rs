//! HTTP routes: the API under `/api`, and the web app for everything else.

use std::path::Path;

use axum::extract::State;
use axum::http::StatusCode;
use axum::routing::get;
use axum::{Json, Router};
use serde::Serialize;
use tower_http::services::{ServeDir, ServeFile};

use crate::AppState;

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

/// Unknown API paths are a plain 404 (never the web app).
async fn api_not_found() -> StatusCode {
    StatusCode::NOT_FOUND
}

/// The whole app: the API, and the web app (served from `web_dir`, with `index.html` for any
/// other path so the single-page app handles it).
pub fn router(state: AppState, web_dir: &Path) -> Router {
    let api = Router::new()
        .route("/health", get(health))
        .fallback(api_not_found);
    let web = ServeDir::new(web_dir).fallback(ServeFile::new(web_dir.join("index.html")));
    Router::new()
        .nest("/api", api)
        .fallback_service(web)
        .layer(tower_http::trace::TraceLayer::new_for_http())
        .with_state(state)
}
