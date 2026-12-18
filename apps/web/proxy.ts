import { createHash, timingSafeEqual } from "node:crypto";
import { createServerClient } from "@supabase/ssr";
import { NextRequest, NextResponse } from "next/server";

export async function proxy(request: NextRequest) {
  // The extra preview password gate is opt-in. Without it, visitors reach
  // FINORA's own sign-in, which still protects every user's data.
  const restrictedPreview = process.env.FINORA_RESTRICTED_PREVIEW === "1";
  if (restrictedPreview) {
    const user = process.env.FINORA_PREVIEW_USER;
    const password = process.env.FINORA_PREVIEW_PASSWORD;
    const headers = { "Cache-Control": "private, no-store" };
    if (!user || user.includes(":") || !password || password.length < 24) {
      return new NextResponse("Preview configuration unavailable", {
        status: 503,
        headers,
      });
    }
    const digest = (value: string) =>
      createHash("sha256").update(value).digest();
    const expected =
      "Basic " + Buffer.from(`${user}:${password}`).toString("base64");
    const actual = request.headers.get("authorization") ?? "";
    if (
      actual.length > 4096 ||
      !timingSafeEqual(digest(actual), digest(expected))
    ) {
      return new NextResponse("Private FINORA preview", {
        status: 401,
        headers: {
          ...headers,
          "WWW-Authenticate": 'Basic realm="FINORA Preview", charset="UTF-8"',
        },
      });
    }
  }

  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const production = process.env.NODE_ENV === "production";
  const origin = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
  const policy = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${production ? "" : " 'unsafe-eval'"}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    `connect-src 'self'${production ? "" : " ws:"}`,
    "frame-ancestors 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join("; ");
  const forwarded = new Headers(request.headers);
  if (restrictedPreview) forwarded.delete("authorization");
  forwarded.set("x-nonce", nonce);
  forwarded.set("Content-Security-Policy", policy);
  let response = NextResponse.next({ request: { headers: forwarded } });
  const authUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  const privatePath = /^\/(dashboard|onboarding)(\/|$)/.test(
    request.nextUrl.pathname,
  );
  if (privatePath && (!authUrl || !key)) {
    response = NextResponse.redirect(
      new URL("/sign-in?reason=session", request.url),
    );
  } else if (authUrl && key && privatePath) {
    const auth = createServerClient(authUrl, key, {
      cookieOptions: {
        httpOnly: true,
        sameSite: "lax",
        secure: origin.startsWith("https://"),
        path: "/",
      },
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll: (updates) => {
          updates.forEach(({ name, value }) =>
            request.cookies.set(name, value),
          );
          forwarded.set("cookie", request.cookies.toString());
          response = NextResponse.next({ request: { headers: forwarded } });
          updates.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options),
          );
        },
      },
    });
    const { data } = await auth.auth.getUser();
    if (!data.user?.email_confirmed_at) {
      const redirect = NextResponse.redirect(
        new URL("/sign-in?reason=session", request.url),
      );
      response.cookies
        .getAll()
        .forEach((cookie) => redirect.cookies.set(cookie));
      response = redirect;
    }
  }
  response.headers.set("Content-Security-Policy", policy);
  response.headers.set("X-Frame-Options", "DENY");
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  response.headers.set(
    "Permissions-Policy",
    "camera=(), microphone=(), geolocation=(), payment=()",
  );
  if (origin.startsWith("https://"))
    response.headers.set("Strict-Transport-Security", "max-age=31536000");
  if (privatePath || restrictedPreview)
    response.headers.set("Cache-Control", "private, no-store");
  return response;
}
export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|woff2)$).*)",
  ],
};
