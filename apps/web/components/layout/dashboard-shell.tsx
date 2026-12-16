"use client";

import { useRef, useState, useTransition, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ChevronDown,
  Eye,
  EyeOff,
  Menu,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Sun,
  X,
} from "lucide-react";
import type { Theme } from "@finora/shared-types";
import { signOut } from "@/lib/auth-actions";
import { saveTheme } from "@/lib/account-actions";
import { Brand } from "./brand";
import { modules } from "./modules";
import { PrivacyProvider, usePrivacy } from "../workspace/privacy";

const groups = [
  {
    label: "Workspace",
    items: [
      "overview",
      "accounts",
      "transactions",
      "analytics",
      "liabilities",
      "imports",
    ],
  },
  {
    label: "Planning",
    items: ["budgets", "goals", "investments", "simulator"],
  },
  {
    label: "Intelligence",
    items: ["companion", "health-score", "insights", "learn"],
  },
  { label: "Preferences", items: ["vault", "settings"] },
] as const;
const future = new Set([
  "budgets",
  "goals",
  "investments",
  "simulator",
  "health-score",
  "insights",
  "learn",
]);
const quickActions = [
  ["Import statement", "/dashboard/imports"],
  ["Add transaction", "/dashboard/transactions?create=expense#add-transaction"],
  ["Add account", "/dashboard/accounts?create=1#add-account"],
  [
    "Record transfer",
    "/dashboard/transactions?create=transfer#add-transaction",
  ],
  [
    "Record repayment",
    "/dashboard/transactions?create=loan_repayment#add-transaction",
  ],
  ["Find a purchase to refund", "/dashboard/transactions?kind=expense"],
] as const;

export function DashboardShell(props: {
  name: string;
  theme: Theme;
  children: ReactNode;
}) {
  return (
    <PrivacyProvider>
      <Shell {...props} />
    </PrivacyProvider>
  );
}
function Shell({
  name,
  theme,
  children,
}: {
  name: string;
  theme: Theme;
  children: ReactNode;
}) {
  const active = usePathname().split("/")[2] || "overview";
  const title = modules[active as keyof typeof modules]?.[0] ?? "Overview";
  const drawer = useRef<HTMLDialogElement>(null);
  const quick = useRef<HTMLDetailsElement>(null);
  const [compact, setCompact] = useState(false);
  const [chosen, setChosen] = useState(theme);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const { hidden, toggle } = usePrivacy();
  function choose() {
    start(async () => {
      const current = document.documentElement.dataset.theme ?? chosen;
      const next =
        current === "dark" ||
        (current === "system" &&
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
  }
  function navigation(mobile = false) {
    return (
      <nav
        className="grouped-nav"
        aria-label={
          mobile ? "Mobile dashboard navigation" : "Dashboard navigation"
        }
      >
        {groups.map((group) => (
          <div className="nav-group" key={group.label}>
            <p className="nav-group-label">{group.label}</p>
            {group.items.map((id) => {
              const [label, , Icon] = modules[id];
              return (
                <Link
                  key={id}
                  href={id === "overview" ? "/dashboard" : `/dashboard/${id}`}
                  aria-current={active === id ? "page" : undefined}
                  aria-label={future.has(id) ? `${label}, planned` : label}
                  title={future.has(id) ? `${label} · Planned` : label}
                  onClick={mobile ? () => drawer.current?.close() : undefined}
                >
                  <Icon size={17} aria-hidden="true" />
                  <span className="nav-link-label">{label}</span>
                  {future.has(id) && (
                    <span className="nav-planned" aria-hidden="true" />
                  )}
                </Link>
              );
            })}
          </div>
        ))}
      </nav>
    );
  }
  return (
    <div className="dashboard-shell premium-shell" data-compact={compact}>
      <a className="skip-link" href="#workspace">
        Skip to workspace
      </a>
      <aside className="sidebar">
        <div className="sidebar-brand">
          <Brand />
        </div>
        {navigation()}
      </aside>
      <dialog
        className="drawer premium-drawer"
        ref={drawer}
        aria-label="Dashboard menu"
      >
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
        <header className="dash-header premium-header">
          <div className="header-title">
            <button
              className="icon-button mobile-menu"
              aria-label="Open navigation"
              onClick={() => drawer.current?.showModal()}
            >
              <Menu size={20} />
            </button>
            <button
              className="icon-button desktop-collapse"
              aria-label={compact ? "Expand sidebar" : "Collapse sidebar"}
              aria-pressed={compact}
              onClick={() => setCompact((value) => !value)}
            >
              {compact ? (
                <PanelLeftOpen size={18} />
              ) : (
                <PanelLeftClose size={18} />
              )}
            </button>
            <span className="header-crumb">Workspace</span>
            <strong>{title}</strong>
          </div>
          <div className="header-actions">
            <details
              className="popover quick-menu"
              ref={quick}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.currentTarget.open = false;
                  event.currentTarget.querySelector("summary")?.focus();
                }
              }}
            >
              <summary className="header-add" aria-label="Quick actions">
                <Plus size={17} />
                <span>Create</span>
                <ChevronDown className="quick-chevron" size={14} />
              </summary>
              <div className="panel popover-panel">
                {quickActions.map(([label, href]) => (
                  <Link
                    key={label}
                    href={href}
                    onClick={() => {
                      if (quick.current) quick.current.open = false;
                    }}
                  >
                    {label}
                  </Link>
                ))}
              </div>
            </details>
            <button
              onClick={toggle}
              className="icon-button privacy-switch"
              aria-label="Privacy mode"
              aria-pressed={hidden}
              title={hidden ? "Show financial values" : "Hide financial values"}
            >
              {hidden ? <EyeOff size={18} /> : <Eye size={18} />}
            </button>
            <button
              disabled={pending}
              onClick={choose}
              className="icon-button theme-switch"
              aria-label="Switch colour theme"
              title="Switch colour theme"
            >
              {chosen === "dark" ? <Sun size={18} /> : <Moon size={18} />}
            </button>
            <details
              className="popover"
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.currentTarget.open = false;
                  event.currentTarget.querySelector("summary")?.focus();
                }
              }}
            >
              <summary className="avatar" aria-label="Profile menu">
                {name.slice(0, 1).toUpperCase()}
              </summary>
              <div className="panel popover-panel">
                <p className="menu-user">{name}</p>
                <Link href="/dashboard/settings">Settings</Link>
                <Link href="/dashboard/vault">Vault</Link>
                <form action={signOut}>
                  <button className="plain-button">Sign out</button>
                </form>
              </div>
            </details>
          </div>
        </header>
        <main className="dash-content" id="workspace" tabIndex={-1}>
          {hidden && (
            <p className="privacy-notice" role="status">
              <EyeOff size={16} aria-hidden="true" /> Financial values are
              hidden on screen. Turn off privacy mode to reveal them.
            </p>
          )}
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
