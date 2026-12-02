-- Baseline: the schema arrives with the database-schema ticket (#103). Migrations are applied in
-- order on every server start, so each later change is a new numbered file.
SELECT 1;
