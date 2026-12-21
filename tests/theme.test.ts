import { beforeEach, describe, expect, test } from "bun:test";

/** A page, as far as the theme code needs one: somewhere to keep the choice, a device setting, and the two places it writes. */
function page(deviceLight: boolean) {
  const store = new Map<string, string>();
  const meta = { content: "dark", setAttribute: (_: string, v: string) => (meta.content = v) };
  const html = { dataset: {} as Record<string, string> };
  const listeners: (() => void)[] = [];
  const media = { matches: deviceLight, addEventListener: (_: string, fn: () => void) => listeners.push(fn) };
  Object.assign(globalThis, {
    localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) },
    window: { matchMedia: () => media },
    document: { documentElement: html, querySelector: () => meta },
  });
  return { store, meta, html, media, change: () => listeners.forEach((fn) => fn()) };
}

const load = () => import("../web/src/theme.ts");

describe("light or dark", () => {
  let p: ReturnType<typeof page>;
  beforeEach(() => {
    p = page(true);
  });

  test("dark unless something else was chosen, whatever the device says", async () => {
    const { applyTheme, storedTheme } = await load();
    expect(storedTheme()).toBe("dark");
    applyTheme(storedTheme());
    expect(p.html.dataset.theme).toBe("dark");
    expect(p.meta.content).toBe("dark");
  });

  test("a choice is kept, and choosing dark again clears it", async () => {
    const { setTheme, storedTheme } = await load();
    setTheme("light");
    expect(p.store.get("loom.theme")).toBe("light");
    expect(storedTheme()).toBe("light");
    expect(p.html.dataset.theme).toBe("light");
    expect(p.meta.content).toBe("light");
    setTheme("dark");
    expect(p.store.has("loom.theme")).toBe(false);
    expect(p.html.dataset.theme).toBe("dark");
  });

  test("following the device takes its setting, and keeps up when it changes", async () => {
    const { setTheme, followSystem } = await load();
    setTheme("system");
    expect(p.html.dataset.theme).toBe("light");
    followSystem();
    p.media.matches = false;
    p.change();
    expect(p.html.dataset.theme).toBe("dark");
    // A fixed choice is not moved by the device.
    setTheme("light");
    p.change();
    expect(p.html.dataset.theme).toBe("light");
  });

  test("anything else found in storage is read as dark", async () => {
    const { storedTheme } = await load();
    p.store.set("loom.theme", "sepia");
    expect(storedTheme()).toBe("dark");
  });

  test("the page's own first lines follow the same rule", async () => {
    const html = await Bun.file(new URL("../web/index.html", import.meta.url)).text();
    const script = html.match(/<script>([\s\S]*?)<\/script>/)![1]!;
    for (const [stored, device, want] of [[null, true, "dark"], ["light", false, "light"], ["system", true, "light"], ["system", false, "dark"], ["junk", true, "dark"]] as const) {
      const q = page(device);
      if (stored) q.store.set("loom.theme", stored);
      new Function(script)();
      expect(q.html.dataset.theme).toBe(want);
      expect(q.meta.content).toBe(want);
    }
  });
});

describe("the stylesheet", () => {
  test("every colour the dark page names has a light value", async () => {
    const css = await Bun.file(new URL("../web/src/styles.css", import.meta.url)).text();
    const block = (open: string) => css.slice(css.indexOf(open), css.indexOf("}", css.indexOf(open)));
    const names = (text: string) => [...text.matchAll(/(--[\w-]+):\s*(#|rgba?\()/g)].map((m) => m[1]!).sort();
    const dark = names(block(":root {"));
    expect(dark.length).toBeGreaterThan(15);
    expect(names(block(':root[data-theme="light"] {'))).toEqual(dark);
  });

  test("no colour is written out where a rule could have used a name", async () => {
    const css = await Bun.file(new URL("../web/src/styles.css", import.meta.url)).text();
    const rest = css.slice(css.indexOf("}", css.indexOf(':root[data-theme="light"] {')));
    expect(rest.match(/#[0-9a-fA-F]{3,8}\b|rgba?\(/g) ?? []).toEqual([]);
  });
});
