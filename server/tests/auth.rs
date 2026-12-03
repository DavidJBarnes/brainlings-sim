//! Sign-in, devices and profiles over HTTP, against a real Postgres (`DATABASE_URL`).

#![allow(clippy::cloned_ref_to_slice_refs, clippy::too_many_lines)] // Readable end-to-end flows.

use axum::body::Body;
use axum::http::{header, Method, Request, StatusCode};
use brainlings_server::auth::{hash_code, normalize_email, AuthError};
use brainlings_server::mail::Mailer;
use brainlings_server::{connect, routes::router, AppState};
use http_body_util::BodyExt;
use serde_json::{json, Value};
use tower::ServiceExt;
use uuid::Uuid;

struct App {
    router: axum::Router,
    mailer: Mailer,
}

async fn app_with(public_url: &str, mailer: Mailer) -> App {
    let db = connect(&std::env::var("DATABASE_URL").expect("DATABASE_URL"))
        .await
        .unwrap();
    let state = AppState {
        db,
        mailer: mailer.clone(),
        public_url: public_url.into(),
    };
    App {
        router: router(state, std::path::Path::new("/nonexistent")),
        mailer,
    }
}

async fn app() -> App {
    app_with("http://localhost:8080", Mailer::capture()).await
}

/// A response: status, the cookies it set (name=value), and the JSON body (if any).
struct Res {
    status: StatusCode,
    cookies: Vec<String>,
    json: Value,
    text: String,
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
        .map(|v| v.to_str().unwrap().to_owned())
        .collect();
    let bytes = res.into_body().collect().await.unwrap().to_bytes();
    let text = String::from_utf8_lossy(&bytes).into_owned();
    Res {
        status,
        cookies,
        json: serde_json::from_str(&text).unwrap_or(Value::Null),
        text,
    }
}

/// The name=value part of a Set-Cookie for `name`.
fn cookie(res: &Res, name: &str) -> String {
    res.cookies
        .iter()
        .find(|c| c.starts_with(&format!("{name}=")))
        .map_or_else(String::new, |c| c.split(';').next().unwrap().to_owned())
}

fn email() -> String {
    format!("parent-{}@example.com", Uuid::new_v4())
}

/// Signs a new device in for `email` and returns its device cookie.
async fn sign_in(app: &App, email: &str) -> String {
    let r = send(
        app,
        Method::POST,
        "/api/auth/request",
        &[],
        Some(json!({ "email": email })),
    )
    .await;
    assert_eq!(r.status, StatusCode::ACCEPTED);
    // Mail goes to the normalized address.
    let link = app
        .mailer
        .last_link(&normalize_email(email).unwrap())
        .unwrap();
    assert!(link.starts_with("http://localhost:8080/sign-in?token="));
    let token = link.split("token=").nth(1).unwrap();
    let r = send(
        app,
        Method::POST,
        "/api/auth/verify",
        &[],
        Some(json!({ "token": token })),
    )
    .await;
    assert_eq!(r.status, StatusCode::NO_CONTENT);
    cookie(&r, "bl_device")
}

