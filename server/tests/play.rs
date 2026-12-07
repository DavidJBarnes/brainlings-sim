//! The play API (Brainlings, lessons, courses, current state) over HTTP, against Postgres.

#![allow(clippy::too_many_lines, clippy::cloned_ref_to_slice_refs)] // Readable end-to-end flows.

use axum::body::Body;
use axum::http::{header, Method, Request, StatusCode};
use brainlings_server::mail::Mailer;
use brainlings_server::play::cap_lessons;
use brainlings_server::{connect, routes::router, AppState};
use brainlings_sim::brainling::Action;
use brainlings_sim::mlp::{Mlp, ARCHITECTURE};
use brainlings_sim::rng::Pcg32;
use brainlings_sim::sensors::OBS_SIZE;
use brainlings_sim::serialize::{brain_to_b64, dataset_from_b64, dataset_to_b64};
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

/// Waits (up to 60 s) until every course in the kid's library has its suggested IQ, estimated in
/// the background (#189).
async fn estimated(app: &App, kid: &[String]) {
    for _ in 0..600 {
        let list = send(app, Method::GET, "/api/courses", kid, None).await.json;
        if list
            .as_array()
            .is_some_and(|l| l.iter().all(|c| !c["suggested_iq"].is_null()))
        {
            return;
        }
        tokio::time::sleep(std::time::Duration::from_millis(100)).await;
    }
    panic!("suggested IQs never arrived");
}

/// The suggested IQ the server estimates for a course (#189).
fn suggested(world: &str, limit: u32) -> u32 {
    brainlings_server::suggest::suggest(world, limit).iq
}

fn brain(seed: u64) -> String {
    brain_to_b64(&Mlp::new(&ARCHITECTURE, &mut Pcg32::new(seed)))
}

fn lessons(n: usize, kind: SampleKind) -> Dataset {
    let mut d = Dataset::default();
    for i in 0..n {
        #[allow(clippy::cast_precision_loss)]
        d.push(&[i as f32 / 100.0; OBS_SIZE], Action::Forward, kind);
    }
    d
}

