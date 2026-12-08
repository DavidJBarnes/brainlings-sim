-- The IQ test gained a Forks level (#223), so the reference Brainlings' IQs may move: estimate every
-- library course's suggested IQ again (in the background at startup).
UPDATE courses SET suggested_iq = NULL, suggested_plus = false;
