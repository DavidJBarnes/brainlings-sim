-- Players and what they own (#103). Typed columns throughout; no JSON. Sign-in links, sessions
-- and devices arrive with sign-in (#104).

CREATE TYPE ball_colour AS ENUM ('red', 'blue', 'green', 'yellow');
CREATE TYPE pad_symbol AS ENUM ('star', 'moon', 'heart', 'sun');
CREATE TYPE object_kind AS ENUM ('wall', 'ball', 'home_pad', 'spooky', 'door');
CREATE TYPE goal_effect AS ENUM ('open_door', 'complete');

-- A family: one parent's email; everything else hangs off it and goes when it goes.
CREATE TABLE families (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    parent_email text NOT NULL UNIQUE CHECK (position('@' IN parent_email) > 1),
    created_at   timestamptz NOT NULL DEFAULT now()
);

-- A kid in the family. No email or password: a first name or nickname, a colour, and a picture
-- code (stored hashed) to pick the profile on a family device.
CREATE TABLE profiles (
    id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    family_id         uuid NOT NULL REFERENCES families (id) ON DELETE CASCADE,
    name              text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 24),
    colour            text NOT NULL CHECK (colour ~ '^#[0-9a-f]{6}$'),
    picture_code_hash text NOT NULL,
    created_at        timestamptz NOT NULL DEFAULT now(),
    UNIQUE (family_id, name)
);

-- A Brainling: its look, its brain (the network's weights, binary) and its record.
CREATE TABLE brainlings (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    profile_id uuid NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
    name       text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 12),
    colour     text NOT NULL CHECK (colour ~ '^#[0-9a-f]{6}$'),
    brain      bytea NOT NULL,
    stars      integer NOT NULL DEFAULT 0 CHECK (stars >= 0),
    teaches    integer NOT NULL DEFAULT 0 CHECK (teaches >= 0),
    practiced  integer NOT NULL DEFAULT 0 CHECK (practiced >= 0),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX brainlings_profile ON brainlings (profile_id);

-- A Brainling's lessons, oldest first: what it saw and what it was shown to do.
CREATE TABLE lesson_samples (
    brainling_id uuid NOT NULL REFERENCES brainlings (id) ON DELETE CASCADE,
    seq          integer NOT NULL CHECK (seq >= 0),
    action       smallint NOT NULL CHECK (action BETWEEN 0 AND 5),
    weight       real NOT NULL CHECK (weight > 0),
    observation  real[] NOT NULL CHECK (cardinality(observation) > 0),
    PRIMARY KEY (brainling_id, seq)
);

-- A course: where things start, how long a Try lasts.
CREATE TABLE courses (
    id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    profile_id        uuid NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
    name              text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 24),
    try_ticks         integer NOT NULL DEFAULT 600 CHECK (try_ticks > 0),
    brainling_x       real NOT NULL,
    brainling_z       real NOT NULL,
    brainling_heading real NOT NULL,
    avatar_x          real NOT NULL,
    avatar_z          real NOT NULL,
    avatar_heading    real NOT NULL,
    next_object_id    integer NOT NULL CHECK (next_object_id > 0),
    created_at        timestamptz NOT NULL DEFAULT now(),
    updated_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX courses_profile ON courses (profile_id);

-- What's placed on a course. `object_id` is the simulation's id, which goal rules refer to.
CREATE TABLE course_objects (
    course_id uuid NOT NULL REFERENCES courses (id) ON DELETE CASCADE,
    object_id integer NOT NULL CHECK (object_id > 0),
    kind      object_kind NOT NULL,
    x         real NOT NULL,
    z         real NOT NULL,
    colour    ball_colour NOT NULL DEFAULT 'red',
    symbol    pad_symbol NOT NULL DEFAULT 'star',
    open      boolean NOT NULL DEFAULT false,
    PRIMARY KEY (course_id, object_id)
);

-- The course's goal, rule by rule, in order. No rules means the default goal (red on star).
CREATE TABLE goal_rules (
    course_id uuid NOT NULL REFERENCES courses (id) ON DELETE CASCADE,
    position  smallint NOT NULL CHECK (position >= 0),
    effect    goal_effect NOT NULL,
    door_id   integer,
    PRIMARY KEY (course_id, position),
    CHECK ((effect = 'open_door') = (door_id IS NOT NULL)),
    FOREIGN KEY (course_id, door_id) REFERENCES course_objects (course_id, object_id) ON DELETE CASCADE
);

-- A rule's conditions: a ball of a colour on a pad with a symbol.
CREATE TABLE goal_conditions (
    course_id     uuid NOT NULL,
    rule_position smallint NOT NULL,
    position      smallint NOT NULL CHECK (position >= 0),
    colour        ball_colour NOT NULL,
    symbol        pad_symbol NOT NULL,
    PRIMARY KEY (course_id, rule_position, position),
    FOREIGN KEY (course_id, rule_position) REFERENCES goal_rules (course_id, position) ON DELETE CASCADE
);
