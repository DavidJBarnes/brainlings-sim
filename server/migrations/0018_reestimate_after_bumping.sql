-- New rules stop Brainlings getting stuck (walking into walls, looking left and right on the spot;
-- #239), so the reference Brainlings' IQs moved: estimate every library course's suggested IQ again
-- (in the background at startup).
UPDATE courses SET suggested_iq = NULL, suggested_plus = false;
