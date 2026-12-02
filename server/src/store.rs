//! Saving and loading what players own, through the relational schema (`migrations/0002`).
//!
//! Courses and Brainlings are stored as typed rows, never JSON: a course is a row plus its
//! objects, goal rules and conditions; a Brainling is a row (its brain as binary) plus one row per
//! lesson sample. Everything converts to and from the simulation's own types, so what comes back
//! is exactly what went in.

use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use brainlings_sim::avatar::Avatar;
use brainlings_sim::brainling::{Action, Brainling};
use brainlings_sim::goal::{Condition, Effect, Goal, Rule};
use brainlings_sim::mlp::{Mlp, ARCHITECTURE};
use brainlings_sim::serialize::{brain_from_b64, brain_to_b64};
use brainlings_sim::train::{Dataset, Sample};
use brainlings_sim::world::{Behaviour, Colour, Object, ObjectKind, Symbol, World};
use sqlx::{PgPool, Postgres, Row, Transaction};
use uuid::Uuid;

/// A storage failure.
#[derive(Debug)]
pub enum StoreError {
    /// The database refused or failed.
    Db(sqlx::Error),
    /// Stored data doesn't fit the simulation (for example a brain of another shape).
    Corrupt(String),
}

impl From<sqlx::Error> for StoreError {
    fn from(e: sqlx::Error) -> Self {
        StoreError::Db(e)
    }
}

impl std::fmt::Display for StoreError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            StoreError::Db(e) => write!(f, "database: {e}"),
            StoreError::Corrupt(m) => write!(f, "stored data is unusable: {m}"),
        }
    }
}

impl std::error::Error for StoreError {}

/// Result of a storage call.
pub type StoreResult<T> = Result<T, StoreError>;

/// The database name of a ball colour.
#[must_use]
pub fn colour_name(c: Colour) -> &'static str {
    match c {
        Colour::Red => "red",
        Colour::Blue => "blue",
        Colour::Green => "green",
        Colour::Yellow => "yellow",
    }
}

/// The database name of a pad symbol.
#[must_use]
pub fn symbol_name(s: Symbol) -> &'static str {
    match s {
        Symbol::Star => "star",
        Symbol::Moon => "moon",
        Symbol::Heart => "heart",
        Symbol::Sun => "sun",
    }
}

/// The database name of an object kind.
#[must_use]
pub fn kind_name(k: ObjectKind) -> &'static str {
    match k {
        ObjectKind::Wall => "wall",
        ObjectKind::Ball => "ball",
        ObjectKind::HomePad => "home_pad",
        ObjectKind::Spooky => "spooky",
        ObjectKind::Door => "door",
    }
}

fn parse<T: Copy>(name: &str, all: &[(T, &str)]) -> StoreResult<T> {
    all.iter()
        .find(|(_, n)| *n == name)
        .map(|(v, _)| *v)
        .ok_or_else(|| StoreError::Corrupt(format!("unknown value {name}")))
}

/// A ball colour from its database name.
///
/// # Errors
/// Fails for an unknown name.
pub fn colour_of(name: &str) -> StoreResult<Colour> {
    parse(
        name,
        &[Colour::Red, Colour::Blue, Colour::Green, Colour::Yellow].map(|c| (c, colour_name(c))),
    )
}

/// A pad symbol from its database name.
///
/// # Errors
/// Fails for an unknown name.
pub fn symbol_of(name: &str) -> StoreResult<Symbol> {
    parse(
        name,
        &[Symbol::Star, Symbol::Moon, Symbol::Heart, Symbol::Sun].map(|s| (s, symbol_name(s))),
    )
}

/// An object kind from its database name.
///
/// # Errors
/// Fails for an unknown name.
pub fn kind_of(name: &str) -> StoreResult<ObjectKind> {
    parse(
        name,
        &[
            ObjectKind::Wall,
            ObjectKind::Ball,
            ObjectKind::HomePad,
            ObjectKind::Spooky,
            ObjectKind::Door,
        ]
        .map(|k| (k, kind_name(k))),
    )
}

