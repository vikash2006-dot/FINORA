import { config } from "dotenv";
import { resolve } from "node:path";
import { z } from "zod";

config({
  path: [resolve(process.cwd(), ".env"), resolve(process.cwd(), "../../.env")],
  quiet: true,
});

const schema = z.object({
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
  API_PORT: z.coerce.number().int().positive().default(4000),
  DATABASE_URL: z.string().regex(/^postgres(ql)?:\/\//),
  SUPABASE_URL: z.url(),
  SUPABASE_JWT_ISSUER: z.url(),
  SUPABASE_JWT_AUDIENCE: z.string().min(1).default("authenticated"),
  SUPABASE_PUBLISHABLE_KEY: z.string().min(1),
  CORS_ALLOWED_ORIGINS: z.string().default("http://localhost:3000"),
});

export function loadEnv() {
  const parsed = schema.safeParse(process.env);
  if (!parsed.success)
    throw new Error(
      `Invalid API configuration fields: ${parsed.error.issues.map((issue) => issue.path.join(".")).join(", ")}`,
    );
  const env = parsed.data;
  const origins = env.CORS_ALLOWED_ORIGINS.split(",").map((value) =>
    value.trim(),
  );
  if (
    origins.some((value) => {
      try {
        const url = new URL(value);
        return (
          url.origin !== value ||
          !(
            env.NODE_ENV === "production" ? ["https:"] : ["http:", "https:"]
          ).includes(url.protocol)
        );
      } catch {
        return true;
      }
    })
  )
    throw new Error("CORS_ALLOWED_ORIGINS must contain exact origins");
  if (
    env.NODE_ENV === "production" &&
    [env.SUPABASE_URL, env.SUPABASE_JWT_ISSUER].some(
      (value) => new URL(value).protocol !== "https:",
    )
  )
    throw new Error("Production authentication requires HTTPS");
  return {
    ...env,
    origins,
    serviceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY || undefined,
  };
}
