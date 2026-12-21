// Takes the README's pictures: drives an installed Chromium-based browser, headless, against a running Loom Scribe.
//   bun scripts/shots/capture.ts <app url> <output folder> <browser exe> <profile folder>
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [url, outDir, browser, profile] = process.argv.slice(2) as [string, string, string, string];
const PORT = 9333;
mkdirSync(outDir, { recursive: true });
const proc = Bun.spawn([browser, "--headless=new", `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, "--window-size=1440,900", "--hide-scrollbars", "--no-first-run", "--disable-extensions", "about:blank"], { stdio: ["ignore", "ignore", "ignore"] });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

try {
  let target: any;
  for (let i = 0; i < 50 && !target; i++) {
    await sleep(200);
    try {
      target = ((await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()) as any[]).find((t) => t.type === "page");
    } catch {}
  }
  if (!target) throw new Error("The browser did not come up.");
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r, j) => ((ws.onopen = r), (ws.onerror = j)));
  let seq = 0;
  const waiting = new Map<number, (v: any) => void>();
  ws.onmessage = (e) => {
    const m = JSON.parse(String(e.data));
    if (m.id && waiting.has(m.id)) (waiting.get(m.id)!(m.result ?? m.error), waiting.delete(m.id));
  };
  const send = (method: string, params: object = {}) =>
    new Promise<any>((r) => {
      const id = ++seq;
      waiting.set(id, r);
      ws.send(JSON.stringify({ id, method, params }));
    });
  const js = async (expression: string) => (await send("Runtime.evaluate", { expression: `(async () => { ${expression} })()`, awaitPromise: true, returnByValue: true })).result?.value;
  const shot = async (name: string) => {
    const { data } = await send("Page.captureScreenshot", { format: "png" });
    writeFileSync(join(outDir, name), Buffer.from(data, "base64"));
    console.log("wrote", name);
  };
  const HELPERS = `
    const wait = async (cond, ms = 4000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (cond()) return true; await new Promise((r) => setTimeout(r, 100)); } return false; };
    const tab = async (name) => { [...document.querySelectorAll('[role=tab]')].find((t) => t.textContent.trim().startsWith(name)).click(); await new Promise((r) => setTimeout(r, 400)); };
    const pick = async (world) => { const sel = [...document.querySelectorAll('select')].find((s) => [...s.options].some((o) => /New world/.test(o.textContent))); const o = [...sel.options].find((o) => o.textContent.trim() === world); if (sel.value !== o.value) { sel.value = o.value; sel.dispatchEvent(new Event('change', { bubbles: true })); await new Promise((r) => setTimeout(r, 1200)); } };
    const type = async (sel, v) => { const el = document.querySelector(sel); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); await new Promise((r) => setTimeout(r, 900)); };
  `;
  await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await send("Page.navigate", { url });
  await sleep(2500);
  const WORLD = process.env.SHOT_WORLD ?? "Greywick Light";

  await js(`${HELPERS} await pick(${JSON.stringify(WORLD)}); await tab('World');`);
  await sleep(600);
  await shot("story.png");

  await js(`${HELPERS} await tab('Find'); await wait(() => !!document.querySelector('#find-input')); await type('#find-input', ${JSON.stringify(process.env.SHOT_FIND ?? "key")}); document.activeElement?.blur();`);
  await sleep(600);
  await shot("find.png");

  await js(`${HELPERS} await tab('Log');`);
  await sleep(600);
  await shot("log.png");

  await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 600, deviceScaleFactor: 1, mobile: false });
  await js(`location.hash = '#/manage';`);
  await sleep(1200);
  await shot("manage.png");
  ws.close();
} finally {
  proc.kill();
}