/// A count as a database integer.
///
/// # Errors
/// Fails when it doesn't fit.
pub fn to_i32(v: u32) -> StoreResult<i32> {
    i32::try_from(v).map_err(|_| StoreError::Corrupt(format!("{v} is too large")))
}

/// A database integer as a count.
///
/// # Errors
/// Fails when it is negative.
pub fn to_u32(v: i32) -> StoreResult<u32> {
    u32::try_from(v).map_err(|_| StoreError::Corrupt(format!("{v} is negative")))
}

/// A position as a database small integer.
///
/// # Errors
/// Fails when it doesn't fit.
pub fn to_i16(v: usize) -> StoreResult<i16> {
    i16::try_from(v).map_err(|_| StoreError::Corrupt(format!("{v} is too large")))
}

// ---- families and profiles -------------------------------------------------------------------

/// Creates a family for a parent's email.
///
/// # Errors
/// Fails when the email is already registered or invalid.
pub async fn create_family(db: &PgPool, parent_email: &str) -> StoreResult<Uuid> {
    let id = sqlx::query_scalar("INSERT INTO families (parent_email) VALUES ($1) RETURNING id")
        .bind(parent_email)
        .fetch_one(db)
        .await?;
    Ok(id)
}

/// Deletes a family and everything in it (profiles, Brainlings, lessons, courses).
///
/// # Errors
/// Fails when the database does.
pub async fn delete_family(db: &PgPool, family: Uuid) -> StoreResult<bool> {
    let done = sqlx::query("DELETE FROM families WHERE id = $1")
        .bind(family)
        .execute(db)
        .await?;
    Ok(done.rows_affected() == 1)
}

/// Adds a kid's profile to a family.
///
/// # Errors
/// Fails when the name is taken in the family or a field is out of range.
pub async fn create_profile(
    db: &PgPool,
    family: Uuid,
    name: &str,
    colour: &str,
    picture_code_hash: &str,
) -> StoreResult<Uuid> {
    let id = sqlx::query_scalar(
        "INSERT INTO profiles (family_id, name, colour, picture_code_hash) VALUES ($1, $2, $3, $4) RETURNING id",
    )
    .bind(family)
    .bind(name)
    .bind(colour)
    .bind(picture_code_hash)
    .fetch_one(db)
    .await?;
    Ok(id)
}

// ---- courses ----------------------------------------------------------------------------------

/// A saved course.
#[derive(Clone, Debug, PartialEq)]
pub struct StoredCourse {
    /// Its name.
    pub name: String,
    /// How long a Try lasts, in ticks.
    pub try_ticks: u32,
    /// The course as built (goal included).
    pub world: World,
}

async fn write_course_parts(
    tx: &mut Transaction<'_, Postgres>,
    id: Uuid,
    world: &World,
) -> StoreResult<()> {
    for o in &world.objects {
        sqlx::query(
            "INSERT INTO course_objects (course_id, object_id, kind, x, z, colour, symbol, open)
             VALUES ($1, $2, $3::object_kind, $4, $5, $6::ball_colour, $7::pad_symbol, $8)",
        )
        .bind(id)
        .bind(to_i32(o.id)?)
        .bind(kind_name(o.kind))
        .bind(o.x)
        .bind(o.z)
        .bind(colour_name(o.colour))
        .bind(symbol_name(o.symbol))
        .bind(o.open)
        .execute(&mut **tx)
        .await?;
    }
    for (r, rule) in world.goal.iter().flat_map(|g| g.rules.iter()).enumerate() {
        let (effect, door) = match rule.then {
            Effect::OpenDoor { door } => ("open_door", Some(to_i32(door)?)),
            Effect::Complete => ("complete", None),
        };
        sqlx::query("INSERT INTO goal_rules (course_id, position, effect, door_id) VALUES ($1, $2, $3::goal_effect, $4)")
            .bind(id)
            .bind(to_i16(r)?)
            .bind(effect)
            .bind(door)
            .execute(&mut **tx)
            .await?;
        for (c, &Condition::BallOnPad { colour, symbol }) in rule.when.iter().enumerate() {
            sqlx::query(
                "INSERT INTO goal_conditions (course_id, rule_position, position, colour, symbol)
                 VALUES ($1, $2, $3, $4::ball_colour, $5::pad_symbol)",
            )
            .bind(id)
            .bind(to_i16(r)?)
            .bind(to_i16(c)?)
            .bind(colour_name(colour))
            .bind(symbol_name(symbol))
            .execute(&mut **tx)
            .await?;
        }
    }
    Ok(())
}

