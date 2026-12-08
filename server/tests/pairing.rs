//! Kids' tablets join with a one-time code, and grown-ups can play as a kid (#130). One test, in
//! order: the wrong-code throttle is site-wide, so parallel tests would trip over it.

#![allow(clippy::too_many_lines, clippy::cloned_ref_to_slice_refs)] // One readable end-to-end flow.

use axum::body::Body;
use axum::http::{header, Method, Request, StatusCode};
use brainlings_server::mail::Mailer;
use brainlings_server::pairing::{new_code, normalize_code, ALPHABET, FAILURES_PER_10_MINUTES};
use brainlings_server::{connect, routes::router, AppState};
use http_body_util::BodyExt;
use serde_json::{json, Value};
use tower::ServiceExt;
use uuid::Uuid;

struct App {
    router: axum::Router,
    mailer: Mailer,
    db: sqlx::PgPool,
}

struct Res {
    status: StatusCode,
    cookies: Vec<String>,
    json: Value,
}

/// The tests here share the site-wide limit on wrong code guesses (#227): one hits it on purpose, so
/// they take turns, and that one clears its guesses when done.
static TURNS: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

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

fn cookie<'a>(r: &'a Res, name: &str) -> Option<&'a String> {
    r.cookies
        .iter()
        .find(|c| c.starts_with(&format!("{name}=")) && c.len() > name.len() + 1)
}

#[test]
fn codes_are_unambiguous_and_typing_is_forgiving() {
    let code = new_code();
    assert_eq!(code.len(), 7);
    assert_eq!(&code[3..4], "-");
    assert!(code
        .chars()
        .filter(|c| *c != '-')
        .all(|c| ALPHABET.contains(&(c as u8))));
    assert_eq!(normalize_code(" k7m 3px "), "K7M3PX");
    assert_eq!(normalize_code("K7M-3PX"), "K7M3PX");
}

