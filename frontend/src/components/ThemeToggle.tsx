import { useState } from "react";

type Theme = "light" | "dark";
export function readTheme(): Theme {
  try {
    const saved = localStorage.getItem("tickoff_theme");
    if (saved === "light" || saved === "dark") return saved;
  } catch { /* storage unavailable */ }
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}
export function applyTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme;
  try { localStorage.setItem("tickoff_theme", theme); } catch { /* storage unavailable */ }
}
export default function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>(readTheme);
  const next = theme === "dark" ? "light" : "dark";
  return <button type="button" className="btn btn-outline theme-toggle" aria-label={`Switch to ${next} mode`} title={`Switch to ${next} mode`}
    onClick={() => {setTheme(next); applyTheme(next);}}>
      <span aria-hidden="true" className="theme-symbol">{theme === "dark" ? "☀" : "☾"}</span>
      <span className="theme-label">{next === "dark" ? "Dark" : "Light"}</span>
    </button>;
}
