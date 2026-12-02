//! End-to-end tests against a real Postgres (`DATABASE_URL`, e.g. the CI service container or
//! `docker compose up db`).

use axum::body::Body;
use axum::http::{Request, StatusCode};
use brainlings_server::{connect, routes::router, AppState};
use http_body_util::BodyExt;
use tower::ServiceExt;

async fn app(web_dir: &std::path::Path) -> axum::Router {
    let url = std::env::var("DATABASE_URL").expect("DATABASE_URL must point at a test Postgres");
    let db = connect(&url).await.expect("connect and migrate");
    router(
        AppState {
            db,
            mailer: brainlings_server::mail::Mailer::capture(),
            public_url: "http://localhost:8080".into(),
        },
        web_dir,
    )
}

async fn get(app: axum::Router, path: &str) -> (StatusCode, String) {
    let res = app
        .oneshot(Request::get(path).body(Body::empty()).unwrap())
        .await
        .unwrap();
    let status = res.status();
    let body = res.into_body().collect().await.unwrap().to_bytes();
    (status, String::from_utf8_lossy(&body).into_owned())
}

fn web_dir() -> tempdir::Dir {
    tempdir::Dir::new()
}

/// A throwaway web directory with an index page and one asset.
mod tempdir {
    pub struct Dir(pub std::path::PathBuf);
    impl Dir {
        pub fn new() -> Self {
            // One directory per test: tests run in parallel, and sharing one let a test read
            // app.js while another was rewriting it (#123).
            static NEXT: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
            let n = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
            let p = std::env::temp_dir().join(format!("brainlings-web-{}-{n}", std::process::id()));
            std::fs::create_dir_all(&p).unwrap();
            std::fs::write(p.join("index.html"), "<html>brainlings</html>").unwrap();
            std::fs::write(p.join("app.js"), "console.log(1)").unwrap();
            Dir(p)
        }
    }
    impl Drop for Dir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }
}

#[tokio::test]
async fn health_reports_the_database() {
    let dir = web_dir();
    let (status, body) = get(app(&dir.0).await, "/api/health").await;
    assert_eq!(status, StatusCode::OK);
    let v: serde_json::Value = serde_json::from_str(&body).unwrap();
    assert_eq!(v["status"], "ok");
    assert_eq!(v["database"], "ok");
    assert_eq!(v["brain_inputs"], brainlings_sim::sensors::OBS_SIZE);
}

#[tokio::test]
async fn health_says_when_the_database_is_gone() {
    let dir = web_dir();
    let url = std::env::var("DATABASE_URL").unwrap();
    let db = connect(&url).await.unwrap();
    db.close().await;
    let (status, body) = get(
        router(
            AppState {
                db,
                mailer: brainlings_server::mail::Mailer::capture(),
                public_url: "http://localhost:8080".into(),
            },
            &dir.0,
        ),
        "/api/health",
    )
    .await;
    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
    assert!(body.contains("unreachable"));
}

#[tokio::test]
async fn serves_the_web_app_and_404s_unknown_api_paths() {
    let dir = web_dir();
    let a = app(&dir.0).await;
    assert_eq!(
        get(a.clone(), "/").await,
        (StatusCode::OK, "<html>brainlings</html>".into())
    );
    assert_eq!(get(a.clone(), "/app.js").await.1, "console.log(1)");
    // Any other page path gets the app (it routes itself).
    assert_eq!(
        get(a.clone(), "/courses/42").await.1,
        "<html>brainlings</html>"
    );
    assert_eq!(get(a, "/api/nope").await.0, StatusCode::NOT_FOUND);
}
