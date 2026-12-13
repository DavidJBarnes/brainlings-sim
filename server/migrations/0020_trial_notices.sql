-- "Ava beat your time!" (#243): when a time trial takes the top spot on a course's board from
-- another kid, that kid gets a notice to see next time they play.
CREATE TABLE trial_notices (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    -- The kid whose top time was beaten.
    profile_id     uuid NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
    course_id      uuid NOT NULL REFERENCES courses (id) ON DELETE CASCADE,
    -- Who beat it, with which Brainling (its name then), and the new time.
    by_profile     uuid NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
    brainling_name text NOT NULL,
    ticks          integer NOT NULL CHECK (ticks >= 0),
    seen           boolean NOT NULL DEFAULT false,
    created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX trial_notices_unseen ON trial_notices (profile_id) WHERE NOT seen;
