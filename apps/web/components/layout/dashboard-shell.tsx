"use client";

import { useRef, useState, useTransition } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Bell, Menu, Moon, Sun, X } from "lucide-react";
import type { Theme } from "@finora/shared-types";
import { signOut } from "@/lib/auth-actions";
import { saveTheme } from "@/lib/account-actions";
import { Brand } from "./brand";
import { modules } from "./modules";

export function DashboardShell({
  name,
  theme,
  children,
}: {
  name: string;
  theme: Theme;
  children: React.ReactNode;
}) {
  const path = usePathname();
  const active = path.split("/")[2] || "overview";
  const drawer = useRef<HTMLDialogElement>(null);
  const [chosen, setChosen] = useState(theme);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const choose = () =>
    start(async () => {
      const next =
        chosen === "dark" ||
        (chosen === "system" &&
          matchMedia("(prefers-color-scheme: dark)").matches)
          ? "light"
          : "dark";
      const result = await saveTheme(next);
      if (result.error) setError(result.error);
      else {
        setChosen(next);
        document.documentElement.dataset.theme = next;
        setError("");
      }
    });
  const navigation = (mobile = false) => (
    <nav
      aria-label={
        mobile ? "Mobile dashboard navigation" : "Dashboard navigation"
      }
    >
      {Object.entries(modules).map(([id, [label, , Icon]]) => (
        <Link
          key={id}
          href={id === "overview" ? "/dashboard" : `/dashboard/${id}`}
          aria-current={active === id ? "page" : undefined}
          onClick={mobile ? () => drawer.current?.close() : undefined}
        >
          <Icon size={17} />
          {label}
        </Link>
      ))}
    </nav>
  );
  return (
    <div className="dashboard-shell">
      <aside className="sidebar">
        <Brand />
        {navigation()}
      </aside>
      <dialog className="drawer" ref={drawer} aria-label="Dashboard menu">
        <div className="section-top">
          <Brand />
          <button
            className="icon-button"
            aria-label="Close navigation"
            onClick={() => drawer.current?.close()}
          >
            <X size={20} />
          </button>
        </div>
        {navigation(true)}
      </dialog>
      <div className="workspace">
        <header className="dash-header">
          <div className="header-title">
            <button
              className="icon-button mobile-menu"
              aria-label="Open navigation"
              onClick={() => drawer.current?.showModal()}
            >
              <Menu size={20} />
            </button>
            <strong>
              {modules[active as keyof typeof modules]?.[0] ?? "FINORA"}
            </strong>
          </div>
          <div className="header-actions">
            <span className="greeting">Hi, {name.split(" ")[0]}</span>
            <button
              disabled={pending}
              onClick={choose}
              className="icon-button"
              aria-label="Switch colour theme"
            >
              {chosen === "dark" ? <Sun size={18} /> : <Moon size={18} />}
            </button>
            <details className="popover">
              <summary className="icon-button" aria-label="Notifications">
                <Bell size={18} />
              </summary>
              <div className="panel popover-panel">You’re all caught up.</div>
            </details>
            <details className="popover">
              <summary className="avatar" aria-label="Profile menu">
                {name.slice(0, 1).toUpperCase()}
              </summary>
              <div className="panel popover-panel">
                <Link href="/dashboard/settings">Settings</Link>
                <form action={signOut}>
                  <button className="plain-button">Sign out</button>
                </form>
              </div>
            </details>
          </div>
        </header>
        <main className="dash-content" id="workspace">
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          {children}
        </main>
      </div>
    </div>
  );
}
