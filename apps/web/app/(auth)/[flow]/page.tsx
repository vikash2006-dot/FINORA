import Link from "next/link";
import { notFound } from "next/navigation";
import { Brand } from "@/components/layout/brand";
import { AuthForm } from "@/components/forms/auth-form";
import { authSchemas, type AuthFlow } from "@/lib/auth-schema";
import { buttonClass } from "@/components/ui/button";

const copy = {
  "sign-up": [
    "Make money make sense.",
    "Create your FINORA account to get started.",
  ],
  "sign-in": ["Welcome back.", "Sign in to your FINORA workspace."],
  "forgot-password": [
    "Reset your password.",
    "Enter your email to request a secure reset link.",
  ],
  "reset-password": [
    "Choose a new password.",
    "Use at least 12 characters and confirm your new password.",
  ],
};
const reasons: Record<string, string> = {
  session: "Sign in to continue to your workspace.",
  reset: "Your password was updated. Sign in with your new password.",
  link: "That link could not be verified. Request a fresh link or sign in.",
};
export default async function AuthPage({
  params,
  searchParams,
}: {
  params: Promise<{ flow: string }>;
  searchParams: Promise<{ reason?: string; flow?: string }>;
}) {
  const { flow } = await params;
  const query = await searchParams;
  if (flow !== "verify-email" && !Object.hasOwn(authSchemas, flow)) notFound();
  const verify = flow === "verify-email";
  const text = verify
    ? [
        "Check your inbox.",
        query.flow === "recovery"
          ? "If an account can receive a password reset, its email will contain a secure link."
          : "Follow the verification link in your email to finish creating your account.",
      ]
    : copy[flow as AuthFlow];
  return (
    <main className="auth-shell">
      <aside className="auth-aside">
        <Brand />
        <div>
          <p className="eyebrow">YOUR PERSONAL FINANCE WORKSPACE</p>
          <h2>
            Your Money.
            <br />
            Your Future.
            <br />
            <em>Your AI.</em>
          </h2>
          <p>Intelligence meets financial freedom.</p>
        </div>
      </aside>
      <section className="auth-main">
        <div className="auth-card">
          <div className="auth-mobile">
            <Brand />
          </div>
          <h1>{text[0]}</h1>
          <p className="muted">{text[1]}</p>
          {query.reason && reasons[query.reason] && (
            <p role="status" className="notice">
              {reasons[query.reason]}
            </p>
          )}
          {verify ? (
            <Link className={buttonClass()} href="/sign-in">
              Back to sign in
            </Link>
          ) : (
            <AuthForm key={flow} flow={flow as AuthFlow} />
          )}
          {!verify && (
            <p className="muted">
              {flow === "sign-in" ? (
                <>
                  New to FINORA? <Link href="/sign-up">Create an account</Link>
                </>
              ) : (
                <Link href="/sign-in">Back to sign in</Link>
              )}
            </p>
          )}
        </div>
      </section>
    </main>
  );
}
