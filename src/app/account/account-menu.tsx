// src/app/account/account-menu.tsx
//
// Top-right account menu for /account. Replaces the old always-visible
// "Sign Out" text link (which read as a stray nav item and invited accidental
// clicks) with the conventional SaaS pattern: an avatar/email trigger that
// opens a small popover, with "Sign out" tucked at the bottom behind a divider.
// Closes on outside-click and Escape.

"use client";

import { useEffect, useId, useRef, useState } from "react";
import { signOutAction } from "./actions";

export function AccountMenu({
  email,
  isSandbox = false,
}: {
  email: string;
  isSandbox?: boolean;
}): React.ReactNode {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    function onPointer(e: MouseEvent): void {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent): void {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const initial = (email.trim()[0] ?? "?").toUpperCase();

  return (
    <div className="dc-usermenu" ref={ref}>
      <button
        type="button"
        className="dc-usermenu__trigger"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        aria-label="Account menu"
        onClick={() => setOpen((v) => !v)}
      >
        <span className="dc-usermenu__avatar" aria-hidden>
          {initial}
        </span>
        <span className="dc-usermenu__email">{email}</span>
        <svg
          className={`dc-usermenu__chevron${open ? " is-open" : ""}`}
          width="12"
          height="12"
          viewBox="0 0 12 12"
          aria-hidden
        >
          <path
            d="M2.5 4.5 6 8l3.5-3.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>

      {open ? (
        <div className="dc-usermenu__pop" id={menuId} role="menu">
          <div className="dc-usermenu__head">
            <span className="dc-usermenu__head-lbl">Signed in as</span>
            <span className="dc-usermenu__head-email">{email}</span>
          </div>
          <div className="dc-usermenu__sep" role="separator" />
          {isSandbox ? (
            <button
              type="button"
              className="dc-usermenu__item"
              role="menuitem"
              disabled
            >
              Sign out
            </button>
          ) : (
            <form action={signOutAction}>
              <button type="submit" className="dc-usermenu__item" role="menuitem">
                Sign out
              </button>
            </form>
          )}
        </div>
      ) : null}
    </div>
  );
}
