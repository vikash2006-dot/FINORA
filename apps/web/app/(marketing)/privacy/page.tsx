import { Brand } from "@/components/layout/brand";
export default function PrivacyPage() {
  return (
    <main className="legal wrap">
      <Brand />
      <p className="eyebrow">DEVELOPMENT DRAFT</p>
      <h1>Privacy information</h1>
      <p>Professional review is required before public launch.</p>
      <h2>Information you share</h2>
      <p>
        FINORA stores your account email, profile, objectives, preferences,
        consent decisions and any financial estimates you enter. Supabase Auth
        handles passwords and account verification.
      </p>
      <h2>Optional permissions</h2>
      <p>
        AI processing, analytics, email notifications and personalised insights
        default to disabled. You can revoke each permission independently. The
        current AI service receives no financial data.
      </p>
      <h2>Access and deletion</h2>
      <p>
        Use Settings or Vault to export your stored application data. Account
        deletion requires your current password and explicit confirmation. A
        deletion that cannot finish may require operator assistance.
      </p>
    </main>
  );
}
