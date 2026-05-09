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
      className="dc-theme-toggle"
    >
      Light · Dark
    </button>
  );
}
