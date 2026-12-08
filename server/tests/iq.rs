//! Every Brainling has an IQ (#187): the server tests each new brain and keeps the history.

#![allow(clippy::too_many_lines, clippy::cloned_ref_to_slice_refs)] // Readable end-to-end flows.

use axum::body::Body;
use axum::http::{header, Method, Request, StatusCode};
use brainlings_server::mail::Mailer;
use brainlings_server::{connect, routes::router, AppState};
use brainlings_sim::brainling::Action;
use brainlings_sim::mlp::{Mlp, ARCHITECTURE};
use brainlings_sim::rng::Pcg32;
use brainlings_sim::sensors::OBS_SIZE;
use brainlings_sim::serialize::{brain_to_b64, dataset_to_b64};
use brainlings_sim::train::{Dataset, SampleKind};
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

async fn tests_of(app: &App, id: &str) -> i64 {
    sqlx::query_scalar("SELECT count(*) FROM iq_tests WHERE brainling_id = $1")
        .bind(Uuid::parse_str(id).unwrap())
        .fetch_one(&app.db)
        .await
        .unwrap()
}

/// Waits (up to 30 s) until Brainling `id` has had `n` IQ tests in the background (#194).
async fn tested(app: &App, id: &str, n: i64) {
    for _ in 0..300 {
        if tests_of(app, id).await >= n {
            return;
        }
        tokio::time::sleep(std::time::Duration::from_millis(100)).await;
    }
    panic!("IQ test {n} never ran");
}

