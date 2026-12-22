import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { TEXT_SIZES } from "../web/src/textSize.ts";

const root = join(import.meta.dir, "..");
const read = (p: string) => Bun.file(join(root, p)).text();

describe("text size", () => {
  test("every text size in the stylesheet follows the setting", async () => {
    const css = await read("web/src/styles.css");
    const fixed = css
      .split("\n")
      .map((line, i) => ({ line: line.trim(), n: i + 1 }))
      .filter(({ line }) => /^font(-size)?:/.test(line) && /\d+px/.test(line) && !line.includes("var(--text-scale)"));
    expect(fixed).toEqual([]);
  });

  test("a phone starts smaller and the page sets the full size", async () => {
    const css = await read("web/src/styles.css");
    expect(css).toMatch(/:root \{\n[^}]*--text-scale: 1;/);
    expect(css).toMatch(/@media \(max-width: 640px\) \{[^}]*:root \{\s*--text-scale: 0\.9;/);
  });

  test("index.html knows the same sizes as Settings", async () => {
    const html = await read("web/index.html");
    const listed = html.match(/\[([\d, ]+)\]\.indexOf\(s\)/)?.[1];
    expect(listed?.split(",").map(Number)).toEqual([...TEXT_SIZES]);
  });
});
