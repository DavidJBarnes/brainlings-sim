-- Races between two kids of a family (#167). A race keeps frozen copies of what it needs to be
-- played back on both tablets (a copy of the course and both brains) for a while, and its
-- official result for good.

CREATE TABLE races (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    family_id   uuid NOT NULL REFERENCES families (id) ON DELETE CASCADE,
    -- The frozen copy of the course (a course row kept out of the library); gone once pruned.
    course_id   uuid REFERENCES courses (id) ON DELETE SET NULL,
    course_name text NOT NULL,
    seed        bigint NOT NULL CHECK (seed BETWEEN 0 AND 4294967295),
    limit_ticks integer NOT NULL CHECK (limit_ticks > 0),
    status      text NOT NULL DEFAULT 'waiting'
                CHECK (status IN ('waiting', 'racing', 'declined', 'cancelled')),
    -- 0: the challenger won, 1: the opponent, 2: a tie (set when the race is run).
    winner      smallint CHECK (winner BETWEEN 0 AND 2),
    created_at  timestamptz NOT NULL DEFAULT now(),
    start_at    timestamptz
);
CREATE INDEX races_family ON races (family_id);

-- The two racers: side 0 challenged, side 1 was challenged.
CREATE TABLE race_racers (
    race_id          uuid NOT NULL REFERENCES races (id) ON DELETE CASCADE,
    side             smallint NOT NULL CHECK (side IN (0, 1)),
    profile_id       uuid NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
    -- Their Brainling, frozen when they joined (the opponent's on accepting).
    brainling_name   text,
    brainling_colour text,
    brain            bytea,
    -- How it went (set when the race is run).
    complete         boolean,
    trapped          boolean,
    ticks            integer CHECK (ticks >= 0),
    progress         integer CHECK (progress >= 0),
    PRIMARY KEY (race_id, side)
);
CREATE INDEX race_racers_profile ON race_racers (profile_id);
