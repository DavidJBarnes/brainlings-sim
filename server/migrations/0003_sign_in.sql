-- Sign-in (#104): one-time email links, signed-in devices, and which kid is playing on a device.
-- Only hashes of tokens are stored, so a database leak can't be used to sign in.

-- A one-time sign-in link sent to a parent. Expired links are cleared out regularly.
CREATE TABLE sign_in_links (
    token_hash text PRIMARY KEY,
    email      text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL,
    used_at    timestamptz
);
CREATE INDEX sign_in_links_email ON sign_in_links (email, created_at);

-- A device signed in to a family (a tablet, a library computer). Signing out revokes it.
CREATE TABLE devices (
    token_hash   text PRIMARY KEY,
    family_id    uuid NOT NULL REFERENCES families (id) ON DELETE CASCADE,
    created_at   timestamptz NOT NULL DEFAULT now(),
    last_seen_at timestamptz NOT NULL DEFAULT now(),
    revoked_at   timestamptz
);
CREATE INDEX devices_family ON devices (family_id);

-- A kid playing on a family device, after picking their profile and picture code.
CREATE TABLE profile_sessions (
    token_hash        text PRIMARY KEY,
    device_token_hash text NOT NULL REFERENCES devices (token_hash) ON DELETE CASCADE,
    profile_id        uuid NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
    created_at        timestamptz NOT NULL DEFAULT now()
);