#[tokio::test]
async fn only_the_kid_playing_gets_in() {
    let app = app().await;
    for path in ["/api/brainlings", "/api/courses", "/api/current"] {
        assert_eq!(
            send(&app, Method::GET, path, &[], None).await.status,
            StatusCode::UNAUTHORIZED
        );
    }
    // A signed-in device with no kid playing is not enough.
    let me = kid(&app, "Ava").await;
    assert_eq!(
        send(&app, Method::GET, "/api/brainlings", &[me[0].clone()], None)
            .await
            .status,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        send(
            &app,
            Method::GET,
            "/api/brainlings",
            &[me[0].clone(), "bl_kid=nope".into()],
            None
        )
        .await
        .status,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        send(
            &app,
            Method::GET,
            "/api/brainlings",
            &["bl_device=nope".into(), me[1].clone()],
            None
        )
        .await
        .status,
        StatusCode::UNAUTHORIZED
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn brainlings_and_their_lessons_round_trip() {
    let app = app().await;
    let me = kid(&app, "Ava").await;
    let new = json!({ "name": "Blip", "colour": "#ff4f6d", "brain": brain(1), "stars": 2 });
    assert_eq!(
        send(
            &app,
            Method::POST,
            "/api/brainlings",
            &me,
            Some(json!({ "name": "B", "colour": "#000000", "brain": "nope" }))
        )
        .await
        .status,
        StatusCode::BAD_REQUEST
    );
    assert_eq!(
        send(
            &app,
            Method::POST,
            "/api/brainlings",
            &me,
            Some(json!({ "name": "", "colour": "#000000", "brain": brain(1) }))
        )
        .await
        .status,
        StatusCode::BAD_REQUEST
    );
    let r = send(&app, Method::POST, "/api/brainlings", &me, Some(new)).await;
    assert_eq!(r.status, StatusCode::CREATED);
    let id = r.json["id"].as_str().unwrap().to_owned();
    // Its IQ is tested in the background (#194): wait for it.
    for _ in 0..300 {
        let l = send(&app, Method::GET, "/api/brainlings", &me, None)
            .await
            .json;
        if !l[0]["iq"].is_null() {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(100)).await;
    }
    let list = send(&app, Method::GET, "/api/brainlings", &me, None)
        .await
        .json;
    assert_eq!(
        list,
        json!([{ "id": id, "name": "Blip", "colour": "#ff4f6d", "stars": 2, "teaches": 0, "practiced": 0, "iq": brainlings_sim::iq::iq_test(&brain(1)).unwrap().iq }])
    );
    let path = format!("/api/brainlings/{id}");
    let got = send(&app, Method::GET, &path, &me, None).await.json;
    assert_eq!(got["brain"], json!(brain(1)));
    assert!(dataset_from_b64(got["lessons"].as_str().unwrap(), OBS_SIZE)
        .unwrap()
        .is_empty());
    // Changes: details and brain; a bad brain or name is refused.
    assert_eq!(
        send(
            &app,
            Method::PATCH,
            &path,
            &me,
            Some(json!({ "name": "Blippy", "brain": brain(2), "teaches": 1 }))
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
            &me,
            Some(json!({ "brain": "x" }))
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
            &me,
            Some(json!({ "colour": "red" }))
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
            &me,
            Some(json!({ "stars": 4_000_000_000_u32 }))
        )
        .await
        .status,
        StatusCode::BAD_REQUEST
    );
    let got = send(&app, Method::GET, &path, &me, None).await.json;
    assert_eq!(
        (
            got["name"].clone(),
            got["brain"].clone(),
            got["teaches"].clone()
        ),
        (json!("Blippy"), json!(brain(2)), json!(1))
    );
    // Lessons are appended, then can be replaced.
    let lessons_path = format!("{path}/lessons");
    for n in [3, 2] {
        let body = json!({ "lessons": dataset_to_b64(&lessons(n, SampleKind::Demo), OBS_SIZE) });
        assert_eq!(
            send(&app, Method::POST, &lessons_path, &me, Some(body))
                .await
                .status,
            StatusCode::NO_CONTENT
        );
    }
    let count = |v: &Value| {
        dataset_from_b64(v["lessons"].as_str().unwrap(), OBS_SIZE)
            .unwrap()
            .len()
    };
    assert_eq!(
        count(&send(&app, Method::GET, &path, &me, None).await.json),
        5
    );
    let body = json!({ "lessons": dataset_to_b64(&lessons(1, SampleKind::Correction), OBS_SIZE) });
    assert_eq!(
        send(&app, Method::PUT, &lessons_path, &me, Some(body))
            .await
            .status,
        StatusCode::NO_CONTENT
    );
    assert_eq!(
        count(&send(&app, Method::GET, &path, &me, None).await.json),
        1
    );
    assert_eq!(
        send(
            &app,
            Method::POST,
            &lessons_path,
            &me,
            Some(json!({ "lessons": "!!" }))
        )
        .await
        .status,
        StatusCode::BAD_REQUEST
    );
    // Another kid can't see or touch it.
    let other = kid(&app, "Leo").await;
    assert_eq!(
        send(&app, Method::GET, "/api/brainlings", &other, None)
            .await
            .json,
        json!([])
    );
    assert_eq!(
        send(&app, Method::GET, &path, &other, None).await.status,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        send(
            &app,
            Method::PATCH,
            &path,
            &other,
            Some(json!({ "name": "Mine" }))
        )
        .await
        .status,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        send(
            &app,
            Method::POST,
            &lessons_path,
            &other,
            Some(json!({ "lessons": "" }))
        )
        .await
        .status,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        send(&app, Method::DELETE, &path, &other, None).await.status,
        StatusCode::NOT_FOUND
    );
    // Delete.
    assert_eq!(
        send(&app, Method::DELETE, &path, &me, None).await.status,
        StatusCode::NO_CONTENT
    );
    assert_eq!(
        send(&app, Method::GET, &path, &me, None).await.status,
        StatusCode::NOT_FOUND
    );
}

#[tokio::test]
async fn the_lesson_cap_drops_old_demonstrations_before_corrections() {
    let app = app().await;
    let me = kid(&app, "Ava").await;
    let mut d = lessons(2, SampleKind::Correction);
    d.samples.extend(lessons(4, SampleKind::Demo).samples);
    let r = send(&app, Method::POST, "/api/brainlings", &me, Some(json!({ "name": "C", "colour": "#000000", "brain": brain(1), "lessons": dataset_to_b64(&d, OBS_SIZE) }))).await;
    let id: Uuid = r.json["id"].as_str().unwrap().parse().unwrap();
    let mut tx = app.db.begin().await.unwrap();
    cap_lessons(&mut tx, id, 3).await.unwrap();
    tx.commit().await.unwrap();
    let kept = send(
        &app,
        Method::GET,
        &format!("/api/brainlings/{id}"),
        &me,
        None,
    )
    .await
    .json;
    let kept = dataset_from_b64(kept["lessons"].as_str().unwrap(), OBS_SIZE).unwrap();
    // Both corrections stay, and the newest demonstration.
    assert_eq!(kept.len(), 3);
    assert_eq!(kept.samples.iter().filter(|s| s.is_correction()).count(), 2);
    assert!((kept.samples[2].obs[0] - 0.03).abs() < 1e-6);
}

#[tokio::test(flavor = "multi_thread")]
async fn courses_and_the_current_course_and_settings() {
    let app = app().await;
    let me = kid(&app, "Ava").await;
    let world = brainlings_sim::course::generate_varied(5).to_json();
    let course = json!({ "name": "Maze", "try_ticks": 600, "world": world });
    assert_eq!(
        send(
            &app,
            Method::POST,
            "/api/courses",
            &me,
            Some(json!({ "name": "Bad", "try_ticks": 600, "world": "{" }))
        )
        .await
        .status,
        StatusCode::BAD_REQUEST
    );
    assert_eq!(
        send(
            &app,
            Method::POST,
            "/api/courses",
            &me,
            Some(json!({ "name": "", "try_ticks": 600, "world": world }))
        )
        .await
        .status,
        StatusCode::BAD_REQUEST
    );
    let id = send(&app, Method::POST, "/api/courses", &me, Some(course))
        .await
        .json["id"]
        .as_str()
        .unwrap()
        .to_owned();
    estimated(&app, &me).await;
    assert_eq!(
        send(&app, Method::GET, "/api/courses", &me, None)
            .await
            .json,
        json!([{ "id": id, "name": "Maze", "by": "Ava", "mine": true, "suggested_iq": suggested(&world, 600), "suggested_plus": false }])
    );
    let path = format!("/api/courses/{id}");
    let got = send(&app, Method::GET, &path, &me, None).await.json;
    assert_eq!(got["world"], json!(world));
    let renamed = json!({ "name": "Big maze", "try_ticks": 300, "world": world });
    assert_eq!(
        send(&app, Method::PUT, &path, &me, Some(renamed.clone()))
            .await
            .status,
        StatusCode::NO_CONTENT
    );
    assert_eq!(
        send(&app, Method::GET, &path, &me, None).await.json["name"],
        "Big maze"
    );
    assert_eq!(
        send(
            &app,
            Method::PUT,
            &path,
            &me,
            Some(json!({ "name": "", "try_ticks": 300, "world": world }))
        )
        .await
        .status,
        StatusCode::BAD_REQUEST
    );
    let other = kid(&app, "Leo").await;
    assert_eq!(
        send(&app, Method::GET, &path, &other, None).await.status,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        send(&app, Method::PUT, &path, &other, Some(renamed))
            .await
            .status,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        send(&app, Method::DELETE, &path, &other, None).await.status,
        StatusCode::NOT_FOUND
    );
    // Current state: defaults, then the course on the arena and the settings.
    let current = send(&app, Method::GET, "/api/current", &me, None)
        .await
        .json;
    assert_eq!(
        current,
        json!({ "settings": { "muted": false, "glow": true, "pads": false, "active_brainling": null }, "course": null })
    );
    let arena = json!({ "name": "Arena", "try_ticks": 450, "world": brainlings_sim::course::generate(3).to_json() });
    for _ in 0..2 {
        assert_eq!(
            send(
                &app,
                Method::PUT,
                "/api/current/course",
                &me,
                Some(arena.clone())
            )
            .await
            .status,
            StatusCode::NO_CONTENT
        );
    }
    assert_eq!(
        send(
            &app,
            Method::PUT,
            "/api/current/course",
            &me,
            Some(json!({ "name": "", "try_ticks": 1, "world": "{}" }))
        )
        .await
        .status,
        StatusCode::BAD_REQUEST
    );
    let current = send(&app, Method::GET, "/api/current", &me, None)
        .await
        .json;
    assert_eq!(current["course"]["try_ticks"], 450);
    assert_eq!(
        send(&app, Method::GET, "/api/courses", &me, None)
            .await
            .json
            .as_array()
            .unwrap()
            .len(),
        1,
        "the arena isn't in the library"
    );
    let b = send(
        &app,
        Method::POST,
        "/api/brainlings",
        &me,
        Some(json!({ "name": "B", "colour": "#000000", "brain": brain(1) })),
    )
    .await
    .json["id"]
        .clone();
    assert_eq!(
        send(
            &app,
            Method::PUT,
            "/api/current/settings",
            &me,
            Some(json!({ "muted": true, "pads": true, "active_brainling": b }))
        )
        .await
        .status,
        StatusCode::NO_CONTENT
    );
    let current = send(&app, Method::GET, "/api/current", &me, None)
        .await
        .json;
    assert_eq!(
        current["settings"],
        json!({ "muted": true, "glow": true, "pads": true, "active_brainling": b })
    );
    let foreign = send(
        &app,
        Method::POST,
        "/api/brainlings",
        &other,
        Some(json!({ "name": "L", "colour": "#000000", "brain": brain(1) })),
    )
    .await
    .json["id"]
        .clone();
    assert_eq!(
        send(
            &app,
            Method::PUT,
            "/api/current/settings",
            &me,
            Some(json!({ "active_brainling": foreign }))
        )
        .await
        .status,
        StatusCode::NOT_FOUND
    );
    // Deleting the active Brainling clears it; deleting a course.
    send(
        &app,
        Method::DELETE,
        &format!("/api/brainlings/{}", b.as_str().unwrap()),
        &me,
        None,
    )
    .await;
    assert_eq!(
        send(&app, Method::GET, "/api/current", &me, None)
            .await
            .json["settings"]["active_brainling"],
        Value::Null
    );
    assert_eq!(
        send(&app, Method::DELETE, &path, &me, None).await.status,
        StatusCode::NO_CONTENT
    );
    assert_eq!(
        send(&app, Method::GET, &path, &me, None).await.status,
        StatusCode::NOT_FOUND
    );
    // Settings with no active Brainling; a course on the arena that can't be saved (new and existing).
    assert_eq!(
        send(
            &app,
            Method::PUT,
            "/api/current/settings",
            &me,
            Some(json!({ "glow": false }))
        )
        .await
        .status,
        StatusCode::NO_CONTENT
    );
    let unnamed = json!({ "name": "", "try_ticks": 450, "world": world });
    assert_eq!(
        send(
            &app,
            Method::PUT,
            "/api/current/course",
            &me,
            Some(unnamed.clone())
        )
        .await
        .status,
        StatusCode::BAD_REQUEST
    );
    let fresh = kid(&app, "Mo").await;
    assert_eq!(
        send(
            &app,
            Method::PUT,
            "/api/current/course",
            &fresh,
            Some(unnamed)
        )
        .await
        .status,
        StatusCode::BAD_REQUEST
    );
    assert_eq!(
        send(&app, Method::GET, "/api/current", &fresh, None)
            .await
            .json["course"],
        Value::Null
    );
}

#[tokio::test]
async fn a_course_with_two_hundred_walls_saves_and_loads() {
    use brainlings_sim::world::{Colour, EditOp, ObjectKind, Symbol, World, MAX_WALLS};
    let app = app().await;
    let me = kid(&app, "Ava").await;
    let mut w = World::default();
    w.brainling.z = 15.0;
    for z in 0..10 {
        for x in 0..20 {
            w.edit(&EditOp::Place {
                kind: ObjectKind::Wall,
                x,
                z,
                colour: Colour::Red,
                symbol: Symbol::Star,
            })
            .unwrap();
        }
    }
    let r = send(
        &app,
        Method::POST,
        "/api/courses",
        &me,
        Some(json!({ "name": "Maze", "try_ticks": 600, "world": w.to_json() })),
    )
    .await;
    assert_eq!(r.status, StatusCode::CREATED);
    let got = send(
        &app,
        Method::GET,
        &format!("/api/courses/{}", r.json["id"].as_str().unwrap()),
        &me,
        None,
    )
    .await;
    let back = World::from_json(got.json["world"].as_str().unwrap()).unwrap();
    assert_eq!(back.count(ObjectKind::Wall), MAX_WALLS);
}

/// Two kids in one family: the parent's device cookie and each kid's cookies.
async fn siblings(app: &App) -> (Vec<String>, Vec<String>) {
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
        kids.push(vec![device.clone(), kid.cookies[0].clone()]);
    }
    (kids.remove(0), kids.remove(0))
}

#[tokio::test(flavor = "multi_thread")]
async fn the_course_library_is_the_whole_familys() {
    let app = app().await;
    let (ava, leo) = siblings(&app).await;
    let world = brainlings_sim::course::generate_varied(5).to_json();
    let id = send(
        &app,
        Method::POST,
        "/api/courses",
        &ava,
        Some(json!({ "name": "Ava maze", "try_ticks": 600, "world": world })),
    )
    .await
    .json["id"]
        .as_str()
        .unwrap()
        .to_owned();
    // Ava's arena course stays hers.
    send(
        &app,
        Method::PUT,
        "/api/current/course",
        &ava,
        Some(json!({ "name": "Arena", "try_ticks": 600, "world": world })),
    )
    .await;
    // Leo sees Ava's course, marked as hers, and can load it, but not rename or delete it.
    estimated(&app, &leo).await;
    assert_eq!(
        send(&app, Method::GET, "/api/courses", &leo, None)
            .await
            .json,
        json!([{ "id": id, "name": "Ava maze", "by": "Ava", "mine": false, "suggested_iq": suggested(&world, 600), "suggested_plus": false }])
    );
    let path = format!("/api/courses/{id}");
    assert_eq!(
        send(&app, Method::GET, &path, &leo, None).await.json["name"],
        "Ava maze"
    );
    assert_eq!(
        send(
            &app,
            Method::PUT,
            &path,
            &leo,
            Some(json!({ "name": "Mine now", "try_ticks": 600, "world": world }))
        )
        .await
        .status,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        send(&app, Method::DELETE, &path, &leo, None).await.status,
        StatusCode::NOT_FOUND
    );
    // Another family sees nothing.
    let stranger = kid(&app, "Mo").await;
    assert_eq!(
        send(&app, Method::GET, "/api/courses", &stranger, None)
            .await
            .json,
        json!([])
    );
    assert_eq!(
        send(&app, Method::GET, &path, &stranger, None).await.status,
        StatusCode::NOT_FOUND
    );
    // Ava still owns it.
    assert_eq!(
        send(&app, Method::DELETE, &path, &ava, None).await.status,
        StatusCode::NO_CONTENT
    );
}
