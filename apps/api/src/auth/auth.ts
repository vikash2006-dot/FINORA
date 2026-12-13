import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
  createParamDecorator,
} from "@nestjs/common";
import { createClient } from "@supabase/supabase-js";
import type { Request } from "express";
import { z } from "zod";
import { loadEnv } from "../config/env";

const claimsSchema = z.object({
  sub: z.uuid(),
  iss: z.string(),
  aud: z.union([z.string(), z.array(z.string())]),
  exp: z.number().int().positive(),
  amr: z
    .array(z.object({ method: z.string(), timestamp: z.number().int() }))
    .optional(),
});
export interface Identity {
  subject: string;
  email: string;
  name: string;
  recentPassword: boolean;
}
export function validateClaims(
  input: unknown,
  subject: string,
  issuer: string,
  audience: string,
  now = Math.floor(Date.now() / 1000),
) {
  const parsed = claimsSchema.safeParse(input);
  if (!parsed.success) throw new UnauthorizedException();
  const claims = parsed.data;
  if (
    claims.sub !== subject ||
    claims.iss !== issuer ||
    ![claims.aud].flat().includes(audience) ||
    claims.exp <= now
  )
    throw new UnauthorizedException();
  return (
    claims.amr?.some(
      (entry) =>
        entry.method === "password" &&
        entry.timestamp <= now &&
        entry.timestamp >= now - 300,
    ) ?? false
  );
}

@Injectable()
export class AuthProvider {
  private readonly env = loadEnv();
  private readonly options = {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  };
  private readonly client = createClient(
    this.env.SUPABASE_URL,
    this.env.SUPABASE_PUBLISHABLE_KEY,
    this.options,
  );

  async verify(token: string): Promise<Identity> {
    const { data, error } = await this.client.auth.getUser(token);
    if (error || !data.user?.email || !data.user.email_confirmed_at)
      throw new UnauthorizedException();
    // getUser verifies the exact token through Auth before its claims are read.
    let claims: unknown;
    try {
      claims = JSON.parse(
        Buffer.from(token.split(".")[1], "base64url").toString("utf8"),
      );
    } catch {
      throw new UnauthorizedException();
    }
    const recentPassword = validateClaims(
      claims,
      data.user.id,
      this.env.SUPABASE_JWT_ISSUER,
      this.env.SUPABASE_JWT_AUDIENCE,
    );
    const name = data.user.user_metadata.full_name;
    return {
      subject: data.user.id,
      email: data.user.email.toLowerCase(),
      name: typeof name === "string" ? name.trim().slice(0, 80) : "",
      recentPassword,
    };
  }

  get admin() {
    if (!this.env.serviceRoleKey) return undefined;
    return createClient(
      this.env.SUPABASE_URL,
      this.env.serviceRoleKey,
      this.options,
    ).auth.admin;
  }
}

type IdentityRequest = Request & { identity: Identity };
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly provider: AuthProvider) {}
  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<IdentityRequest>();
    const match = /^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/.exec(
      request.headers.authorization ?? "",
    );
    if (!match) throw new UnauthorizedException();
    request.identity = await this.provider.verify(match[1]);
    return true;
  }
}
export const CurrentIdentity = createParamDecorator(
  (_: unknown, context: ExecutionContext) =>
    context.switchToHttp().getRequest<IdentityRequest>().identity,
);