/// Saves a new course for a profile. The course is stored as built: nothing held, no goal
/// progress, doors as placed.
///
/// # Errors
/// Fails when the database refuses the course (for example a name out of range).
pub async fn save_course(db: &PgPool, profile: Uuid, course: &StoredCourse) -> StoreResult<Uuid> {
    let w = &course.world;
    let mut tx = db.begin().await?;
    let id: Uuid = sqlx::query_scalar(
        "INSERT INTO courses (profile_id, name, try_ticks, brainling_x, brainling_z, brainling_heading,
                              avatar_x, avatar_z, avatar_heading, next_object_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id",
    )
    .bind(profile)
    .bind(&course.name)
    .bind(to_i32(course.try_ticks)?)
    .bind(w.brainling.x)
    .bind(w.brainling.z)
    .bind(w.brainling.heading)
    .bind(w.avatar.x)
    .bind(w.avatar.z)
    .bind(w.avatar.heading)
    .bind(to_i32(w.next_id)?)
    .fetch_one(&mut *tx)
    .await?;
    write_course_parts(&mut tx, id, w).await?;
    tx.commit().await?;
    Ok(id)
}

/// Replaces a saved course's name, Try length and layout.
///
/// # Errors
/// Fails when the database refuses the course.
pub async fn update_course(db: &PgPool, id: Uuid, course: &StoredCourse) -> StoreResult<bool> {
    let w = &course.world;
    let mut tx = db.begin().await?;
    let done = sqlx::query(
        "UPDATE courses SET name = $2, try_ticks = $3, brainling_x = $4, brainling_z = $5, brainling_heading = $6,
                avatar_x = $7, avatar_z = $8, avatar_heading = $9, next_object_id = $10, updated_at = now()
         WHERE id = $1",
    )
    .bind(id)
    .bind(&course.name)
    .bind(to_i32(course.try_ticks)?)
    .bind(w.brainling.x)
    .bind(w.brainling.z)
    .bind(w.brainling.heading)
    .bind(w.avatar.x)
    .bind(w.avatar.z)
    .bind(w.avatar.heading)
    .bind(to_i32(w.next_id)?)
    .execute(&mut *tx)
    .await?;
    if done.rows_affected() == 0 {
        return Ok(false);
    }
    // Rules (and their conditions) go with the objects their doors point at.
    sqlx::query("DELETE FROM goal_rules WHERE course_id = $1")
        .bind(id)
        .execute(&mut *tx)
        .await?;
    sqlx::query("DELETE FROM course_objects WHERE course_id = $1")
        .bind(id)
        .execute(&mut *tx)
        .await?;
    write_course_parts(&mut tx, id, w).await?;
    tx.commit().await?;
    Ok(true)
}

