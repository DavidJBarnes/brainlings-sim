-- A Brainling's look (#206): picked in Brainlings Studio. Cosmetic only; the defaults are the look
-- every Brainling had before.
ALTER TABLE brainlings
    ADD COLUMN body text NOT NULL DEFAULT 'round' CHECK (body IN ('round', 'tall', 'chunky')),
    ADD COLUMN eyes text NOT NULL DEFAULT 'big' CHECK (eyes IN ('big', 'sleepy', 'happy', 'wink')),
    ADD COLUMN hat  text NOT NULL DEFAULT 'none'
        CHECK (hat IN ('none', 'crown', 'cap', 'bow', 'party', 'antenna'));

-- Each racer's look, frozen with its brain, so both tablets draw it the same.
ALTER TABLE race_racers
    ADD COLUMN brainling_body text,
    ADD COLUMN brainling_eyes text,
    ADD COLUMN brainling_hat  text;
