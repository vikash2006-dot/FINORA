import { NextRequest, NextResponse } from "next/server";
import { authConfigured, supabase } from "@/lib/supabase";

export async function GET(request: NextRequest) {
  const origin = process.env.NEXT_PUBLIC_APP_URL ?? request.nextUrl.origin;
  const code = request.nextUrl.searchParams.get("code");
  if (authConfigured() && code) {
    const auth = await supabase();
    const { data, error } = await auth.auth.exchangeCodeForSession(code);
    if (!error && data.user?.email_confirmed_at) {
      return NextResponse.redirect(new URL("/dashboard", origin));
    }
  }
  return NextResponse.redirect(new URL("/sign-in?reason=link", origin));
}