#[tokio::test]
async fn a_kids_tablet_joins_with_a_code_and_a_grown_up_can_play_as_a_kid() {
    let _turn = TURNS.lock().await;
    let app = app().await;
    // A parent signs in by email and adds a kid.
    let email = format!("p-{}@example.com", Uuid::new_v4());
    send(
        &app,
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
    let parent = send(
        &app,
        Method::POST,
        "/api/auth/verify",
        &[],
        Some(json!({ "token": token })),
    )
    .await
    .cookies[0]
        .clone();
    let ava = send(
        &app,
        Method::POST,
        "/api/profiles",
        &[parent.clone()],
        Some(json!({ "name": "Ava", "colour": "#3fa7ff", "picture_code": [1, 2, 3] })),
    )
    .await
    .json["id"]
        .as_str()
        .unwrap()
        .to_owned();

    // Making a code needs the parent's device and a kid in the family.
    assert_eq!(
        send(&app, Method::POST, "/api/pairings", &[], Some(json!({})))
            .await
            .status,
        StatusCode::UNAUTHORIZED
    );
    let stranger = Uuid::new_v4();
    assert_eq!(
        send(
            &app,
            Method::POST,
            "/api/pairings",
            &[parent.clone()],
            Some(json!({ "profile_id": stranger }))
        )
        .await
        .status,
        StatusCode::NOT_FOUND
    );
    let made = send(
        &app,
        Method::POST,
        "/api/pairings",
        &[parent.clone()],
        Some(json!({ "profile_id": ava })),
    )
    .await;
    assert_eq!(made.status, StatusCode::CREATED);
    assert_eq!(made.json["minutes"], 10);
    let code = made.json["code"].as_str().unwrap().to_owned();

    // The tablet types it (any case, without the dash): it joins as Ava, straight into her game.
    let typed = code.replace('-', " ").to_lowercase();
    let joined = send(
        &app,
        Method::POST,
        "/api/pairings/claim",
        &[],
        Some(json!({ "code": typed })),
    )
    .await;
    assert_eq!(joined.status, StatusCode::NO_CONTENT);
    let tablet = vec![
        cookie(&joined, "bl_device").unwrap().clone(),
        cookie(&joined, "bl_kid").unwrap().clone(),
    ];
    let me = send(&app, Method::GET, "/api/me", &tablet, None).await.json;
    assert_eq!(me["grown_up"], false);
    assert_eq!(
        me["email"],
        Value::Null,
        "a kid's tablet never sees the parent's email"
    );
    assert_eq!(me["profile"]["name"], "Ava");
    assert_eq!(
        send(&app, Method::GET, "/api/family", &tablet, None)
            .await
            .json["email"],
        Value::Null
    );
    assert_eq!(
        send(&app, Method::GET, "/api/brainlings", &tablet, None)
            .await
            .status,
        StatusCode::OK
    );
    // A code works once.
    assert_eq!(
        send(
            &app,
            Method::POST,
            "/api/pairings/claim",
            &[],
            Some(json!({ "code": code }))
        )
        .await
        .status,
        StatusCode::BAD_REQUEST
    );

    // A kid's tablet can't do grown-up things.
    let device_only = vec![tablet[0].clone()];
    for (method, path, body) in [
        (
            Method::POST,
            "/api/profiles".to_owned(),
            Some(json!({ "name": "X", "colour": "#000000", "picture_code": [1, 1, 1] })),
        ),
        (
            Method::PATCH,
            format!("/api/profiles/{ava}"),
            Some(json!({ "name": "Avery" })),
        ),
        (Method::DELETE, format!("/api/profiles/{ava}"), None),
        (Method::GET, "/api/family/export".to_owned(), None),
        (
            Method::POST,
            "/api/family/delete".to_owned(),
            Some(json!({ "email": email })),
        ),
        (Method::POST, "/api/pairings".to_owned(), Some(json!({}))),
        (Method::POST, format!("/api/profiles/{ava}/play"), None),
    ] {
        assert_eq!(
            send(&app, method, &path, &device_only, body).await.status,
            StatusCode::FORBIDDEN,
            "{path}"
        );
    }

    // A shared-tablet code joins without picking a kid.
    let shared = send(
        &app,
        Method::POST,
        "/api/pairings",
        &[parent.clone()],
        Some(json!({})),
    )
    .await
    .json["code"]
        .as_str()
        .unwrap()
        .to_owned();
    let joined = send(
        &app,
        Method::POST,
        "/api/pairings/claim",
        &[],
        Some(json!({ "code": shared })),
    )
    .await;
    assert_eq!(joined.status, StatusCode::NO_CONTENT);
    assert!(cookie(&joined, "bl_kid").is_none());
    let shared_tablet = vec![cookie(&joined, "bl_device").unwrap().clone()];
    assert_eq!(
        send(&app, Method::GET, "/api/me", &shared_tablet, None)
            .await
            .json["profile"],
        Value::Null
    );

    // An expired code doesn't work.
    let late = send(
        &app,
        Method::POST,
        "/api/pairings",
        &[parent.clone()],
        Some(json!({})),
    )
    .await
    .json["code"]
        .as_str()
        .unwrap()
        .to_owned();
    sqlx::query(
        "UPDATE device_pairings SET expires_at = now() - interval '1 minute' WHERE used_at IS NULL",
    )
    .execute(&app.db)
    .await
    .unwrap();
    assert_eq!(
        send(
            &app,
            Method::POST,
            "/api/pairings/claim",
            &[],
            Some(json!({ "code": late }))
        )
        .await
        .status,
        StatusCode::BAD_REQUEST
    );

    // Play now: the parent plays as Ava on their own device, no picture code.
    let r = send(
        &app,
        Method::POST,
        &format!("/api/profiles/{ava}/play"),
        &[parent.clone()],
        None,
    )
    .await;
    assert_eq!(r.status, StatusCode::NO_CONTENT);
    let as_ava = vec![parent.clone(), cookie(&r, "bl_kid").unwrap().clone()];
    let me = send(&app, Method::GET, "/api/me", &as_ava, None).await.json;
    assert_eq!(
        (me["grown_up"].clone(), me["profile"]["name"].clone()),
        (json!(true), json!("Ava"))
    );
    assert_eq!(
        send(
            &app,
            Method::POST,
            &format!("/api/profiles/{stranger}/play"),
            &[parent.clone()],
            None
        )
        .await
        .status,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        send(
            &app,
            Method::POST,
            &format!("/api/profiles/{ava}/play"),
            &[],
            None
        )
        .await
        .status,
        StatusCode::UNAUTHORIZED
    );

    // Guessing is throttled site-wide.
    sqlx::query("DELETE FROM pairing_failures")
        .execute(&app.db)
        .await
        .unwrap();
    for _ in 0..FAILURES_PER_10_MINUTES {
        assert_eq!(
            send(
                &app,
                Method::POST,
                "/api/pairings/claim",
                &[],
                Some(json!({ "code": "AAA-AAA" }))
            )
            .await
            .status,
            StatusCode::BAD_REQUEST
        );
    }
    let good = send(
        &app,
        Method::POST,
        "/api/pairings",
        &[parent.clone()],
        Some(json!({})),
    )
    .await
    .json["code"]
        .as_str()
        .unwrap()
        .to_owned();
    assert_eq!(
        send(
            &app,
            Method::POST,
            "/api/pairings/claim",
            &[],
            Some(json!({ "code": good }))
        )
        .await
        .status,
        StatusCode::TOO_MANY_REQUESTS
    );
    sqlx::query("DELETE FROM pairing_failures")
        .execute(&app.db)
        .await
        .unwrap();
    assert_eq!(
        send(
            &app,
            Method::POST,
            "/api/pairings/claim",
            &[],
            Some(json!({ "code": good }))
        )
        .await
        .status,
        StatusCode::NO_CONTENT
    );
}

#[tokio::test]
async fn grown_ups_switch_build_and_teach_per_kid() {
    let _turn = TURNS.lock().await;
    let app = app().await;
    let email = format!("p-{}@example.com", Uuid::new_v4());
    send(
        &app,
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
    let parent = send(
        &app,
        Method::POST,
        "/api/auth/verify",
        &[],
        Some(json!({ "token": token })),
    )
    .await
    .cookies[0]
        .clone();
    // A new kid starts with Try only.
    let made = send(
        &app,
        Method::POST,
        "/api/profiles",
        &[parent.clone()],
        Some(json!({ "name": "Ava", "colour": "#3fa7ff", "picture_code": [1, 2, 3] })),
    )
    .await;
    assert_eq!(
        (
            made.json["can_build"].clone(),
            made.json["can_teach"].clone()
        ),
        (json!(false), json!(false))
    );
    let ava = made.json["id"].as_str().unwrap().to_owned();
    // A grown-up turns Build on (Teach stays off), and the kid's session sees it.
    let path = format!("/api/profiles/{ava}");
    assert_eq!(
        send(
            &app,
            Method::PATCH,
            &path,
            &[parent.clone()],
            Some(json!({ "can_build": true }))
        )
        .await
        .status,
        StatusCode::NO_CONTENT
    );
    let family = send(&app, Method::GET, "/api/family", &[parent.clone()], None)
        .await
        .json;
    assert_eq!(
        (
            family["profiles"][0]["can_build"].clone(),
            family["profiles"][0]["can_teach"].clone()
        ),
        (json!(true), json!(false))
    );
    let r = send(
        &app,
        Method::POST,
        &format!("{path}/play"),
        &[parent.clone()],
        None,
    )
    .await;
    let as_ava = vec![parent.clone(), cookie(&r, "bl_kid").unwrap().clone()];
    let me = send(&app, Method::GET, "/api/me", &as_ava, None).await.json;
    assert_eq!(
        (
            me["profile"]["can_build"].clone(),
            me["profile"]["can_teach"].clone()
        ),
        (json!(true), json!(false))
    );
    // Renaming leaves the switches alone; a kid's tablet can't change them.
    send(
        &app,
        Method::PATCH,
        &path,
        &[parent.clone()],
        Some(json!({ "name": "Avery", "can_teach": true })),
    )
    .await;
    let family = send(&app, Method::GET, "/api/family", &[parent.clone()], None)
        .await
        .json;
    assert_eq!(
        (
            family["profiles"][0]["name"].clone(),
            family["profiles"][0]["can_build"].clone(),
            family["profiles"][0]["can_teach"].clone()
        ),
        (json!("Avery"), json!(true), json!(true))
    );
    let code = send(
        &app,
        Method::POST,
        "/api/pairings",
        &[parent.clone()],
        Some(json!({})),
    )
    .await
    .json["code"]
        .as_str()
        .unwrap()
        .to_owned();
    let tablet = send(
        &app,
        Method::POST,
        "/api/pairings/claim",
        &[],
        Some(json!({ "code": code })),
    )
    .await;
    let device = vec![cookie(&tablet, "bl_device").unwrap().clone()];
    assert_eq!(
        send(
            &app,
            Method::PATCH,
            &path,
            &device,
            Some(json!({ "can_build": false }))
        )
        .await
        .status,
        StatusCode::FORBIDDEN
    );
    // Stop, Camera and Sound are switches too, off to start with.
    assert_eq!(
        (
            family["profiles"][0]["can_stop"].clone(),
            family["profiles"][0]["can_camera"].clone(),
            family["profiles"][0]["can_sound"].clone()
        ),
        (json!(false), json!(false), json!(false))
    );
    send(
        &app,
        Method::PATCH,
        &path,
        &[parent.clone()],
        Some(json!({ "can_stop": true, "can_sound": true })),
    )
    .await;
    let family = send(&app, Method::GET, "/api/family", &[parent.clone()], None)
        .await
        .json;
    assert_eq!(
        (
            family["profiles"][0]["can_stop"].clone(),
            family["profiles"][0]["can_camera"].clone(),
            family["profiles"][0]["can_sound"].clone()
        ),
        (json!(true), json!(false), json!(true))
    );
    // The joystick is on the left unless a grown-up moves it.
    assert_eq!(family["profiles"][0]["joystick_right"], json!(false));
    send(
        &app,
        Method::PATCH,
        &path,
        &[parent.clone()],
        Some(json!({ "joystick_right": true })),
    )
    .await;
    let family = send(&app, Method::GET, "/api/family", &[parent.clone()], None)
        .await
        .json;
    assert_eq!(family["profiles"][0]["joystick_right"], json!(true));
}
