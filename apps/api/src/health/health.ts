import { Controller, Get, ServiceUnavailableException } from "@nestjs/common";
import { loadEnv } from "../config/env";
import { Database } from "../database/database";

@Controller("health")
export class HealthController {
  private readonly env = loadEnv();
  constructor(private readonly db: Database) {}
  @Get() health() {
    return { status: "ok" };
  }
  @Get("ready") async ready() {
    try {
      const [, auth] = await Promise.all([
        this.db.$queryRaw`SELECT 1 FROM users LIMIT 1`,
        fetch(new URL("/auth/v1/health", this.env.SUPABASE_URL), {
          headers: { apikey: this.env.SUPABASE_PUBLISHABLE_KEY },
          signal: AbortSignal.timeout(3000),
        }),
      ]);
      if (!auth.ok) throw new Error();
      return { status: "ready" };
    } catch {
      throw new ServiceUnavailableException();
    }
  }
}
