-- Perfectum (third demo): one database and one owner role for perfectum-api, in the Postgres of a DriveLink
-- environment. Idempotent: the perfectum-db-init container runs it on each "env up --perfectum on".
SELECT 'CREATE ROLE perfectum LOGIN PASSWORD ''perfectum''' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'perfectum')\gexec
SELECT 'CREATE DATABASE perfectum OWNER perfectum' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'perfectum')\gexec
REVOKE CONNECT ON DATABASE perfectum FROM PUBLIC;
