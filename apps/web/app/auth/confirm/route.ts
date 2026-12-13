import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";
import { authConfigured, supabase } from "@/lib/supabase";

export async function GET(request: NextRequest) {
  const origin = process.env.NEXT_PUBLIC_APP_URL ?? request.nextUrl.origin;
  const { searchParams } = request.nextUrl;
  const token_hash = searchParams.get("token_hash");
  const type = searchParams.get("type");
  if (
    authConfigured() &&
    token_hash &&
    (type === "email" || type === "recovery")
  ) {
    const auth = await supabase();
    const { data, error } = await auth.auth.verifyOtp({ token_hash, type });
    if (!error && data.user?.email_confirmed_at) {
      if (type === "recovery")
        (await cookies()).set("finora-recovery", data.user.id, {
          httpOnly: true,
          secure: origin.startsWith("https://"),
          sameSite: "strict",
          path: "/",
          maxAge: 600,
        });
      return NextResponse.redirect(
        new URL(type === "recovery" ? "/reset-password" : "/dashboard", origin),
      );
    }
  }
  return NextResponse.redirect(new URL("/sign-in?reason=link", origin));
}
