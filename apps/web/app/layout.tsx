import type { Metadata } from "next";
import { cookies, headers } from "next/headers";
import "@fontsource-variable/inter";
import "./globals.css";
import "./workspace.css";

export const metadata: Metadata = {
  title: {
    default: "FINORA | Your Money. Your Future. Your AI.",
    template: "%s | FINORA",
  },
  description: "Your intelligent personal finance companion.",
};
export default async function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const theme = (await cookies()).get("finora-theme")?.value;
  await headers();
  return (
    <html
      lang="en-IN"
      data-scroll-behavior="smooth"
      data-theme={theme === "light" || theme === "dark" ? theme : "system"}
    >
      <body>{children}</body>
    </html>
  );
}
