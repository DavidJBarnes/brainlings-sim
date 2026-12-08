-- A library course's suggested IQ (#189): the lowest reference Brainling IQ that usually completes
-- it. NULL until estimated; "plus" when even the strongest reference couldn't (the IQ is then the
-- strongest's: "IQ 102+").
ALTER TABLE courses ADD COLUMN suggested_iq integer CHECK (suggested_iq >= 0);
ALTER TABLE courses ADD COLUMN suggested_plus boolean NOT NULL DEFAULT false;
