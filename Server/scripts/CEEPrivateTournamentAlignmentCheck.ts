import { chromium } from "playwright";
import { mkdtemp } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
const url = new URL(process.argv[2] ?? "");
if (url.hostname !== "127.0.0.1" || url.protocol !== "http:") throw Error("loopback only");
const dir = await mkdtemp(join(tmpdir(), "CEE-home-align-"));
const b = await chromium.launch({ channel: "chrome", headless: true });
try {
  for (const width of [1440, 390]) {
    const p = await b.newPage({
      viewport: { width, height: 900 },
      reducedMotion: "reduce",
      deviceScaleFactor: 1,
    });
    await p.route("**/*", (r) =>
      new URL(r.request().url()).origin === url.origin ? r.continue() : r.abort()
    );
    await p.goto(url.href);
    const c = p.getByTestId("game-entry-animecharguessr");
    await c.scrollIntoViewIfNeeded();
    await c.getByRole("link", { name: /锦标赛/ }).waitFor();
    await p.evaluate(() => document.fonts.ready);
    await p.waitForFunction(() => {
      const item = document.querySelector('[data-testid="game-entry-animecharguessr"]');
      if (!item) return false;
      let el: Element | null = item;
      while (el) {
        if (Number(getComputedStyle(el).opacity) < 0.995) return false;
        el = el.parentElement;
      }
      return true;
    });
    await p.waitForFunction(() => {
      const item = document.querySelector('[data-testid="game-entry-animecharguessr"]');
      if (!item) return false;
      const b = item.getBoundingClientRect();
      if (b.height === 0) return false;
      let el: Element | null = item;
      while (el) {
        if (Number(getComputedStyle(el).opacity) < 0.995) return false;
        el = el.parentElement;
      }
      return true;
    });
    console.log(
      width,
      await c.getByRole("link").evaluateAll((as) =>
        as.map((a) => {
          const g = a.querySelector("svg")!.getBoundingClientRect(),
            box = a.getBoundingClientRect();
          const w = document.createTreeWalker(a, NodeFilter.SHOW_TEXT);
          while (w.nextNode()) {
            if (
              !w.currentNode.textContent?.trim() ||
              w.currentNode.parentElement!.getBoundingClientRect().width < 2
            )
              continue;
            const r = document.createRange();
            r.selectNodeContents(w.currentNode);
            const t = r.getBoundingClientRect();
            if (!t.width) continue;
            const d = g.top + g.height / 2 - t.top - t.height / 2;
            return [
              a.getAttribute("aria-label"),
              w.currentNode.textContent,
              g.height,
              t.height,
              d,
              Number((d / box.height).toFixed(3)),
            ];
          }
        })
      )
    );
    await c.screenshot({ path: join(dir, "cee-card-" + width + ".png") });
    await p.screenshot({ path: join(dir, "home-" + width + ".png") });
    await p.close();
  }
  console.log(dir);
} finally {
  await b.close();
}
