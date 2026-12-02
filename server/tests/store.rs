//! Storage round trips against a real Postgres (`DATABASE_URL`).

use brainlings_server::connect;
use brainlings_server::store::{
    colour_name, colour_of, create_family, create_profile, delete_family, kind_name, kind_of,
    load_brainling, load_course, save_brainling, save_course, symbol_name, symbol_of, to_i16,
    to_i32, to_u32, update_brainling, update_course, StoreError, StoredBrainling, StoredCourse,
};
use brainlings_sim::brainling::Action;
use brainlings_sim::course::generate_varied;
use brainlings_sim::goal::{Condition, Effect, Goal, Rule};
use brainlings_sim::mlp::{Mlp, ARCHITECTURE};
use brainlings_sim::rng::Pcg32;
use brainlings_sim::train::{Dataset, SampleKind};
use brainlings_sim::world::{Colour, EditOp, ObjectKind, Symbol, World};
use sqlx::PgPool;
use uuid::Uuid;

async fn db() -> PgPool {
    connect(&std::env::var("DATABASE_URL").expect("DATABASE_URL"))
        .await
        .expect("connect")
}

async fn profile(db: &PgPool) -> (Uuid, Uuid) {
    let family = create_family(db, &format!("parent-{}@example.com", Uuid::new_v4()))
        .await
        .unwrap();
    let kid = create_profile(db, family, "Ava", "#3fa7ff", "hash")
        .await
        .unwrap();
    (family, kid)
}

/// A two-room escape course: red on star opens the door, then blue on moon wins.
fn escape_room() -> World {
    let mut w = World::default();
    w.brainling.x = 4.5;
    w.brainling.z = 4.5;
    w.brainling.heading = 0.75;
    let mut place = |kind, x, z, colour, symbol| {
        w.edit(&EditOp::Place {
            kind,
            x,
            z,
            colour,
            symbol,
        })
        .unwrap();
        w.next_id - 1
    };
    for i in 1..=7 {
        if i != 4 {
            place(ObjectKind::Wall, 7, i, Colour::Red, Symbol::Star);
        }
    }
    let door = place(ObjectKind::Door, 7, 4, Colour::Red, Symbol::Star);
    place(ObjectKind::HomePad, 3, 3, Colour::Red, Symbol::Star);
    place(ObjectKind::HomePad, 15, 15, Colour::Red, Symbol::Moon);
    place(ObjectKind::Ball, 5, 2, Colour::Red, Symbol::Star);
    place(ObjectKind::Ball, 12, 9, Colour::Blue, Symbol::Star);
    place(ObjectKind::Spooky, 12, 4, Colour::Red, Symbol::Star);
    let on = |colour, symbol| Condition::BallOnPad { colour, symbol };
    w.goal = Some(Goal {
        rules: vec![
            Rule {
                when: vec![on(Colour::Red, Symbol::Star)],
                then: Effect::OpenDoor { door },
            },
            Rule {
                when: vec![
                    on(Colour::Blue, Symbol::Moon),
                    on(Colour::Red, Symbol::Star),
                ],
                then: Effect::Complete,
            },
        ],
    });
    w.validate().unwrap();
    w
}

#[tokio::test]
async fn courses_round_trip_with_their_goals() {
    let db = db().await;
    let (_, kid) = profile(&db).await;
    let course = StoredCourse {
        name: "Escape".into(),
        try_ticks: 900,
        world: escape_room(),
    };
    let id = save_course(&db, kid, &course).await.unwrap();
    assert_eq!(load_course(&db, id).await.unwrap(), Some(course));
    // No goal set: it stays "no goal" (the default), not an explicit copy.
    let plain = StoredCourse {
        name: "Varied".into(),
        try_ticks: 600,
        world: {
            let mut w = generate_varied(3);
            w.goal = None;
            w
        },
    };
    let pid = save_course(&db, kid, &plain).await.unwrap();
    assert_eq!(load_course(&db, pid).await.unwrap(), Some(plain.clone()));
    // Updating replaces the layout and goal.
    let varied = StoredCourse {
        name: "Renamed".into(),
        try_ticks: 300,
        world: generate_varied(4),
    };
    assert!(update_course(&db, pid, &varied).await.unwrap());
    assert_eq!(load_course(&db, pid).await.unwrap(), Some(varied.clone()));
    assert!(!update_course(&db, Uuid::new_v4(), &varied).await.unwrap());
    assert_eq!(load_course(&db, Uuid::new_v4()).await.unwrap(), None);
}

#[tokio::test]
async fn brainlings_round_trip_with_their_lessons() {
    let db = db().await;
    let (_, kid) = profile(&db).await;
    let mut lessons = Dataset::default();
    let mut rng = Pcg32::new(3);
    for i in 0..40 {
        let obs: Vec<f32> = (0..brainlings_sim::sensors::OBS_SIZE)
            .map(|_| rng.next_f32())
            .collect();
        let sample_kind = if i % 3 == 0 {
            SampleKind::Correction
        } else {
            SampleKind::Demo
        };
        lessons.push(&obs, Action::ALL[i % 6], sample_kind);
    }
    let b = StoredBrainling {
        name: "Blip".into(),
        colour: "#ff4f6d".into(),
        brain: Mlp::new(&ARCHITECTURE, &mut Pcg32::new(9)),
        lessons,
        stars: 7,
        teaches: 3,
        practiced: 1200,
    };
    let id = save_brainling(&db, kid, &b).await.unwrap();
    assert_eq!(load_brainling(&db, id).await.unwrap(), Some(b.clone()));
    let trained = StoredBrainling {
        brain: Mlp::new(&ARCHITECTURE, &mut Pcg32::new(10)),
        lessons: Dataset::default(),
        practiced: 2400,
        ..b
    };
    assert!(update_brainling(&db, id, &trained).await.unwrap());
    assert_eq!(
        load_brainling(&db, id).await.unwrap(),
        Some(trained.clone())
    );
    assert!(!update_brainling(&db, Uuid::new_v4(), &trained)
        .await
        .unwrap());
    assert_eq!(load_brainling(&db, Uuid::new_v4()).await.unwrap(), None);
    // A brain of the wrong shape is reported, not loaded.
    sqlx::query("UPDATE brainlings SET brain = '\\x0100'::bytea WHERE id = $1")
        .bind(id)
        .execute(&db)
        .await
        .unwrap();
    assert!(matches!(
        load_brainling(&db, id).await,
        Err(StoreError::Corrupt(_))
    ));
}

