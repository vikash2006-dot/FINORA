import { randomBytes } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

if (existsSync(".env") || existsSync("apps/web/.env.local")) {
  console.log("Existing environment files retained.");
  process.exit(0);
}
const environment = spawnSync(
  "pnpm",
  ["exec", "supabase", "status", "-o", "json"],
  { encoding: "utf8" },
);
if (environment.status !== 0) throw new Error("Start local Supabase first.");
const status = JSON.parse(environment.stdout);
const supabaseUrl = status.API_URL;
const key = status.ANON_KEY || status.PUBLISHABLE_KEY;
const admin = status.SERVICE_ROLE_KEY || status.SECRET_KEY;
if (!supabaseUrl || !key || !admin || !status.DB_URL)
  throw new Error("Local Supabase status is missing connection fields.");

const database = new URL(status.DB_URL);
database.searchParams.set("schema", "finora");
const password = randomBytes(32).toString("hex");
const restricted = new URL(database);
restricted.username = "finora_app";
restricted.password = password;
const containerDatabase = new URL(restricted);
containerDatabase.hostname = "supabase_db_finora";
containerDatabase.port = "5432";

// Input reaches psql over stdin so the role password is absent from command arguments.
const bootstrap = `
DO $$ BEGIN
  CREATE ROLE finora_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
ALTER ROLE finora_app PASSWORD '${password}';
CREATE SCHEMA IF NOT EXISTS finora;
REVOKE ALL ON SCHEMA finora FROM PUBLIC;
GRANT USAGE ON SCHEMA finora TO finora_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA finora GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO finora_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA finora GRANT USAGE, SELECT ON SEQUENCES TO finora_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA finora TO finora_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA finora TO finora_app;
`;
const databaseSetup = spawnSync(
  "docker",
  [
    "exec",
    "-i",
    "supabase_db_finora",
    "psql",
    "-U",
    "postgres",
    "-d",
    "postgres",
    "-q",
    "-v",
    "ON_ERROR_STOP=1",
  ],
  { input: bootstrap, encoding: "utf8" },
);
if (databaseSetup.status !== 0)
  throw new Error(
    "Could not prepare the isolated FINORA schema and access role.",
  );
function env(path, entries) {
  writeFileSync(
    path,
    Object.entries(entries)
      .map(([name, value]) => `${name}=${value}`)
      .join("\n") + "\n",
    { mode: 0o600, flag: "wx" },
  );
}
env(".env", {
  NODE_ENV: "development",
  DATABASE_URL: restricted.toString(),
  FINORA_COMPOSE_DATABASE_URL: containerDatabase.toString(),
  MIGRATION_DATABASE_URL: database.toString(),
  SUPABASE_URL: supabaseUrl,
  SUPABASE_JWT_ISSUER: `${supabaseUrl}/auth/v1`,
  SUPABASE_JWT_AUDIENCE: "authenticated",
  SUPABASE_PUBLISHABLE_KEY: key,
  SUPABASE_SERVICE_ROLE_KEY: admin,
  CORS_ALLOWED_ORIGINS: "http://localhost:3000",
  AI_PROVIDER: "mock",
});
env("apps/web/.env.local", {
  NEXT_PUBLIC_APP_URL: "http://localhost:3000",
  NEXT_PUBLIC_API_URL: "http://localhost:4000/api/v1",
  NEXT_PUBLIC_SUPABASE_URL: supabaseUrl,
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: key,
});
console.log("Created local environment files.");
