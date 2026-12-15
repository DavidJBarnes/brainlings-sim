-- Training now keeps a running average of the weights (#245), so the reference Brainlings were
-- retrained: estimate every library course's suggested IQ again (in the background at startup).
UPDATE courses SET suggested_iq = NULL, suggested_plus = false;
