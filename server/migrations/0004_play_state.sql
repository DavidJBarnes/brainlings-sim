-- What a kid is in the middle of (#105): the course on the arena (a course row kept out of the
-- library), their settings, and which Brainling is active.

ALTER TABLE courses ADD COLUMN in_library boolean NOT NULL DEFAULT true;

CREATE TABLE profile_settings (
    profile_id       uuid PRIMARY KEY REFERENCES profiles (id) ON DELETE CASCADE,
    muted            boolean NOT NULL DEFAULT false,
    glow             boolean NOT NULL DEFAULT true,
    pads             boolean NOT NULL DEFAULT false,
    active_brainling uuid REFERENCES brainlings (id) ON DELETE SET NULL,
    current_course   uuid REFERENCES courses (id) ON DELETE SET NULL,
    updated_at       timestamptz NOT NULL DEFAULT now()
);
