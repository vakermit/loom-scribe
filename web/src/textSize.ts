/**
 * How big the text is. "auto" is full size on a computer and a little smaller on a phone (the stylesheet decides
 * that by the screen's width); a number is a percentage of full size on this device whatever its screen. The choice
 * is kept in this browser only, so a phone and a computer can each have their own. The same few lines run in
 * index.html before the page is drawn, so the text never jumps.
 */
export type TextSize = "auto" | number;

export const TEXT_SIZES = [80, 85, 90, 95, 100, 110, 120, 130] as const;

const KEY = "loom.textSize";

export function storedTextSize(): TextSize {
  const n = Number(localStorage.getItem(KEY));
  return (TEXT_SIZES as readonly number[]).includes(n) ? n : "auto";
}

export function applyTextSize(size: TextSize): void {
  const root = document.documentElement.style;
  if (size === "auto") root.removeProperty("--text-scale");
  else root.setProperty("--text-scale", String(size / 100));
}

export function setTextSize(size: TextSize): void {
  if (size === "auto") localStorage.removeItem(KEY);
  else localStorage.setItem(KEY, String(size));
  applyTextSize(size);
}
