-- The dizzy rule (#224) changes how Brainlings act in a Try, so one reference Brainling's IQ moved
-- (102 -> 96): estimate every library course's suggested IQ again (in the background at startup).
UPDATE courses SET suggested_iq = NULL, suggested_plus = false;
