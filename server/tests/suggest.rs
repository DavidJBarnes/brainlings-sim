//! Suggested IQs for library courses (#189), against Postgres.

use brainlings_server::connect;
use brainlings_server::store::{save_course, StoredCourse};
use brainlings_server::suggest::{backfill, estimate, suggest};
use uuid::Uuid;

#[tokio::test(flavor = "multi_thread")]
async fn courses_saved_before_suggestions_get_one_in_the_background() {
    let db = connect(&std::env::var("DATABASE_URL").expect("DATABASE_URL"))
        .await
        .unwrap();
    let family: Uuid =
        sqlx::query_scalar("INSERT INTO families (parent_email) VALUES ($1) RETURNING id")
            .bind(format!("s-{}@example.com", Uuid::new_v4()))
            .fetch_one(&db)
            .await
            .unwrap();
    let kid: Uuid = sqlx::query_scalar(
        "INSERT INTO profiles (family_id, name, colour, picture_code_hash) VALUES ($1, 'Ava', '#3fa7ff', 'x') RETURNING id",
    )
    .bind(family)
    .fetch_one(&db)
    .await
    .unwrap();
    let world = brainlings_sim::iq::test_course(1, 2);
    let id = save_course(
        &db,
        kid,
        &StoredCourse {
            name: "Old".into(),
            try_ticks: 300,
            world: world.clone(),
        },
    )
    .await
    .unwrap();
    assert!(backfill(&db).await.unwrap() >= 1);
    let (iq, plus): (Option<i32>, bool) =
        sqlx::query_as("SELECT suggested_iq, suggested_plus FROM courses WHERE id = $1")
            .bind(id)
            .fetch_one(&db)
            .await
            .unwrap();
    let expected = suggest(&world.to_json(), 300);
    assert_eq!(
        (iq, plus),
        (Some(i32::try_from(expected.iq).unwrap()), expected.plus)
    );
    // A course that's gone meanwhile is skipped; one that can't be read is logged and skipped.
    estimate(&db, Uuid::new_v4()).await.unwrap();
    let broken = save_course(
        &db,
        kid,
        &StoredCourse {
            name: "Broken".into(),
            try_ticks: 300,
            world,
        },
    )
    .await
    .unwrap();
    sqlx::query("UPDATE courses SET brainling_x = 999, suggested_iq = NULL WHERE id = $1")
        .bind(broken)
        .execute(&db)
        .await
        .unwrap();
    backfill(&db).await.unwrap();
    brainlings_server::suggest::schedule(&db, broken);
    tokio::time::sleep(std::time::Duration::from_millis(300)).await;
    let iq: Option<i32> = sqlx::query_scalar("SELECT suggested_iq FROM courses WHERE id = $1")
        .bind(broken)
        .fetch_one(&db)
        .await
        .unwrap();
    assert_eq!(iq, None);
}
