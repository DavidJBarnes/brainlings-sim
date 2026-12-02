//! The parent's download and permanent deletion of the family's data (#107), against Postgres.

#![allow(clippy::too_many_lines, clippy::cloned_ref_to_slice_refs)] // One readable end-to-end flow.

use axum::body::Body;
use axum::http::{header, Method, Request, StatusCode};
use brainlings_server::mail::Mailer;
use brainlings_server::privacy::delete_family;
use brainlings_server::{connect, routes::router, AppState};
use brainlings_sim::brainling::Action;
use brainlings_sim::mlp::{Mlp, ARCHITECTURE};
use brainlings_sim::rng::Pcg32;
use brainlings_sim::sensors::OBS_SIZE;
use brainlings_sim::serialize::{brain_to_b64, dataset_to_b64};
use brainlings_sim::train::{Dataset, SampleKind};
use http_body_util::BodyExt;
use serde_json::{json, Value};
use sqlx::PgPool;
use tower::ServiceExt;
use uuid::Uuid;

struct App {
    router: axum::Router,
    mailer: Mailer,
    db: PgPool,
}

struct Res {
    status: StatusCode,
    cookies: Vec<String>,
    headers: axum::http::HeaderMap,
    text: String,
}

async fn app() -> App {
    let db = connect(&std::env::var("DATABASE_URL").expect("DATABASE_URL"))
        .await
        .unwrap();
    let mailer = Mailer::capture();
    let state = AppState {
        db: db.clone(),
        mailer: mailer.clone(),
        public_url: "http://localhost:8080".into(),
    };
    App {
        router: router(state, std::path::Path::new("/nonexistent")),
        mailer,
        db,
    }
}

async fn send(
    app: &App,
    method: Method,
    path: &str,
    cookies: &[String],
    body: Option<Value>,
) -> Res {
    let mut req = Request::builder().method(method).uri(path);
    if !cookies.is_empty() {
        req = req.header(header::COOKIE, cookies.join("; "));
    }
    let req = match body {
        Some(b) => req
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(b.to_string())),
        None => req.body(Body::empty()),
    }
    .unwrap();
    let res = app.router.clone().oneshot(req).await.unwrap();
    let status = res.status();
    let headers = res.headers().clone();
    let cookies = headers
        .get_all(header::SET_COOKIE)
        .iter()
        .map(|v| v.to_str().unwrap().to_owned())
        .collect();
    let bytes = res.into_body().collect().await.unwrap().to_bytes();
    Res {
        status,
        cookies,
        headers,
        text: String::from_utf8_lossy(&bytes).into_owned(),
    }
}

fn first(c: &str) -> String {
    c.split(';').next().unwrap().to_owned()
}

/// Signs a new family in; returns its email and the device cookie.
async fn family(app: &App) -> (String, String) {
    let email = format!("p-{}@example.com", Uuid::new_v4());
    send(
        app,
        Method::POST,
        "/api/auth/request",
        &[],
        Some(json!({ "email": email })),
    )
    .await;
    let token = app
        .mailer
        .last_link(&email)
        .unwrap()
        .split("token=")
        .nth(1)
        .unwrap()
        .to_owned();
    let device = first(
        &send(
            app,
            Method::POST,
            "/api/auth/verify",
            &[],
            Some(json!({ "token": token })),
        )
        .await
        .cookies[0],
    );
    (email, device)
}

/// Adds a kid with a Brainling (with lessons), a course, an arena and settings; returns the kid cookies.
async fn kid_with_things(app: &App, device: &str, name: &str) -> Vec<String> {
    let p = send(
        app,
        Method::POST,
        "/api/profiles",
        &[device.into()],
        Some(json!({ "name": name, "colour": "#3fa7ff", "picture_code": [4, 5, 6] })),
    )
    .await;
    let id = serde_json::from_str::<Value>(&p.text).unwrap()["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let kid = send(
        app,
        Method::POST,
        &format!("/api/profiles/{id}/unlock"),
        &[device.into()],
        Some(json!({ "picture_code": [4, 5, 6] })),
    )
    .await;
    let me = vec![device.to_owned(), first(&kid.cookies[0])];
    let mut lessons = Dataset::default();
    lessons.push(&[0.5; OBS_SIZE], Action::Forward, SampleKind::Demo);
    let brain = brain_to_b64(&Mlp::new(&ARCHITECTURE, &mut Pcg32::new(1)));
    let b = send(app, Method::POST, "/api/brainlings", &me, Some(json!({ "name": "Blip", "colour": "#ff4f6d", "brain": brain, "lessons": dataset_to_b64(&lessons, OBS_SIZE) }))).await;
    assert_eq!(b.status, StatusCode::CREATED);
    let world = brainlings_sim::course::generate_varied(5).to_json();
    send(
        app,
        Method::POST,
        "/api/courses",
        &me,
        Some(json!({ "name": "Maze", "try_ticks": 600, "world": world })),
    )
    .await;
    send(
        app,
        Method::PUT,
        "/api/current/course",
        &me,
        Some(json!({ "name": "Arena", "try_ticks": 450, "world": world })),
    )
    .await;
    send(
        app,
        Method::PUT,
        "/api/current/settings",
        &me,
        Some(json!({ "muted": true })),
    )
    .await;
    me
}

