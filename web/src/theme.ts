/**
 * Dark, light, or whichever the device is set to. Dark is what the page is unless something else was chosen; the
 * choice is kept in this browser only. The same few lines run in index.html before the page is drawn, so a light
 * page never flashes dark first.
 */
export type Theme = "dark" | "light" | "system";

const KEY = "loom.theme";
const light = () => window.matchMedia("(prefers-color-scheme: light)");

export function storedTheme(): Theme {
  const v = localStorage.getItem(KEY);
  return v === "light" || v === "system" ? v : "dark";
}

export function applyTheme(theme: Theme): void {
  const shown = theme === "system" ? (light().matches ? "light" : "dark") : theme;
  document.documentElement.dataset.theme = shown;
  document.querySelector('meta[name="color-scheme"]')?.setAttribute("content", shown);
}

export function setTheme(theme: Theme): void {
  if (theme === "dark") localStorage.removeItem(KEY);
  else localStorage.setItem(KEY, theme);
  applyTheme(theme);
}

/** Keeps a page left on "system" in step when the device changes over, at dusk say. */
export function followSystem(): void {
  light().addEventListener("change", () => {
    if (storedTheme() === "system") applyTheme("system");
  });
}
