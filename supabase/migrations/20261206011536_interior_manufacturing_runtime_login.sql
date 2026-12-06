BEGIN;
-- Dedicated service login. Password is provisioned separately as a secret;
-- credentials must never be stored in migration history or source.
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='bella_interior_runtime_login') THEN
   CREATE ROLE bella_interior_runtime_login LOGIN NOINHERIT NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION CONNECTION LIMIT 12;
 END IF;
END $$;
GRANT CONNECT ON DATABASE postgres TO bella_interior_runtime_login;
GRANT bella_interior_manufacturing_runtime TO bella_interior_runtime_login WITH INHERIT FALSE, SET TRUE;
COMMIT;