/// Rows anywhere that belong to the family with this email.
async fn rows(db: &PgPool, email: &str) -> i64 {
    sqlx::query_scalar(
        "WITH f AS (SELECT id FROM families WHERE parent_email = $1),
              p AS (SELECT id FROM profiles WHERE family_id IN (SELECT id FROM f)),
              b AS (SELECT id FROM brainlings WHERE profile_id IN (SELECT id FROM p)),
              c AS (SELECT id FROM courses WHERE profile_id IN (SELECT id FROM p)),
              d AS (SELECT token_hash FROM devices WHERE family_id IN (SELECT id FROM f))
         SELECT (SELECT count(*) FROM f) + (SELECT count(*) FROM p) + (SELECT count(*) FROM b)
              + (SELECT count(*) FROM lesson_samples WHERE brainling_id IN (SELECT id FROM b))
              + (SELECT count(*) FROM c)
              + (SELECT count(*) FROM course_objects WHERE course_id IN (SELECT id FROM c))
              + (SELECT count(*) FROM profile_settings WHERE profile_id IN (SELECT id FROM p))
              + (SELECT count(*) FROM d)
              + (SELECT count(*) FROM profile_sessions WHERE device_token_hash IN (SELECT token_hash FROM d))
              + (SELECT count(*) FROM sign_in_links WHERE email = $1)",
    )
    .bind(email)
    .fetch_one(db)
    .await
    .unwrap()
}

#[tokio::test]
async fn a_parent_downloads_everything_then_deletes_it_all() {
    let app = app().await;
    assert_eq!(
        send(&app, Method::GET, "/api/family/export", &[], None)
            .await
            .status,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        send(
            &app,
            Method::POST,
            "/api/family/delete",
            &[],
            Some(json!({ "email": "x@y.z" }))
        )
        .await
        .status,
        StatusCode::UNAUTHORIZED
    );

    let (email, device) = family(&app).await;
    kid_with_things(&app, &device, "Ava").await;
    kid_with_things(&app, &device, "Leo").await;
    let (other_email, other_device) = family(&app).await;
    kid_with_things(&app, &other_device, "Mo").await;

    // Download: everything about this family and nothing about the other, and no secrets.
    let r = send(
        &app,
        Method::GET,
        "/api/family/export",
        &[device.clone()],
        None,
    )
    .await;
    assert_eq!(r.status, StatusCode::OK);
    assert!(r.headers[header::CONTENT_DISPOSITION]
        .to_str()
        .unwrap()
        .contains("attachment"));
    let export: Value = serde_json::from_str(&r.text).unwrap();
    assert_eq!(export["parent_email"], json!(email));
    let kids = export["kids"].as_array().unwrap();
    assert_eq!(
        kids.iter().map(|k| k["name"].clone()).collect::<Vec<_>>(),
        [json!("Ava"), json!("Leo")]
    );
    assert_eq!(kids[0]["brainlings"][0]["name"], "Blip");
    assert_ne!(kids[0]["brainlings"][0]["lessons"], "");
    assert_eq!(kids[0]["courses"].as_array().unwrap().len(), 2);
    assert_eq!(kids[0]["settings"]["muted"], true);
    assert_eq!(export["devices"].as_array().unwrap().len(), 1);
    assert!(
        !r.text.contains(&other_email) && !r.text.contains("hash") && !r.text.contains("token")
    );

    // Delete: the typed email must match (case and spaces don't matter).
    let before = rows(&app.db, &email).await;
    assert!(before > 10, "{before}");
    let wrong = send(
        &app,
        Method::POST,
        "/api/family/delete",
        &[device.clone()],
        Some(json!({ "email": "someone@else.com" })),
    )
    .await;
    assert_eq!(wrong.status, StatusCode::BAD_REQUEST);
    assert_eq!(rows(&app.db, &email).await, before);
    let done = send(
        &app,
        Method::POST,
        "/api/family/delete",
        &[device.clone()],
        Some(json!({ "email": format!("  {}  ", email.to_uppercase()) })),
    )
    .await;
    assert_eq!(done.status, StatusCode::NO_CONTENT);
    assert!(done.cookies.iter().any(|c| c.starts_with("bl_device=;")));
    assert_eq!(
        rows(&app.db, &email).await,
        0,
        "nothing about the family is left"
    );
    assert_eq!(
        send(&app, Method::GET, "/api/family", &[device], None)
            .await
            .status,
        StatusCode::UNAUTHORIZED
    );
    // The other family is untouched.
    assert!(rows(&app.db, &other_email).await > 5);
    assert_eq!(
        send(&app, Method::GET, "/api/family", &[other_device], None)
            .await
            .status,
        StatusCode::OK
    );
    // Deleting a family that isn't there is a no-op.
    assert!(!delete_family(&app.db, Uuid::new_v4()).await.unwrap());
}
