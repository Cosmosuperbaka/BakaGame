/** Local acceptance only. Takes a fresh synthetic preview origin, never a live site. */
import { chromium } from "playwright";
import { expect } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { tmpdir } from "node:os";

const origin = new URL(process.argv[2] ?? "");
if (
  origin.protocol !== "http:" ||
  origin.hostname !== "127.0.0.1" ||
  !origin.port ||
  origin.pathname !== "/" ||
  origin.search ||
  origin.hash ||
  origin.username ||
  origin.password
) {
  throw new Error("Only an explicit isolated loopback preview origin is accepted.");
}
const output = resolve(tmpdir(), "BakaGame-native-home-acceptance-" + Date.now());
await mkdir(output);
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
    locale: "zh-CN",
    reducedMotion: "reduce",
    serviceWorkers: "block",
  });
  await context.route("**/*", (route) => {
    const u = new URL(route.request().url());
    return u.origin === origin.origin || u.protocol === "data:" || u.protocol === "blob:"
      ? route.continue()
      : route.abort();
  });
  const page = await context.newPage();
  await page.goto(origin.href);
  const card = page.getByTestId("game-entry-animecharguessr");
  await expect(card).toBeVisible({ timeout: 20000 });
  await expect(card.getByRole("link", { name: /多人/ })).toBeVisible();
  await expect(card.getByRole("link", { name: /排位/ })).toBeVisible();
  const tournament = card.getByRole("link", { name: /锦标赛|比赛/ });
  await expect(tournament).toBeVisible();
  const target = await tournament.getAttribute("href");
  if (!target || !target.startsWith("/") || target.includes("__cee-preview"))
    throw new Error("Tournament entry points to a dev helper.");
  await card.scrollIntoViewIfNeeded();
  await page.screenshot({ path: resolve(output, "01-native-home.png"), animations: "disabled" });
  await card.screenshot({ path: resolve(output, "02-native-card.png"), animations: "disabled" });
  await tournament.click();
  await expect(page).toHaveURL(new URL(target, origin.href).href);
  await expect(page.locator("body")).not.toHaveText(/^\s*$/);
  await page.screenshot({
    path: resolve(output, "03-tournament-entry.png"),
    animations: "disabled",
  });
  console.log(
    JSON.stringify({ kind: "home-entry-only", browser: browser.version(), path: target, output })
  );
} finally {
  await browser.close();
}
