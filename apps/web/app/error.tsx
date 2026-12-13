"use client";
import Link from "next/link";
import { Button } from "@/components/ui/button";
export default function ErrorPage({ reset }: { reset: () => void }) {
  return (
    <main className="wizard-page">
      <section className="panel wizard">
        <h1>Workspace unavailable</h1>
        <p className="muted">
          FINORA couldn’t load this page. Try again in a moment.
        </p>
        <div className="button-row">
          <Button onClick={reset}>Try again</Button>
          <Link href="/sign-in">Back to sign in</Link>
        </div>
      </section>
    </main>
  );
}
