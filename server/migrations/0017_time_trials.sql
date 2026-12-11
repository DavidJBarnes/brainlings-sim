-- Time trials (#235): a kid runs their Brainling on a family course whenever they like, and the
-- family's best times on it make a board. A run counts only on the layout it was run on: changing
-- the course (walls, goal, time limit) starts a fresh board.
CREATE TABLE trials (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    course_id      uuid NOT NULL REFERENCES courses (id) ON DELETE CASCADE,
    -- Fingerprint of the course as run (SHA-256 of its world and time limit, hex).
    layout         text NOT NULL,
    profile_id     uuid NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
    brainling_id   uuid NOT NULL REFERENCES brainlings (id) ON DELETE CASCADE,
    -- The Brainling's name when it ran.
    brainling_name text NOT NULL,
    complete       boolean NOT NULL,
    trapped        boolean NOT NULL,
    ticks          integer NOT NULL CHECK (ticks >= 0),
    progress       integer NOT NULL CHECK (progress >= 0),
    created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX trials_board ON trials (course_id, layout);
CREATE INDEX trials_profile ON trials (profile_id);
