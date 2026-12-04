-- What each kid can do (#149): Try is always on; building courses and Teach mode are grown-up
-- switches, off to start with (the playtest kids weren't ready for them).
ALTER TABLE profiles ADD COLUMN can_build boolean NOT NULL DEFAULT false;
ALTER TABLE profiles ADD COLUMN can_teach boolean NOT NULL DEFAULT false;