#[tokio::test(flavor = "multi_thread")]
async fn each_new_brain_is_iq_tested_and_kept_as_history() {
    let app = app().await;
    let me = &kid(&app, "Ava").await;
    // The kid plays on the parent's device: its device cookie is a grown-up's.
    let grown_up = &me[0];
    let made = send(
        &app,
        Method::POST,
        "/api/brainlings",
        me,
        Some(json!({ "name": "Blip", "colour": "#ff4f6d", "brain": brain(1) })),
    )
    .await;
    assert_eq!(made.status, StatusCode::CREATED);
    let id = made.json["id"].as_str().unwrap().to_owned();
    let expected = |b: &str| i64::from(brainlings_sim::iq::iq_test(b).unwrap().iq);
    let path = format!("/api/brainlings/{id}");
    // A new Brainling isn't tested (#229): the tablet measures only after training.
    tokio::time::sleep(std::time::Duration::from_millis(300)).await;
    assert_eq!(tests_of(&app, &id).await, 0);
    let list = send(&app, Method::GET, "/api/brainlings", me, None)
        .await
        .json;
    assert_eq!(list[0]["iq"], Value::Null);
    // Its brain changes (training): tested, the same IQ a tablet computes for the same brain.
    send(
        &app,
        Method::PATCH,
        &path,
        me,
        Some(json!({ "brain": brain(1) })),
    )
    .await;
    tested(&app, &id, 1).await;
    let list = send(&app, Method::GET, "/api/brainlings", me, None)
        .await
        .json;
    assert_eq!(list[0]["iq"].as_i64(), Some(expected(&brain(1))));
    assert_eq!(tests_of(&app, &id).await, 1);
    // A rename, or the same brain again, isn't a new test.
    send(
        &app,
        Method::PATCH,
        &path,
        me,
        Some(json!({ "name": "Blippy" })),
    )
    .await;
    send(
        &app,
        Method::PATCH,
        &path,
        me,
        Some(json!({ "brain": brain(1) })),
    )
    .await;
    assert_eq!(tests_of(&app, &id).await, 1);
    // A new brain (after lessons) is: the history grows, oldest first, with the lesson count.
    let mut d = Dataset::default();
    for _ in 0..7 {
        d.push(&[0.5; OBS_SIZE], Action::Forward, SampleKind::Demo);
    }
    send(
        &app,
        Method::POST,
        &format!("{path}/lessons"),
        me,
        Some(json!({ "lessons": dataset_to_b64(&d, OBS_SIZE) })),
    )
    .await;
    assert_eq!(
        send(
            &app,
            Method::PATCH,
            &path,
            me,
            Some(json!({ "brain": brain(2) }))
        )
        .await
        .status,
        StatusCode::NO_CONTENT
    );
    tested(&app, &id, 2).await;
    let got = send(&app, Method::GET, &path, me, None).await.json;
    // The IQ shown is steady: the average of the latest tests (#198).
    #[allow(clippy::cast_precision_loss, clippy::cast_possible_truncation)]
    let steady = ((expected(&brain(1)) + expected(&brain(2))) as f64 / 2.0).round() as i64;
    assert_eq!(got["iq"].as_i64(), Some(steady));
    let history = got["iq_history"].as_array().unwrap();
    assert_eq!(history.len(), 2);
    assert_eq!(
        (
            history[0]["lessons"].as_i64(),
            history[1]["lessons"].as_i64()
        ),
        (Some(0), Some(7))
    );
    assert!(history[1]["at"].as_str().is_some());
    // Each test says how many courses it completed at each level: the Brainling's skills (#217).
    assert_eq!(
        history[1]["levels"].as_array().map(Vec::len),
        Some(brainlings_sim::iq::LEVELS)
    );
    // The IQ can't be sent in: only the server's test counts.
    let sneaky = send(
        &app,
        Method::POST,
        "/api/brainlings",
        me,
        Some(json!({ "name": "Zip", "colour": "#ff4f6d", "brain": brain(3), "iq": 999 })),
    )
    .await;
    let sneaky_id = sneaky.json["id"].as_str().unwrap().to_owned();
    send(
        &app,
        Method::PATCH,
        &format!("/api/brainlings/{sneaky_id}"),
        me,
        Some(json!({ "brain": brain(3) })),
    )
    .await;
    tested(&app, &sneaky_id, 1).await;
    let zip = send(
        &app,
        Method::GET,
        &format!("/api/brainlings/{sneaky_id}"),
        me,
        None,
    )
    .await
    .json;
    assert_eq!(zip["iq"].as_i64(), Some(expected(&brain(3))));
    // The family download has each Brainling's IQ history.
    let export = send(
        &app,
        Method::GET,
        "/api/family/export",
        &[grown_up.clone()],
        None,
    )
    .await
    .json;
    assert_eq!(
        export["kids"][0]["brainlings"][0]["iq_history"]
            .as_array()
            .map(Vec::len),
        Some(2)
    );
    // Blip's real wobble (#198): tests of 80, 80, 55, 77 show as 80, 80, 72, 71.
    let wobbly = send(
        &app,
        Method::POST,
        "/api/brainlings",
        me,
        Some(json!({ "name": "Wob", "colour": "#ff4f6d", "brain": brain(9) })),
    )
    .await
    .json["id"]
        .as_str()
        .unwrap()
        .to_owned();
    sqlx::query("DELETE FROM iq_tests WHERE brainling_id = $1")
        .bind(Uuid::parse_str(&wobbly).unwrap())
        .execute(&app.db)
        .await
        .unwrap();
    let mut shown = Vec::new();
    for (i, iq) in [80, 80, 55, 77].into_iter().enumerate() {
        sqlx::query(
            "INSERT INTO iq_tests (brainling_id, iq, completed, trapped, lessons, brain_hash, tested_at)
             VALUES ($1, $2, 0, 0, 0, '\\x00', now() + $3 * interval '1 second')",
        )
        .bind(Uuid::parse_str(&wobbly).unwrap())
        .bind(iq)
        .bind(f64::from(u32::try_from(i).unwrap()))
        .execute(&app.db)
        .await
        .unwrap();
        shown.push(
            send(
                &app,
                Method::GET,
                &format!("/api/brainlings/{wobbly}"),
                me,
                None,
            )
            .await
            .json["iq"]
                .as_i64(),
        );
    }
    assert_eq!(shown, vec![Some(80), Some(80), Some(72), Some(71)]);
    send(
        &app,
        Method::DELETE,
        &format!("/api/brainlings/{wobbly}"),
        me,
        None,
    )
    .await;
    // Grown-ups see every Brainling's IQ over time; without signing in, nothing.
    let chart = send(
        &app,
        Method::GET,
        "/api/family/iq",
        &[grown_up.clone()],
        None,
    )
    .await
    .json;
    assert_eq!(chart.as_array().map(Vec::len), Some(2));
    assert_eq!(
        (
            chart[0]["name"].as_str(),
            chart[0]["history"].as_array().map(Vec::len)
        ),
        (Some("Blippy"), Some(2))
    );
    assert_eq!(
        send(&app, Method::GET, "/api/family/iq", &[], None)
            .await
            .status,
        StatusCode::UNAUTHORIZED
    );
    // A brain the test can't read is logged and skipped; a Brainling gone before its turn is skipped.
    sqlx::query("UPDATE brainlings SET brain = '\\x00' WHERE id = $1")
        .bind(Uuid::parse_str(&sneaky_id).unwrap())
        .execute(&app.db)
        .await
        .unwrap();
    brainlings_server::iq::schedule(&app.db, Uuid::parse_str(&sneaky_id).unwrap());
    brainlings_server::iq::schedule(&app.db, Uuid::new_v4());
    tokio::time::sleep(std::time::Duration::from_millis(500)).await;
    assert_eq!(tests_of(&app, &sneaky_id).await, 1);
    // Deleting the Brainling deletes its tests.
    send(&app, Method::DELETE, &path, me, None).await;
    assert_eq!(tests_of(&app, &id).await, 0);
}
