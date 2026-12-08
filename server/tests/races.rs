//! Races between two kids (#167) over HTTP, against Postgres.

#![allow(clippy::too_many_lines, clippy::cloned_ref_to_slice_refs)] // Readable end-to-end flows.

use axum::body::Body;
use axum::http::{header, Method, Request, StatusCode};
use brainlings_server::mail::Mailer;
use brainlings_server::races::official;
use brainlings_server::{connect, routes::router, AppState};
use brainlings_sim::mlp::{Mlp, ARCHITECTURE};
use brainlings_sim::race::{race_winner, Race};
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
        kids.push((vec![device.clone(), kid.cookies[0].clone()], id));
    }
    (vec![device], kids)
}

fn brain(seed: u64) -> String {
    brain_to_b64(&Mlp::new(&ARCHITECTURE, &mut Pcg32::new(seed)))
}

/// Gives the kid an active Brainling with brain `seed`.
async fn hatch(app: &App, kid: &[String], name: &str, seed: u64) {
    let b = send(
        app,
        Method::POST,
        "/api/brainlings",
        kid,
        Some(json!({ "name": name, "colour": "#ff4f6d", "brain": brain(seed) })),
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

async fn sql(app: &App, q: &str, id: &str) {
    sqlx::query(q)
        .bind(Uuid::parse_str(id).unwrap())
        .execute(&app.db)
        .await
        .unwrap();
}

#[tokio::test]
async fn two_kids_race_and_the_server_keeps_the_official_result() {
    let app = app().await;
    assert_eq!(
        send(&app, Method::GET, "/api/races/current", &[], None)
            .await
            .status,
        StatusCode::UNAUTHORIZED
    );
    let (parent, kids) = family(&app).await;
    let (ava, ava_id) = &kids[0];
    let (leo, leo_id) = &kids[1];
    let world = brainlings_sim::course::generate(4).to_json();
    let course = send(
        &app,
        Method::POST,
        "/api/courses",
        ava,
        Some(json!({ "name": "Ava maze", "try_ticks": 300, "world": world })),
    )
    .await
    .json["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let challenge =
        |opponent: &str, course: &str| json!({ "opponent": opponent, "course": course });
    // No Brainling yet: nothing to race with.
    assert_eq!(
        send(
            &app,
            Method::POST,
            "/api/races",
            ava,
            Some(challenge(leo_id, &course))
        )
        .await
        .status,
        StatusCode::CONFLICT
    );
    hatch(&app, ava, "Blip", 1).await;
    // Ava's Blip wears a crown (#206): races show each Brainling's look.
    let blip = send(&app, Method::GET, "/api/brainlings", ava, None)
        .await
        .json[0]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    send(
        &app,
        Method::PATCH,
        &format!("/api/brainlings/{blip}"),
        ava,
        Some(json!({ "hat": "crown", "eyes": "happy" })),
    )
    .await;
    // Not yourself, not a stranger, not a course you can't see.
    for (who, what) in [
        (ava_id.as_str(), course.as_str()),
        (&Uuid::new_v4().to_string(), &course),
        (leo_id, &Uuid::new_v4().to_string()),
    ] {
        assert_eq!(
            send(
                &app,
                Method::POST,
                "/api/races",
                ava,
                Some(challenge(who, what))
            )
            .await
            .status,
            StatusCode::NOT_FOUND
        );
    }
    assert_eq!(
        send(&app, Method::GET, "/api/races/current", ava, None)
            .await
            .json,
        Value::Null
    );

    // Ava challenges Leo; both see it.
    let made = send(
        &app,
        Method::POST,
        "/api/races",
        ava,
        Some(challenge(leo_id, &course)),
    )
    .await;
    assert_eq!(made.status, StatusCode::CREATED);
    let id = made.json["id"].as_str().unwrap().to_owned();
    let mine = send(&app, Method::GET, "/api/races/current", ava, None)
        .await
        .json;
    assert_eq!(
        (
            mine["id"].as_str(),
            mine["status"].as_str(),
            mine["mine"].as_bool(),
            mine["opponent"].as_str(),
            mine["course"].as_str()
        ),
        (
            Some(id.as_str()),
            Some("waiting"),
            Some(true),
            Some("Leo"),
            Some("Ava maze")
        )
    );
    assert_eq!(mine["starts_in_ms"], Value::Null);
    let theirs = send(&app, Method::GET, "/api/races/current", leo, None)
        .await
        .json;
    assert_eq!(
        (theirs["mine"].as_bool(), theirs["challenger"].as_str()),
        (Some(false), Some("Ava"))
    );
    let waiting = send(&app, Method::GET, &format!("/api/races/{id}"), leo, None)
        .await
        .json;
    assert_eq!(waiting["racers"][0]["brainling"], "Blip");
    assert_eq!(waiting["racers"][1]["brainling"], Value::Null);
    assert_eq!(waiting["winner"], Value::Null);

    // Leo needs a Brainling to accept; Ava can't accept her own challenge.
    let accept = format!("/api/races/{id}/accept");
    assert_eq!(
        send(&app, Method::POST, &accept, leo, None).await.status,
        StatusCode::CONFLICT
    );
    hatch(&app, leo, "Zip", 2).await;
    assert_eq!(
        send(&app, Method::POST, &accept, ava, None).await.status,
        StatusCode::NOT_FOUND
    );
    let run = send(&app, Method::POST, &accept, leo, None).await;
    assert_eq!(run.status, StatusCode::OK);
    let race = run.json;
    assert_eq!(race["status"], "racing");
    let starts = race["starts_in_ms"].as_i64().unwrap();
    assert!((0..=5000).contains(&starts), "{starts}");
    // Everything to play it back: the frozen course and both brains, exactly as stored.
    assert_eq!(race["course"]["world"].as_str(), Some(world.as_str()));
    assert_eq!(race["racers"][0]["brain"].as_str(), Some(brain(1).as_str()));
    assert_eq!(race["racers"][1]["brain"].as_str(), Some(brain(2).as_str()));
    assert_eq!(race["racers"][1]["brainling"], "Zip");
    assert_eq!(
        (
            race["racers"][0]["brainling_hat"].as_str(),
            race["racers"][0]["brainling_eyes"].as_str()
        ),
        (Some("crown"), Some("happy"))
    );
    assert_eq!(race["racers"][1]["brainling_hat"], "none");
    // The official result is what a tablet computes from the same race.
    let seed = u32::try_from(race["seed"].as_i64().unwrap()).unwrap();
    let limit = u32::try_from(race["limit_ticks"].as_i64().unwrap()).unwrap();
    assert_eq!(limit, 300);
    let a = Race::new(&world, &brain(1), seed, limit).unwrap().run();
    let b = Race::new(&world, &brain(2), seed, limit).unwrap().run();
    assert_eq!(race["winner"].as_i64(), Some(i64::from(race_winner(a, b))));
    for (side, o) in [(0, a), (1, b)] {
        let got = &race["racers"][side]["outcome"];
        assert_eq!(
            (
                got["complete"].as_bool(),
                got["trapped"].as_bool(),
                got["ticks"].as_i64(),
                got["progress"].as_i64()
            ),
            (
                Some(o.complete),
                Some(o.trapped),
                Some(i64::from(o.ticks)),
                Some(i64::from(o.progress))
            )
        );
    }
    assert_eq!(official("{", &brain(1), &brain(2), seed, limit), None);
    // Once accepted it can't be accepted or called off again, and both see it racing.
    assert_eq!(
        send(&app, Method::POST, &accept, leo, None).await.status,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        send(
            &app,
            Method::POST,
            &format!("/api/races/{id}/decline"),
            leo,
            None
        )
        .await
        .status,
        StatusCode::NOT_FOUND
    );
    let now = send(&app, Method::GET, "/api/races/current", ava, None)
        .await
        .json;
    assert_eq!(now["status"], "racing");
    assert!(now["starts_in_ms"].as_i64().unwrap() <= starts);
    // Records: one race each, and the winner has the win.
    let winner = race["winner"].as_i64().unwrap();
    for (side, kid) in [(0, ava), (1, leo)] {
        let rec = send(&app, Method::GET, "/api/races/record", kid, None)
            .await
            .json;
        assert_eq!(
            rec,
            json!({ "races": 1, "wins": i64::from(winner == side) })
        );
    }
    // Another family can't see it.
    let (_, strangers) = family(&app).await;
    assert_eq!(
        send(
            &app,
            Method::GET,
            &format!("/api/races/{id}"),
            &strangers[0].0,
            None
        )
        .await
        .status,
        StatusCode::NOT_FOUND
    );

    // A new challenge replaces an unanswered one; declining and cancelling end them.
    let first = send(
        &app,
        Method::POST,
        "/api/races",
        ava,
        Some(challenge(leo_id, &course)),
    )
    .await
    .json["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let second = send(
        &app,
        Method::POST,
        "/api/races",
        ava,
        Some(challenge(leo_id, &course)),
    )
    .await
    .json["id"]
        .as_str()
        .unwrap()
        .to_owned();
    assert_eq!(
        send(&app, Method::GET, &format!("/api/races/{first}"), leo, None)
            .await
            .json["status"],
        "cancelled"
    );
    assert_eq!(
        send(
            &app,
            Method::POST,
            &format!("/api/races/{second}/decline"),
            leo,
            None
        )
        .await
        .status,
        StatusCode::NO_CONTENT
    );
    assert_eq!(
        send(
            &app,
            Method::GET,
            &format!("/api/races/{second}"),
            ava,
            None
        )
        .await
        .json["status"],
        "declined"
    );
    let third = send(
        &app,
        Method::POST,
        "/api/races",
        ava,
        Some(challenge(leo_id, &course)),
    )
    .await
    .json["id"]
        .as_str()
        .unwrap()
        .to_owned();
    assert_eq!(
        send(
            &app,
            Method::POST,
            &format!("/api/races/{third}/decline"),
            ava,
            None
        )
        .await
        .status,
        StatusCode::NO_CONTENT
    );
    assert_eq!(
        send(&app, Method::GET, &format!("/api/races/{third}"), ava, None)
            .await
            .json["status"],
        "cancelled"
    );
    // A challenge whose frozen course is gone can't be accepted.
    let fourth = send(
        &app,
        Method::POST,
        "/api/races",
        ava,
        Some(challenge(leo_id, &course)),
    )
    .await
    .json["id"]
        .as_str()
        .unwrap()
        .to_owned();
    sql(
        &app,
        "DELETE FROM courses WHERE id = (SELECT course_id FROM races WHERE id = $1)",
        &fourth,
    )
    .await;
    assert_eq!(
        send(
            &app,
            Method::POST,
            &format!("/api/races/{fourth}/accept"),
            leo,
            None
        )
        .await
        .status,
        StatusCode::NOT_FOUND
    );

    // Later: challenges run out, races finish, and the playback copies are pruned (results stay).
    let fifth = send(
        &app,
        Method::POST,
        "/api/races",
        ava,
        Some(challenge(leo_id, &course)),
    )
    .await
    .json["id"]
        .as_str()
        .unwrap()
        .to_owned();
    sql(
        &app,
        "UPDATE races SET created_at = now() - interval '4 minutes' WHERE id = $1",
        &fifth,
    )
    .await;
    assert_eq!(
        send(
            &app,
            Method::POST,
            &format!("/api/races/{fifth}/accept"),
            leo,
            None
        )
        .await
        .status,
        StatusCode::NOT_FOUND
    );
    sql(&app, "UPDATE races SET created_at = now() - interval '2 hours', start_at = now() - interval '2 hours' WHERE id = $1", &id).await;
    assert_eq!(
        send(&app, Method::GET, "/api/races/current", leo, None)
            .await
            .json,
        Value::Null
    );
    send(
        &app,
        Method::POST,
        "/api/races",
        ava,
        Some(challenge(leo_id, &course)),
    )
    .await;
    let old = send(&app, Method::GET, &format!("/api/races/{id}"), ava, None)
        .await
        .json;
    assert_eq!(
        (old["course"].clone(), old["racers"][0]["brain"].clone()),
        (Value::Null, Value::Null)
    );
    assert_eq!(old["winner"].as_i64(), Some(winner));
    assert_eq!(
        send(&app, Method::GET, &format!("/api/races/{fifth}"), ava, None)
            .await
            .json["status"],
        "cancelled"
    );

    // The family download has each kid's races (not the race copies of courses).
    let export = send(&app, Method::GET, "/api/family/export", &parent, None)
        .await
        .json;
    let first_kid = &export["kids"][0];
    assert_eq!(
        first_kid["race_record"],
        json!({ "races": 1, "wins": i64::from(winner == 0) })
    );
    assert_eq!(first_kid["races"][0]["against"], "Leo");
    assert_eq!(first_kid["races"][0]["course"], "Ava maze");
    assert_eq!(first_kid["courses"].as_array().unwrap().len(), 1);
    // A racer who leaves the family leaves a race nobody can play.
    assert_eq!(
        send(
            &app,
            Method::DELETE,
            &format!("/api/profiles/{leo_id}"),
            &parent,
            None
        )
        .await
        .status,
        StatusCode::NO_CONTENT
    );
    assert_eq!(
        send(&app, Method::GET, &format!("/api/races/{id}"), ava, None)
            .await
            .status,
        StatusCode::NOT_FOUND
    );
}

#[tokio::test]
async fn either_racer_asks_for_a_rematch_and_two_rematches_just_start_it() {
    let app = app().await;
    let (_, kids) = family(&app).await;
    let (ava, _) = &kids[0];
    let (leo, leo_id) = &kids[1];
    let world = brainlings_sim::course::generate(5).to_json();
    let course = send(
        &app,
        Method::POST,
        "/api/courses",
        ava,
        Some(json!({ "name": "Loop", "try_ticks": 150, "world": world })),
    )
    .await
    .json["id"]
        .as_str()
        .unwrap()
        .to_owned();
    hatch(&app, ava, "Blip", 1).await;
    hatch(&app, leo, "Zip", 2).await;
    let first = send(
        &app,
        Method::POST,
        "/api/races",
        ava,
        Some(json!({ "opponent": leo_id, "course": course })),
    )
    .await
    .json["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let rematch = |id: &str| format!("/api/races/{id}/rematch");
    // Not before it was raced, and not by another family.
    assert_eq!(
        send(&app, Method::POST, &rematch(&first), ava, None)
            .await
            .status,
        StatusCode::NOT_FOUND
    );
    send(
        &app,
        Method::POST,
        &format!("/api/races/{first}/accept"),
        leo,
        None,
    )
    .await;
    let (_, strangers) = family(&app).await;
    assert_eq!(
        send(&app, Method::POST, &rematch(&first), &strangers[0].0, None)
            .await
            .status,
        StatusCode::NOT_FOUND
    );

    // Ava asks: Leo sees the challenge, same course.
    let asked = send(&app, Method::POST, &rematch(&first), ava, None).await;
    assert_eq!(asked.status, StatusCode::CREATED);
    assert_eq!(asked.json["started"], false);
    let again = asked.json["id"].as_str().unwrap().to_owned();
    let pop = send(&app, Method::GET, "/api/races/current", leo, None)
        .await
        .json;
    assert_eq!(
        (
            pop["id"].as_str(),
            pop["challenger"].as_str(),
            pop["course"].as_str()
        ),
        (Some(again.as_str()), Some("Ava"), Some("Loop"))
    );
    // Leo taps Rematch too: that starts Ava's.
    let both = send(&app, Method::POST, &rematch(&first), leo, None).await;
    assert_eq!(both.status, StatusCode::OK);
    assert_eq!(
        (both.json["id"].as_str(), both.json["started"].as_bool()),
        (Some(again.as_str()), Some(true))
    );
    let race = send(&app, Method::GET, &format!("/api/races/{again}"), ava, None)
        .await
        .json;
    assert_eq!(race["status"], "racing");
    assert_eq!(race["course"]["world"].as_str(), Some(world.as_str()));
    let rec = send(&app, Method::GET, "/api/races/record", ava, None)
        .await
        .json;
    assert_eq!(rec["races"], 2);

    // A race whose course copy is gone can't be raced again.
    sql(
        &app,
        "DELETE FROM courses WHERE id = (SELECT course_id FROM races WHERE id = $1)",
        &again,
    )
    .await;
    assert_eq!(
        send(&app, Method::POST, &rematch(&again), leo, None)
            .await
            .status,
        StatusCode::NOT_FOUND
    );
}