#[tokio::test]
async fn a_parent_signs_in_with_an_email_link() {
    let app = app().await;
    let e = email();
    assert_eq!(
        send(
            &app,
            Method::POST,
            "/api/auth/request",
            &[],
            Some(json!({ "email": "nope" }))
        )
        .await
        .status,
        StatusCode::BAD_REQUEST
    );
    assert_eq!(
        send(&app, Method::GET, "/api/family", &[], None)
            .await
            .status,
        StatusCode::UNAUTHORIZED
    );
    let device = sign_in(&app, &format!("  {}  ", e.to_uppercase())).await;
    assert!(device.starts_with("bl_device="));
    // The email is stored normalized; a new family has no kids yet.
    let r = send(&app, Method::GET, "/api/family", &[device.clone()], None).await;
    assert_eq!(
        r.json,
        json!({ "email": e, "grown_up": true, "profiles": [] })
    );
    let r = send(&app, Method::GET, "/api/me", &[device.clone()], None).await;
    assert_eq!(
        r.json,
        json!({ "email": e, "grown_up": true, "profile": null })
    );
    // A link works once; an unknown token never.
    let link = app.mailer.last_link(&e).unwrap();
    let token = link.split("token=").nth(1).unwrap();
    assert_eq!(
        send(
            &app,
            Method::POST,
            "/api/auth/verify",
            &[],
            Some(json!({ "token": token }))
        )
        .await
        .status,
        StatusCode::BAD_REQUEST
    );
    assert_eq!(
        send(
            &app,
            Method::POST,
            "/api/auth/verify",
            &[],
            Some(json!({ "token": "x" }))
        )
        .await
        .status,
        StatusCode::BAD_REQUEST
    );
    // Signing in again (another device) joins the same family.
    let second = sign_in(&app, &e).await;
    assert_eq!(
        send(&app, Method::GET, "/api/family", &[second.clone()], None)
            .await
            .json["email"],
        json!(e)
    );
    // Signing out this device leaves the other signed in.
    let r = send(
        &app,
        Method::POST,
        "/api/auth/sign-out",
        &[device.clone()],
        None,
    )
    .await;
    assert_eq!(r.status, StatusCode::NO_CONTENT);
    assert!(r.cookies.iter().any(|c| c.starts_with("bl_device=;")));
    assert_eq!(
        send(&app, Method::GET, "/api/family", &[device], None)
            .await
            .status,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        send(&app, Method::GET, "/api/family", &[second], None)
            .await
            .status,
        StatusCode::OK
    );
    assert_eq!(
        send(&app, Method::POST, "/api/auth/sign-out", &[], None)
            .await
            .status,
        StatusCode::NO_CONTENT
    );
}

#[tokio::test]
async fn sign_in_links_are_rate_limited_and_expire() {
    let app = app().await;
    let e = email();
    for _ in 0..5 {
        assert_eq!(
            send(
                &app,
                Method::POST,
                "/api/auth/request",
                &[],
                Some(json!({ "email": e }))
            )
            .await
            .status,
            StatusCode::ACCEPTED
        );
    }
    assert_eq!(
        send(
            &app,
            Method::POST,
            "/api/auth/request",
            &[],
            Some(json!({ "email": e }))
        )
        .await
        .status,
        StatusCode::TOO_MANY_REQUESTS
    );
    // An expired link is refused.
    let db = connect(&std::env::var("DATABASE_URL").unwrap())
        .await
        .unwrap();
    let token = app
        .mailer
        .last_link(&e)
        .unwrap()
        .split("token=")
        .nth(1)
        .unwrap()
        .to_owned();
    sqlx::query(
        "UPDATE sign_in_links SET expires_at = now() - interval '1 minute' WHERE email = $1",
    )
    .bind(&e)
    .execute(&db)
    .await
    .unwrap();
    assert_eq!(
        send(
            &app,
            Method::POST,
            "/api/auth/verify",
            &[],
            Some(json!({ "token": token }))
        )
        .await
        .status,
        StatusCode::BAD_REQUEST
    );
}

