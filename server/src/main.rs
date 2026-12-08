//! Starts the Brainlings server.

use brainlings_server::{config::Config, connect, routes::router, AppState};
use tracing_subscriber::EnvFilter;

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    tracing_subscriber::fmt()
        .with_env_filter(EnvFilter::try_from_default_env().unwrap_or_else(|_| "info".into()))
        .init();
    let config = Config::from_env(|k| std::env::var(k).ok())?;
    let db = connect(&config.database_url).await?;
    let mailer =
        brainlings_server::mail::Mailer::from_setting(&config.mailer, config.mail_from.as_deref())
            .await?;
    // Courses saved before suggested IQs existed get one, in the background (#189).
    let backfill = db.clone();
    tokio::spawn(async move {
        match brainlings_server::suggest::backfill(&backfill).await {
            Ok(n) => tracing::info!(courses = n, "suggested IQs estimated"),
            Err(e) => tracing::error!(error = %e, "estimating suggested IQs failed"),
        }
    });
    let app = router(
        AppState {
            db,
            mailer,
            public_url: config.public_url.clone(),
        },
        &config.web_dir,
    );
    let listener = tokio::net::TcpListener::bind(("0.0.0.0", config.port)).await?;
    tracing::info!(port = config.port, web_dir = %config.web_dir.display(), "brainlings server listening");
    axum::serve(listener, app)
        .with_graceful_shutdown(shutdown())
        .await?;
    Ok(())
}

/// Resolves on Ctrl-C or SIGTERM (what `docker stop` sends), so requests in flight finish.
async fn shutdown() {
    let mut term = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
        .expect("SIGTERM handler");
    tokio::select! {
        _ = tokio::signal::ctrl_c() => {}
        _ = term.recv() => {}
    }
}
