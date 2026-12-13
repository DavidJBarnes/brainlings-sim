//! Time trials (#235) over HTTP, against Postgres.

#![allow(clippy::too_many_lines)] // A readable end-to-end flow.

use axum::body::Body;
use axum::http::{header, Method, Request, StatusCode};
use brainlings_server::mail::Mailer;
use brainlings_server::trials::layout;
use brainlings_server::{connect, routes::router, AppState};
use brainlings_sim::race::Race;
use http_body_util::BodyExt;
use serde_json::{json, Value};
use tower::ServiceExt;
use uuid::Uuid;
struct App {
    router: axum::Router,
    mailer: Mailer,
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

/// A new family with two kids, Ava and Leo, playing on the parent's device: the parent's cookies,
/// then each kid's (device + kid cookie) and profile id.
async fn family(app: &App) -> (Vec<String>, Vec<(Vec<String>, String)>) {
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
    let mut kids = Vec::new();
    for name in ["Ava", "Leo"] {
        let p = send(
            app,
            Method::POST,
            "/api/profiles",
            std::slice::from_ref(&device),
            Some(json!({ "name": name, "colour": "#3fa7ff", "picture_code": [1, 2, 3] })),
        )
        .await;
        let id = p.json["id"].as_str().unwrap().to_owned();
        let kid = send(
            app,
            Method::POST,
            &format!("/api/profiles/{id}/unlock"),
            std::slice::from_ref(&device),
            Some(json!({ "picture_code": [1, 2, 3] })),
        )
        .await;
        kids.push((vec![device.clone(), kid.cookies[0].clone()], id));
    }
    (vec![device], kids)
}

/// Gives the kid an active Brainling with `brain`.
async fn hatch(app: &App, kid: &[String], name: &str, brain: &str) {
    let b = send(
        app,
        Method::POST,
        "/api/brainlings",
        kid,
        Some(json!({ "name": name, "colour": "#ff4f6d", "brain": brain })),
    )
    .await;
    assert_eq!(b.status, StatusCode::CREATED);
    let s = send(
        app,
        Method::PUT,
        "/api/current/settings",
        kid,
        Some(json!({ "muted": false, "glow": true, "pads": false, "active_brainling": b.json["id"] })),
    )
    .await;
    assert_eq!(s.status, StatusCode::NO_CONTENT);
}

/// A reference Brainling's brain (#189): 0 the weakest, 7 the strongest.
fn reference(i: usize) -> String {
    let refs: Vec<Value> = serde_json::from_str(include_str!("../reference/brains.json")).unwrap();
    refs[i]["brain"].as_str().unwrap().to_owned()
}

#[tokio::test]
async fn kids_run_time_trials_and_the_family_board_keeps_the_best_times() {
    let app = app().await;
    let trial = |course: &str| json!({ "course": course });
    assert_eq!(
        send(
            &app,
            Method::POST,
            "/api/trials",
            &[],
            Some(trial(&Uuid::new_v4().to_string()))
        )
        .await
        .status,
        StatusCode::UNAUTHORIZED
    );
    let (parent, kids) = family(&app).await;
    let (ava, _) = &kids[0];
    let (leo, _) = &kids[1];
    // An open field the strong reference Brainling finishes faster than a middling one.
    let world = brainlings_sim::iq::test_course(1, 1).to_json();
    let (strong, middling) = (reference(7), reference(6));
    let course = send(
        &app,
        Method::POST,
        "/api/courses",
        ava,
        Some(json!({ "name": "Speedy", "try_ticks": 300, "world": world })),
    )
    .await
    .json["id"]
        .as_str()
        .unwrap()
        .to_owned();
    // No Brainling yet; a course nobody can see.
    assert_eq!(
        send(&app, Method::POST, "/api/trials", ava, Some(trial(&course)))
            .await
            .status,
        StatusCode::CONFLICT
    );
    hatch(&app, ava, "Blip", &strong).await;
    assert_eq!(
        send(
            &app,
            Method::POST,
            "/api/trials",
            ava,
            Some(trial(&Uuid::new_v4().to_string()))
        )
        .await
        .status,
        StatusCode::NOT_FOUND
    );

    // Ava's Blip runs: the server's official run, with everything to play it back.
    let r = send(&app, Method::POST, "/api/trials", ava, Some(trial(&course))).await;
    assert_eq!(r.status, StatusCode::CREATED);
    let t = &r.json;
    let played = t["course"]["world"].as_str().unwrap();
    let (_, seed) = layout(played, 300);
    assert_eq!(t["seed"], json!(seed));
    assert_eq!(t["limit_ticks"], json!(300));
    assert_eq!(t["brain"], json!(strong));
    assert_eq!(t["runner"]["name"], json!("Blip"));
    let o = Race::new(played, &strong, seed, 300).unwrap().run();
    assert!(o.complete);
    assert_eq!(t["outcome"]["ticks"], json!(o.ticks));
    assert_eq!(t["family_best"], json!(true));
    assert_eq!(t["board"].as_array().unwrap().len(), 1);
    assert_eq!(t["board"][0]["brainling"], json!("Blip"));
    assert_eq!(t["board"][0]["kid"], json!("Ava"));
    assert_eq!(t["board"][0]["mine"], json!(true));

    // The same again isn't faster: not a new best, and Blip has one place on the board.
    let again = send(&app, Method::POST, "/api/trials", ava, Some(trial(&course)))
        .await
        .json;
    assert_eq!(again["family_best"], json!(false));
    assert_eq!(again["board"].as_array().unwrap().len(), 1);

    // Leo's Zip finishes too, slower: second on the board, and it's Leo's.
    let z = Race::new(played, &middling, seed, 300).unwrap().run();
    assert!(z.complete && z.ticks > o.ticks);
    hatch(&app, leo, "Zip", &middling).await;
    let leo_run = send(&app, Method::POST, "/api/trials", leo, Some(trial(&course)))
        .await
        .json;
    assert_eq!(leo_run["family_best"], json!(false));
    let names: Vec<&Value> = leo_run["board"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| &p["brainling"])
        .collect();
    assert_eq!(names, [&json!("Blip"), &json!("Zip")]);
    assert_eq!(leo_run["board"][0]["mine"], json!(false));
    assert_eq!(leo_run["board"][1]["mine"], json!(true));

    assert_eq!(leo_run["board"][1]["ticks"], json!(z.ticks));

    // Changing the course starts a fresh board: the old times don't count on the new layout.
    let slow = brainlings_sim::iq::test_course(1, 5).to_json();
    assert_eq!(
        send(
            &app,
            Method::PUT,
            &format!("/api/courses/{course}"),
            ava,
            Some(json!({ "name": "Speedy", "try_ticks": 300, "world": slow })),
        )
        .await
        .status,
        StatusCode::NO_CONTENT
    );
    let fresh = send(&app, Method::POST, "/api/trials", leo, Some(trial(&course)))
        .await
        .json;
    let finished = fresh["outcome"]["complete"].as_bool().unwrap();
    assert_eq!(fresh["family_best"], json!(finished));
    assert_eq!(
        fresh["board"].as_array().unwrap().len(),
        usize::from(finished)
    );

    // Leo's trials are in the family download.
    let export: Value = serde_json::from_slice(
        &app.router
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/api/family/export")
                    .header(header::COOKIE, parent.join("; "))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap()
            .into_body()
            .collect()
            .await
            .unwrap()
            .to_bytes(),
    )
    .unwrap();
    let leos = export["kids"]
        .as_array()
        .unwrap()
        .iter()
        .find(|k| k["name"] == "Leo")
        .unwrap()["trials"]
        .as_array()
        .unwrap()
        .clone();
    assert_eq!(leos.len(), 2);
    assert_eq!(leos[0]["course"], json!("Speedy"));
    assert_eq!(leos[0]["brainling"], json!("Zip"));
    assert_eq!(leos[0]["finished"], json!(true));
}

#[tokio::test]
async fn a_kid_hears_when_a_sibling_beats_their_top_time() {
    let app = app().await;
    assert_eq!(
        send(&app, Method::GET, "/api/trials/notices", &[], None)
            .await
            .status,
        StatusCode::UNAUTHORIZED
    );
    let (parent, kids) = family(&app).await;
    let (ava, _) = &kids[0];
    let (leo, _) = &kids[1];
    let world = brainlings_sim::iq::test_course(1, 1).to_json();
    let course = send(
        &app,
        Method::POST,
        "/api/courses",
        ava,
        Some(json!({ "name": "Speedy", "try_ticks": 300, "world": world })),
    )
    .await
    .json["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let trial = json!({ "course": course });
    // Ava's Blip sets the first best: nobody to tell.
    hatch(&app, ava, "Blip", &reference(6)).await;
    assert_eq!(
        send(&app, Method::POST, "/api/trials", ava, Some(trial.clone()))
            .await
            .json["family_best"],
        json!(true)
    );
    assert_eq!(
        send(&app, Method::GET, "/api/trials/notices", ava, None)
            .await
            .json,
        json!([])
    );
    // Leo's Zip is faster: Ava hears about it, Leo doesn't.
    hatch(&app, leo, "Zip", &reference(7)).await;
    let beat = send(&app, Method::POST, "/api/trials", leo, Some(trial.clone()))
        .await
        .json;
    assert_eq!(beat["family_best"], json!(true));
    assert_eq!(
        send(&app, Method::GET, "/api/trials/notices", leo, None)
            .await
            .json,
        json!([])
    );
    let n = send(&app, Method::GET, "/api/trials/notices", ava, None)
        .await
        .json;
    assert_eq!(n.as_array().unwrap().len(), 1);
    assert_eq!(n[0]["course"], json!(course));
    assert_eq!(n[0]["course_name"], json!("Speedy"));
    assert_eq!(n[0]["by"], json!("Leo"));
    assert_eq!(n[0]["brainling"], json!("Zip"));
    assert_eq!(n[0]["ticks"], beat["outcome"]["ticks"]);
    // Beating your own best, or not beating the best, tells nobody.
    send(&app, Method::POST, "/api/trials", leo, Some(trial.clone())).await;
    send(&app, Method::POST, "/api/trials", ava, Some(trial.clone())).await;
    assert_eq!(
        send(&app, Method::GET, "/api/trials/notices", leo, None)
            .await
            .json,
        json!([])
    );
    assert_eq!(
        send(&app, Method::GET, "/api/trials/notices", ava, None)
            .await
            .json
            .as_array()
            .unwrap()
            .len(),
        1
    );
    // Seen: gone (only Ava's own are marked).
    assert_eq!(
        send(
            &app,
            Method::POST,
            "/api/trials/notices/seen",
            ava,
            Some(trial.clone())
        )
        .await
        .status,
        StatusCode::NO_CONTENT
    );
    assert_eq!(
        send(&app, Method::GET, "/api/trials/notices", ava, None)
            .await
            .json,
        json!([])
    );
    // It's in the family download.
    let export: Value = serde_json::from_slice(
        &app.router
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/api/family/export")
                    .header(header::COOKIE, parent.join("; "))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap()
            .into_body()
            .collect()
            .await
            .unwrap()
            .to_bytes(),
    )
    .unwrap();
    let avas = &export["kids"]
        .as_array()
        .unwrap()
        .iter()
        .find(|k| k["name"] == "Ava")
        .unwrap()["trial_notices"];
    assert_eq!(avas[0]["beaten_by"], json!("Leo"));
    assert_eq!(avas[0]["seen"], json!(true));
}
