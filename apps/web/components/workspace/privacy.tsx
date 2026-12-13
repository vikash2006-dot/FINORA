"use client";

import { createContext, useContext, useState, type ReactNode } from "react";

const Privacy = createContext({ hidden: false, toggle: () => {} });
export function usePrivacy() {
  return useContext(Privacy);
}

export function PrivacyProvider({ children }: { children: ReactNode }) {
  const [hidden, setHidden] = useState(false);
  return (
    <Privacy.Provider
      value={{ hidden, toggle: () => setHidden((value) => !value) }}
    >
      {children}
    </Privacy.Provider>
  );
}

export function PrivateValue({ children }: { children: ReactNode }) {
  return usePrivacy().hidden ? (
    <span
      className="masked-value"
      role="img"
      aria-label="Financial value hidden"
    >
      ••••
    </span>
  ) : (
    children
  );
}

export function PrivateRegion({
  children,
  message = "Financial details are hidden. Turn off privacy mode to view them.",
}: {
  children: ReactNode;
  message?: string;
}) {
  return usePrivacy().hidden ? (
    <p className="private-placeholder">{message}</p>
  ) : (
    children
  );
}
