-- A Brainling's IQ tests (#187): run by the server whenever its brain changes, kept as a history.
CREATE TABLE iq_tests (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    brainling_id uuid NOT NULL REFERENCES brainlings (id) ON DELETE CASCADE,
    iq           integer NOT NULL CHECK (iq >= 0),
    completed    integer NOT NULL CHECK (completed >= 0),
    trapped      integer NOT NULL CHECK (trapped >= 0),
    -- Lessons the Brainling had when tested.
    lessons      integer NOT NULL CHECK (lessons >= 0),
    -- The tested brain (SHA-256), so the same brain isn't tested twice.
    brain_hash   bytea NOT NULL,
    tested_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX iq_tests_brainling ON iq_tests (brainling_id, tested_at);

-- Courses completed at each level of a test.
CREATE TABLE iq_test_levels (
    test_id   uuid NOT NULL REFERENCES iq_tests (id) ON DELETE CASCADE,
    level     smallint NOT NULL CHECK (level > 0),
    completed smallint NOT NULL CHECK (completed >= 0),
    PRIMARY KEY (test_id, level)
);