#[tokio::test]
async fn the_parent_manages_kids_and_a_kid_picks_their_profile() {
    let app = app().await;
    let device = sign_in(&app, &email()).await;
    let add = |name: &str, code: Value| json!({ "name": name, "colour": "#3fa7ff", "picture_code": code });
    assert_eq!(
        send(
            &app,
            Method::POST,
            "/api/profiles",
            &[],
            Some(add("Ava", json!([1, 2, 3])))
        )
        .await
        .status,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        send(
            &app,
            Method::POST,
            "/api/profiles",
            &[device.clone()],
            Some(add("Ava", json!([1, 2])))
        )
        .await
        .status,
        StatusCode::BAD_REQUEST
    );
    assert_eq!(
        send(
            &app,
            Method::POST,
            "/api/profiles",
            &[device.clone()],
            Some(add("Ava", json!([1, 2, 9])))
        )
        .await
        .status,
        StatusCode::BAD_REQUEST
    );
    let r = send(
        &app,
        Method::POST,
        "/api/profiles",
        &[device.clone()],
        Some(add(" Ava ", json!([1, 2, 3]))),
    )
    .await;
    assert_eq!(r.status, StatusCode::CREATED);
    assert_eq!(r.json["name"], "Ava");
    let ava = r.json["id"].as_str().unwrap().to_owned();
    assert_eq!(
        send(
            &app,
            Method::POST,
            "/api/profiles",
            &[device.clone()],
            Some(add("Ava", json!([4, 5, 6])))
        )
        .await
        .status,
        StatusCode::CONFLICT
    );
    let r = send(
        &app,
        Method::POST,
        "/api/profiles",
        &[device.clone()],
        Some(add("Leo", json!([4, 5, 6]))),
    )
    .await;
    let leo = r.json["id"].as_str().unwrap().to_owned();
    let names: Vec<Value> = send(&app, Method::GET, "/api/family", &[device.clone()], None)
        .await
        .json["profiles"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| p["name"].clone())
        .collect();
    assert_eq!(names, vec![json!("Ava"), json!("Leo")]);
    // Edits: rename, recolour, new code; a taken name or someone else's profile is not found.
    let path = format!("/api/profiles/{ava}");
    assert_eq!(
        send(
            &app,
            Method::PATCH,
            &path,
            &[device.clone()],
            Some(json!({ "name": "Avery", "colour": "#ff4f6d", "picture_code": [7, 7, 7] }))
        )
        .await
        .status,
        StatusCode::NO_CONTENT
    );
    assert_eq!(
        send(
            &app,
            Method::PATCH,
            &path,
            &[device.clone()],
            Some(json!({ "picture_code": [1] }))
        )
        .await
        .status,
        StatusCode::BAD_REQUEST
    );
    assert_eq!(
        send(
            &app,
            Method::PATCH,
            &path,
            &[device.clone()],
            Some(json!({ "name": "Leo" }))
        )
        .await
        .status,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        send(
            &app,
            Method::PATCH,
            &format!("/api/profiles/{}", Uuid::new_v4()),
            &[device.clone()],
            Some(json!({ "name": "X" }))
        )
        .await
        .status,
        StatusCode::NOT_FOUND
    );
    // A kid picks their profile with their picture code.
    let unlock = format!("/api/profiles/{ava}/unlock");
    assert_eq!(
        send(
            &app,
            Method::POST,
            &unlock,
            &[device.clone()],
            Some(json!({ "picture_code": [1, 2, 3] }))
        )
        .await
        .status,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        send(
            &app,
            Method::POST,
            &unlock,
            &[device.clone()],
            Some(json!({ "picture_code": [1] }))
        )
        .await
        .status,
        StatusCode::UNAUTHORIZED
    );
    let r = send(
        &app,
        Method::POST,
        &unlock,
        &[device.clone()],
        Some(json!({ "picture_code": [7, 7, 7] })),
    )
    .await;
    assert_eq!(r.status, StatusCode::NO_CONTENT);
    let kid = cookie(&r, "bl_kid");
    let me = send(
        &app,
        Method::GET,
        "/api/me",
        &[device.clone(), kid.clone()],
        None,
    )
    .await
    .json;
    assert_eq!(me["profile"]["name"], "Avery");
    // A kid's session only counts on the device it was opened on.
    let other = sign_in(&app, me["email"].as_str().unwrap()).await;
    assert_eq!(
        send(&app, Method::GET, "/api/me", &[other, kid.clone()], None)
            .await
            .json["profile"],
        Value::Null
    );
    // Locking goes back to the picker.
    let r = send(
        &app,
        Method::POST,
        "/api/profiles/lock",
        &[device.clone(), kid.clone()],
        None,
    )
    .await;
    assert_eq!(r.status, StatusCode::NO_CONTENT);
    assert_eq!(
        send(&app, Method::GET, "/api/me", &[device.clone(), kid], None)
            .await
            .json["profile"],
        Value::Null
    );
    assert_eq!(
        send(&app, Method::POST, "/api/profiles/lock", &[], None)
            .await
            .status,
        StatusCode::NO_CONTENT
    );
    // Removing a kid.
    let gone = format!("/api/profiles/{leo}");
    assert_eq!(
        send(&app, Method::DELETE, &gone, &[device.clone()], None)
            .await
            .status,
        StatusCode::NO_CONTENT
    );
    assert_eq!(
        send(&app, Method::DELETE, &gone, &[device], None)
            .await
            .status,
        StatusCode::NOT_FOUND
    );
}