/// Loads a saved course; `None` when there is no such course.
///
/// # Errors
/// Fails when the database does, or the stored course isn't a valid world.
pub async fn load_course(db: &PgPool, id: Uuid) -> StoreResult<Option<StoredCourse>> {
    let Some(row) = sqlx::query(
        "SELECT name, try_ticks, brainling_x, brainling_z, brainling_heading, avatar_x, avatar_z, avatar_heading,
                next_object_id
         FROM courses WHERE id = $1",
    )
    .bind(id)
    .fetch_optional(db)
    .await?
    else {
        return Ok(None);
    };
    let mut objects = Vec::new();
    for o in sqlx::query(
        "SELECT object_id, kind::text, x, z, colour::text, symbol::text, open
         FROM course_objects WHERE course_id = $1 ORDER BY object_id",
    )
    .bind(id)
    .fetch_all(db)
    .await?
    {
        objects.push(Object {
            id: to_u32(o.get("object_id"))?,
            kind: kind_of(o.get("kind"))?,
            x: o.get("x"),
            z: o.get("z"),
            colour: colour_of(o.get("colour"))?,
            symbol: symbol_of(o.get("symbol"))?,
            behaviour: Behaviour::Stationary,
            open: o.get("open"),
        });
    }
    // Each rule collects its conditions by its stored position (a foreign key guarantees every
    // condition's rule exists).
    let mut conditions: Vec<(i16, Condition)> = Vec::new();
    for c in sqlx::query(
        "SELECT rule_position, colour::text, symbol::text FROM goal_conditions
         WHERE course_id = $1 ORDER BY rule_position, position",
    )
    .bind(id)
    .fetch_all(db)
    .await?
    {
        let condition = Condition::BallOnPad {
            colour: colour_of(c.get("colour"))?,
            symbol: symbol_of(c.get("symbol"))?,
        };
        conditions.push((c.get("rule_position"), condition));
    }
    let mut rules: Vec<Rule> = Vec::new();
    for r in sqlx::query(
        "SELECT position, effect::text, door_id FROM goal_rules WHERE course_id = $1 ORDER BY position",
    )
    .bind(id)
    .fetch_all(db)
    .await?
    {
        let then = match r.get::<Option<i32>, _>("door_id") {
            Some(door) => Effect::OpenDoor { door: to_u32(door)? },
            None => Effect::Complete,
        };
        let position: i16 = r.get("position");
        let when = conditions.iter().filter(|(p, _)| *p == position).map(|(_, c)| *c).collect();
        rules.push(Rule { when, then });
    }
    let world = World {
        objects,
        brainling: Brainling {
            x: row.get("brainling_x"),
            z: row.get("brainling_z"),
            heading: row.get("brainling_heading"),
            holding: None,
            last_action: Action::Wait,
        },
        avatar: Avatar {
            x: row.get("avatar_x"),
            z: row.get("avatar_z"),
            heading: row.get("avatar_heading"),
        },
        next_id: to_u32(row.get("next_object_id"))?,
        goal: (!rules.is_empty()).then_some(Goal { rules }),
        progress: 0,
    };
    world.validate().map_err(StoreError::Corrupt)?;
    Ok(Some(StoredCourse {
        name: row.get("name"),
        try_ticks: to_u32(row.get("try_ticks"))?,
        world,
    }))
}

// ---- Brainlings -------------------------------------------------------------------------------

/// A Brainling with everything it has learned.
#[derive(Clone, Debug, PartialEq)]
pub struct StoredBrainling {
    /// Its name.
    pub name: String,
    /// Its colour (`#rrggbb`).
    pub colour: String,
    /// Its brain.
    pub brain: Mlp,
    /// Its lessons, oldest first.
    pub lessons: Dataset,
    /// Stars earned.
    pub stars: u32,
    /// Lessons taught.
    pub teaches: u32,
    /// Training runs.
    pub practiced: u32,
}

pub(crate) fn brain_bytes(brain: &Mlp) -> Vec<u8> {
    STANDARD.decode(brain_to_b64(brain)).unwrap_or_default()
}

pub(crate) async fn write_lessons(
    tx: &mut Transaction<'_, Postgres>,
    id: Uuid,
    lessons: &Dataset,
    first_seq: i32,
) -> StoreResult<()> {
    for (i, s) in lessons.samples.iter().enumerate() {
        let seq = first_seq.saturating_add(i32::try_from(i).unwrap_or(i32::MAX));
        sqlx::query("INSERT INTO lesson_samples (brainling_id, seq, action, weight, observation) VALUES ($1, $2, $3, $4, $5)")
            .bind(id)
            .bind(seq) // lessons are capped at 20,000
            .bind(i16::from(s.action))
            .bind(s.weight)
            .bind(&s.obs)
            .execute(&mut **tx)
            .await?;
    }
    Ok(())
}