#[tokio::test]
async fn deleting_a_family_deletes_everything_in_it() {
    let db = db().await;
    let (family, kid) = profile(&db).await;
    let course = save_course(
        &db,
        kid,
        &StoredCourse {
            name: "C".into(),
            try_ticks: 600,
            world: escape_room(),
        },
    )
    .await
    .unwrap();
    let mut lessons = Dataset::default();
    lessons.push(&[0.5; 4], Action::Forward, SampleKind::Demo);
    let b = StoredBrainling {
        name: "B".into(),
        colour: "#3fa7ff".into(),
        brain: Mlp::new(&ARCHITECTURE, &mut Pcg32::new(1)),
        lessons,
        stars: 0,
        teaches: 0,
        practiced: 0,
    };
    let brainling = save_brainling(&db, kid, &b).await.unwrap();
    assert!(delete_family(&db, family).await.unwrap());
    assert!(!delete_family(&db, family).await.unwrap());
    assert_eq!(load_course(&db, course).await.unwrap(), None);
    assert_eq!(load_brainling(&db, brainling).await.unwrap(), None);
    for table in [
        "profiles",
        "course_objects",
        "goal_rules",
        "goal_conditions",
        "lesson_samples",
    ] {
        let column = match table {
            "profiles" => "family_id",
            "lesson_samples" => "brainling_id",
            _ => "course_id",
        };
        let id = match table {
            "profiles" => family,
            "lesson_samples" => brainling,
            _ => course,
        };
        let n: i64 =
            sqlx::query_scalar(&format!("SELECT count(*) FROM {table} WHERE {column} = $1"))
                .bind(id)
                .fetch_one(&db)
                .await
                .unwrap();
        assert_eq!(n, 0, "{table} left behind");
    }
}

#[tokio::test]
async fn the_database_refuses_bad_data() {
    let db = db().await;
    let email = format!("p-{}@example.com", Uuid::new_v4());
    let family = create_family(&db, &email).await.unwrap();
    assert!(
        matches!(create_family(&db, &email).await, Err(StoreError::Db(_))),
        "email is unique"
    );
    assert!(create_family(&db, "not-an-email").await.is_err());
    assert!(
        create_profile(&db, family, "Kid", "blue", "h")
            .await
            .is_err(),
        "colour must be #rrggbb"
    );
    assert!(
        create_profile(&db, family, "", "#000000", "h")
            .await
            .is_err(),
        "a name is needed"
    );
    create_profile(&db, family, "Kid", "#000000", "h")
        .await
        .unwrap();
    assert!(
        create_profile(&db, family, "Kid", "#000000", "h")
            .await
            .is_err(),
        "names are unique in a family"
    );
    let kid = create_profile(&db, family, "Other", "#000000", "h")
        .await
        .unwrap();
    let bad = StoredCourse {
        name: String::new(),
        try_ticks: 600,
        world: escape_room(),
    };
    assert!(save_course(&db, kid, &bad).await.is_err());
    // A stored course that isn't a valid world (an object outside the arena) is reported.
    let id = save_course(
        &db,
        kid,
        &StoredCourse {
            name: "Ok".into(),
            try_ticks: 600,
            world: escape_room(),
        },
    )
    .await
    .unwrap();
    sqlx::query("UPDATE course_objects SET x = 99 WHERE course_id = $1 AND object_id = 1")
        .bind(id)
        .execute(&db)
        .await
        .unwrap();
    assert!(matches!(
        load_course(&db, id).await,
        Err(StoreError::Corrupt(_))
    ));
}

#[test]
fn names_round_trip_and_unknowns_are_refused() {
    for c in [Colour::Red, Colour::Blue, Colour::Green, Colour::Yellow] {
        assert_eq!(colour_of(colour_name(c)).unwrap(), c);
    }
    for s in [Symbol::Star, Symbol::Moon, Symbol::Heart, Symbol::Sun] {
        assert_eq!(symbol_of(symbol_name(s)).unwrap(), s);
    }
    for k in [
        ObjectKind::Wall,
        ObjectKind::Ball,
        ObjectKind::HomePad,
        ObjectKind::Spooky,
        ObjectKind::Door,
    ] {
        assert_eq!(kind_of(kind_name(k)).unwrap(), k);
    }
    assert!(matches!(colour_of("purple"), Err(StoreError::Corrupt(_))));
    assert!(to_u32(-1).is_err() && to_i32(u32::MAX).is_err() && to_i16(usize::MAX).is_err());
    assert!(StoreError::Corrupt("x".into())
        .to_string()
        .contains("unusable"));
    assert!(StoreError::Db(sqlx::Error::RowNotFound)
        .to_string()
        .contains("database"));
}