#[tokio::test]
async fn the_dev_mailbox_and_cookies_follow_the_setup() {
    // Captured mail is readable in development and tests; the log mailer has no mailbox.
    let app = app().await;
    let e = email();
    send(
        &app,
        Method::POST,
        "/api/auth/request",
        &[],
        Some(json!({ "email": e })),
    )
    .await;
    let r = send(
        &app,
        Method::GET,
        &format!("/api/dev/mail?to={e}"),
        &[],
        None,
    )
    .await;
    assert!(r.text.contains("/sign-in?token="));
    assert_eq!(
        send(
            &app,
            Method::GET,
            "/api/dev/mail?to=nobody@example.com",
            &[],
            None
        )
        .await
        .status,
        StatusCode::NOT_FOUND
    );
    let logged = app_with("http://localhost:8080", Mailer::Log).await;
    let e2 = email();
    assert_eq!(
        send(
            &logged,
            Method::POST,
            "/api/auth/request",
            &[],
            Some(json!({ "email": e2 }))
        )
        .await
        .status,
        StatusCode::ACCEPTED
    );
    assert_eq!(
        send(
            &logged,
            Method::GET,
            &format!("/api/dev/mail?to={e2}"),
            &[],
            None
        )
        .await
        .status,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        Mailer::from_setting("log", None)
            .await
            .unwrap()
            .last_link("x"),
        None
    );
    assert!(Mailer::from_setting("capture", None).await.is_ok());
    assert!(Mailer::from_setting("pigeon", None)
        .await
        .unwrap_err()
        .contains("MAILER"));
    assert!(matches!(
        Mailer::from_setting("ses", Some("hello@brainlings.davidjbarnes.com")).await,
        Ok(Mailer::Ses { .. })
    ));
    assert!(Mailer::from_setting("ses", None)
        .await
        .unwrap_err()
        .contains("MAIL_FROM"));
    // Over https the cookies are Secure.
    let secure = app_with("https://brainlings.davidjbarnes.com", Mailer::capture()).await;
    let e3 = email();
    send(
        &secure,
        Method::POST,
        "/api/auth/request",
        &[],
        Some(json!({ "email": e3 })),
    )
    .await;
    let token = secure
        .mailer
        .last_link(&e3)
        .unwrap()
        .split("token=")
        .nth(1)
        .unwrap()
        .to_owned();
    let r = send(
        &secure,
        Method::POST,
        "/api/auth/verify",
        &[],
        Some(json!({ "token": token })),
    )
    .await;
    let set = r
        .cookies
        .iter()
        .find(|c| c.starts_with("bl_device="))
        .unwrap();
    assert!(
        set.contains("Secure")
            && set.contains("HttpOnly")
            && set.contains("SameSite=Lax")
            && set.contains("Max-Age=")
    );
}

#[tokio::test]
async fn storage_failures_are_a_500() {
    let db = connect(&std::env::var("DATABASE_URL").unwrap())
        .await
        .unwrap();
    db.close().await;
    let app = App {
        router: router(
            AppState {
                db,
                mailer: Mailer::capture(),
                public_url: "http://x".into(),
            },
            std::path::Path::new("/x"),
        ),
        mailer: Mailer::capture(),
    };
    let r = send(
        &app,
        Method::POST,
        "/api/auth/request",
        &[],
        Some(json!({ "email": email() })),
    )
    .await;
    assert_eq!(r.status, StatusCode::INTERNAL_SERVER_ERROR);
}

#[test]
fn emails_and_codes_are_checked() {
    assert_eq!(
        normalize_email(" Ann@Example.COM "),
        Some("ann@example.com".into())
    );
    for bad in [
        "",
        "ann",
        "@example.com",
        "ann@",
        "ann@example",
        "ann@.com",
        "a nn@example.com",
    ] {
        assert_eq!(normalize_email(bad), None, "{bad}");
    }
    let id = Uuid::new_v4();
    assert_eq!(hash_code(id, &[1, 2]), Err(AuthError::BadCode));
    assert_eq!(hash_code(id, &[1, 2, 9]), Err(AuthError::BadCode));
    assert_ne!(
        hash_code(id, &[1, 2, 3]).unwrap(),
        hash_code(Uuid::new_v4(), &[1, 2, 3]).unwrap(),
        "salted per profile"
    );
}
