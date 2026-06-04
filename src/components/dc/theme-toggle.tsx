"use client";

const STORAGE_KEY = "driftcheck-theme";

export function ThemeToggle(): React.ReactNode {
  function toggle(): void {
    if (typeof document === "undefined") return;
    const current =
      document.documentElement.getAttribute("data-theme") === "dark"
        ? "dark"
        : "light";
    const next = current === "light" ? "dark" : "light";
    document.documentElement.setAttribute("data-theme", next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      /* localStorage unavailable (private mode, quota) — DOM still flipped */
    }
  }

  return (
    <button
      type="button"
      onClick={toggle}
      aria-label="Toggle between light and dark theme"
      title="Toggle theme"
      className="dc-theme-toggle"
    >
      {/* Glyph shows the mode you'll switch TO. Swapped purely via CSS on the
          html[data-theme] attribute — the button keeps no React theme state, so
          there's no SSR/hydration mismatch. */}
      <span className="dc-theme-toggle__icon dc-theme-toggle__icon--to-dark" aria-hidden>
        ☾
      </span>
      <span className="dc-theme-toggle__icon dc-theme-toggle__icon--to-light" aria-hidden>
        ☀
      </span>
    </button>
  );
}