/// Saves a new Brainling for a profile.
///
/// # Errors
/// Fails when the database refuses it (for example a name or colour out of range).
pub async fn save_brainling(db: &PgPool, profile: Uuid, b: &StoredBrainling) -> StoreResult<Uuid> {
    let mut tx = db.begin().await?;
    let id: Uuid = sqlx::query_scalar(
        "INSERT INTO brainlings (profile_id, name, colour, brain, stars, teaches, practiced)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id",
    )
    .bind(profile)
    .bind(&b.name)
    .bind(&b.colour)
    .bind(brain_bytes(&b.brain))
    .bind(to_i32(b.stars)?)
    .bind(to_i32(b.teaches)?)
    .bind(to_i32(b.practiced)?)
    .fetch_one(&mut *tx)
    .await?;
    write_lessons(&mut tx, id, &b.lessons, 0).await?;
    tx.commit().await?;
    Ok(id)
}

/// Replaces a Brainling's details, brain and lessons.
///
/// # Errors
/// Fails when the database refuses it.
pub async fn update_brainling(db: &PgPool, id: Uuid, b: &StoredBrainling) -> StoreResult<bool> {
    let mut tx = db.begin().await?;
    let done = sqlx::query(
        "UPDATE brainlings SET name = $2, colour = $3, brain = $4, stars = $5, teaches = $6, practiced = $7,
                updated_at = now()
         WHERE id = $1",
    )
    .bind(id)
    .bind(&b.name)
    .bind(&b.colour)
    .bind(brain_bytes(&b.brain))
    .bind(to_i32(b.stars)?)
    .bind(to_i32(b.teaches)?)
    .bind(to_i32(b.practiced)?)
    .execute(&mut *tx)
    .await?;
    if done.rows_affected() == 0 {
        return Ok(false);
    }
    sqlx::query("DELETE FROM lesson_samples WHERE brainling_id = $1")
        .bind(id)
        .execute(&mut *tx)
        .await?;
    write_lessons(&mut tx, id, &b.lessons, 0).await?;
    tx.commit().await?;
    Ok(true)
}

/// Loads a Brainling; `None` when there is no such Brainling.
///
/// # Errors
/// Fails when the database does, or the stored brain doesn't fit the simulation.
pub async fn load_brainling(db: &PgPool, id: Uuid) -> StoreResult<Option<StoredBrainling>> {
    let Some(row) = sqlx::query(
        "SELECT name, colour, brain, stars, teaches, practiced FROM brainlings WHERE id = $1",
    )
    .bind(id)
    .fetch_optional(db)
    .await?
    else {
        return Ok(None);
    };
    let brain = brain_from_b64(
        &STANDARD.encode(row.get::<Vec<u8>, _>("brain")),
        &ARCHITECTURE,
    )
    .map_err(|e| StoreError::Corrupt(e.to_string()))?;
    let mut lessons = Dataset::default();
    for s in sqlx::query("SELECT action, weight, observation FROM lesson_samples WHERE brainling_id = $1 ORDER BY seq")
        .bind(id)
        .fetch_all(db)
        .await?
    {
        lessons.samples.push(Sample {
            obs: s.get("observation"),
            // The column is checked to be 0..=5, so it always fits.
            action: u8::try_from(s.get::<i16, _>("action")).unwrap_or(u8::MAX),
            weight: s.get("weight"),
        });
    }
    Ok(Some(StoredBrainling {
        name: row.get("name"),
        colour: row.get("colour"),
        brain,
        lessons,
        stars: to_u32(row.get("stars"))?,
        teaches: to_u32(row.get("teaches"))?,
        practiced: to_u32(row.get("practiced"))?,
    }))
}
