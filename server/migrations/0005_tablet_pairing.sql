-- Kids' tablets join the family with a one-time code instead of the parent's email (#130).

-- Devices signed in by email are the parent's; devices that joined with a code are kids'.
ALTER TABLE devices ADD COLUMN grown_up boolean NOT NULL DEFAULT true;

CREATE TABLE device_pairings (
    code_hash  text PRIMARY KEY,
    family_id  uuid NOT NULL REFERENCES families (id) ON DELETE CASCADE,
    -- The kid the tablet is for (null: a shared tablet, which shows "Who's playing?").
    profile_id uuid REFERENCES profiles (id) ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL,
    used_at    timestamptz
);

-- Wrong codes, so guessing is throttled (no personal data: just when).
CREATE TABLE pairing_failures (
    at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX pairing_failures_at ON pairing_failures (at);
