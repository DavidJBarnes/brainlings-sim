-- The IQ test gained a box level (#214), so the reference Brainlings' IQs moved: estimate every
-- library course's suggested IQ again (the server does it in the background at startup).
UPDATE courses SET suggested_iq = NULL, suggested_plus = false;
