//! A Brainling's look (#206) over HTTP, against Postgres.

#![allow(clippy::too_many_lines, clippy::cloned_ref_to_slice_refs, dead_code)]

use axum::body::Body;
use axum::http::{header, Method, Request, StatusCode};
use brainlings_server::mail::Mailer;
use brainlings_server::{connect, routes::router, AppState};
use brainlings_sim::mlp::{Mlp, ARCHITECTURE};
use brainlings_sim::rng::Pcg32;
use brainlings_sim::serialize::brain_to_b64;
use http_body_util::BodyExt;
use serde_json::{json, Value};
use tower::ServiceExt;
use uuid::Uuid;

struct App {
    router: axum::Router,
    mailer: Mailer,
    db: sqlx::PgPool,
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

struct Res {
    status: StatusCode,
    cookies: Vec<String>,
    json: Value,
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
    let cookies = res
        .headers()
        .get_all(header::SET_COOKIE)
        .iter()
        .map(|v| v.to_str().unwrap().split(';').next().unwrap().to_owned())
        .collect();
    let bytes = res.into_body().collect().await.unwrap().to_bytes();
    Res {
        status,
        cookies,
        json: serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    }
}

/// A new family with one kid playing: the device and kid cookies.
async fn kid(app: &App, name: &str) -> Vec<String> {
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
    let device = send(
        app,
        Method::POST,
        "/api/auth/verify",
        &[],
        Some(json!({ "token": token })),
    )
    .await
    .cookies[0]
        .clone();
    let p = send(
        app,
        Method::POST,
        "/api/profiles",
        &[device.clone()],
        Some(json!({ "name": name, "colour": "#3fa7ff", "picture_code": [1, 2, 3] })),
    )
    .await;
    let id = p.json["id"].as_str().unwrap().to_owned();
    let kid = send(
        app,
        Method::POST,
        &format!("/api/profiles/{id}/unlock"),
        &[device.clone()],
        Some(json!({ "picture_code": [1, 2, 3] })),
    )
    .await;
    vec![device, kid.cookies[0].clone()]
}

fn brain(seed: u64) -> String {
    brain_to_b64(&Mlp::new(&ARCHITECTURE, &mut Pcg32::new(seed)))
}

#[tokio::test]
async fn a_brainling_keeps_its_look() {
    let app = app().await;
    let me = &kid(&app, "Ava").await;
    let look = |v: &Value| (v["body"].clone(), v["eyes"].clone(), v["hat"].clone());
    // Without a look: today's.
    let plain = send(
        &app,
        Method::POST,
        "/api/brainlings",
        me,
        Some(json!({ "name": "Blip", "colour": "#ff4f6d", "brain": brain(1) })),
    )
    .await;
    let plain_id = plain.json["id"].as_str().unwrap().to_owned();
    let got = send(
        &app,
        Method::GET,
        &format!("/api/brainlings/{plain_id}"),
        me,
        None,
    )
    .await
    .json;
    assert_eq!(look(&got), (json!("round"), json!("big"), json!("none")));
    // With one.
    let styled = send(
        &app,
        Method::POST,
        "/api/brainlings",
        me,
        Some(json!({ "name": "Zip", "colour": "#3fa7ff", "brain": brain(2), "body": "tall", "eyes": "wink", "hat": "crown" })),
    )
    .await;
    assert_eq!(styled.status, StatusCode::CREATED);
    let id = styled.json["id"].as_str().unwrap().to_owned();
    let path = format!("/api/brainlings/{id}");
    assert_eq!(
        look(&send(&app, Method::GET, &path, me, None).await.json),
        (json!("tall"), json!("wink"), json!("crown"))
    );
    // Restyled: only the parts sent change.
    assert_eq!(
        send(
            &app,
            Method::PATCH,
            &path,
            me,
            Some(json!({ "hat": "party" }))
        )
        .await
        .status,
        StatusCode::NO_CONTENT
    );
    assert_eq!(
        look(&send(&app, Method::GET, &path, me, None).await.json),
        (json!("tall"), json!("wink"), json!("party"))
    );
    // Unknown parts are refused.
    for bad in [
        json!({ "body": "blob" }),
        json!({ "eyes": "laser" }),
        json!({ "hat": "sombrero" }),
    ] {
        assert_eq!(
            send(&app, Method::PATCH, &path, me, Some(bad)).await.status,
            StatusCode::BAD_REQUEST
        );
    }
    assert_eq!(
        send(
            &app,
            Method::POST,
            "/api/brainlings",
            me,
            Some(json!({ "name": "X", "colour": "#000000", "brain": brain(3), "hat": "sombrero" }))
        )
        .await
        .status,
        StatusCode::BAD_REQUEST
    );
    // The family download has it.
    let export = send(
        &app,
        Method::GET,
        "/api/family/export",
        &[me[0].clone()],
        None,
    )
    .await
    .json;
    assert_eq!(export["kids"][0]["brainlings"][1]["look"]["hat"], "party");
}
