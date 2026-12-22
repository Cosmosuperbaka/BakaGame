import { expect, test } from "bun:test";
import { expect as browserExpect } from "@playwright/test";
import { chromium, type Browser, type Page } from "playwright";
import { startCEEPrivateMatchBrowserFixture } from "./support/CEEPrivateMatchBrowserFixture";

const enabled = process.env.CEE_CHROME_ACCEPTANCE === "1";
const run = enabled ? test : test.skip;

async function signedInContext(browser: Browser, origin: string, cookieHeader: string) {
  const context = await browser.newContext();
  const cookies = cookieHeader.split(";").map((part) => {
    const value = part.trim();
    const eq = value.indexOf("=");
    if (eq < 1) throw new Error("Invalid fixture account cookie");
    return { name: value.slice(0, eq), value: value.slice(eq + 1), url: origin };
  });
  await context.addCookies(cookies);
  return context;
}

async function visit(browser: Browser, origin: string, cookie: string, path: string) {
  const context = await signedInContext(browser, origin, cookie);
  const page = await context.newPage();
  page.setDefaultTimeout(5_000);
  page.on("pageerror", (error) => console.error("Fixture page error:", error.message));
  await page.goto(new URL(path, origin).toString());
  return { context, page };
}

async function guess(page: Page, label: string) {
  await page.getByRole("combobox", { name: /搜索角色/ }).fill(label);
  await page
    .getByRole("option")
    .filter({ has: page.getByText(label, { exact: true }) })
    .click();
}

run(
  "Chrome players reconnect into a live native match and only organizer controls the public program",
  async () => {
    const fixture = await startCEEPrivateMatchBrowserFixture();
    try {
      const browser = await chromium.launch({
        channel: "chrome",
        headless: true,
      });
      try {
        const { origin, cookies, matchId, urls, reads } = fixture;
        const entryPath = `${origin}/api/cee/private-matches/${matchId}`;
        const viewPath = `${entryPath}/broadcast-readout`;
        const outsider = await visit(browser, origin, cookies.outsider, urls.player);
        expect((await outsider.page.request.get(entryPath)).status()).toBe(404);
        expect((await outsider.page.request.get(viewPath)).status()).toBe(404);
        await browserExpect(outsider.page.getByRole("button", { name: "重新连接" })).toBeVisible();
        expect(reads.runtime).toBe(0);
        expect(reads.broadcast).toBe(0);
        const red = await visit(browser, origin, cookies.red, urls.player);
        const blue = await visit(browser, origin, cookies.blue, urls.player);
        const owner = await visit(browser, origin, cookies.owner, urls.owner);
        const observer = await visit(browser, origin, cookies.owner, urls.broadcast);
        const open = owner.page.getByRole("button", { name: "开始本题" });
        const release = owner.page.getByRole("button", { name: "发布本题答案" });
        await browserExpect(open).toBeEnabled();
        await open.click();
        await browserExpect(red.page.getByRole("combobox", { name: /搜索角色/ })).toBeEnabled();
        await browserExpect(blue.page.getByRole("combobox", { name: /搜索角色/ })).toBeEnabled();
        await guess(red.page, "Character 2");
        await browserExpect(observer.page.getByText("角色2", { exact: true })).toBeVisible();
        await browserExpect(
          observer.page
            .getByRole("region", { name: "公开作答" })
            .getByText("性别", { exact: true })
            .first()
        ).toBeVisible();
        await browserExpect(observer.page.getByText(/年份|评分|热度/)).not.toBeVisible();
        expect((await red.page.request.get(viewPath)).status()).toBe(404);
        await red.context.close();
        const rejoined = await visit(browser, origin, cookies.red, urls.player);
        await browserExpect(rejoined.page.getByText("角色2", { exact: true })).toBeVisible();
        await browserExpect(rejoined.page.getByText(/已猜\s*1\s*次/)).toBeVisible();
        expect(await (await rejoined.page.request.get(entryPath)).json()).toMatchObject({
          seatId: "red-seat",
          role: "player",
        });
        await guess(rejoined.page, "Character 1");
        await browserExpect(
          observer.page.getByText("已猜中", { exact: true }).first()
        ).toBeVisible();
        await browserExpect(observer.page.getByText(/角色1/)).not.toBeVisible();
        await browserExpect(release).toBeDisabled();
        await guess(blue.page, "Character 4");
        await browserExpect(observer.page.getByText("角色4", { exact: true })).toBeVisible();
        await guess(blue.page, "Character 1");
        await browserExpect(release).toBeEnabled();
        let releaseStatus: number | undefined;
        let sent: { origin?: string; payload: string | null } | undefined;
        owner.page.on("request", (request) => {
          if (request.url().includes("/broadcast-release"))
            sent = { origin: request.headers().origin, payload: request.postData() };
        });
        owner.page.on("response", (response) => {
          if (response.url().includes("/broadcast-release")) releaseStatus = response.status();
        });
        await release.click();
        await browserExpect.poll(() => releaseStatus, { timeout: 5_000 }).toBeDefined();
        if (releaseStatus !== 204) {
          const projection = await (await owner.page.request.get(viewPath)).json();
          throw new Error(JSON.stringify({ releaseStatus, origin, sent, projection }));
        }
        await browserExpect(observer.page.getByText(/答案.*角色1/)).toBeVisible();
        await open.click();
        await browserExpect(observer.page.getByText(/答案.*角色1/)).not.toBeVisible();
        await guess(rejoined.page, "Character 3");
        await browserExpect(rejoined.page.getByText(/本次操作未受理/)).toBeVisible();
        await guess(blue.page, "Character 3");
        await browserExpect(observer.page.getByText("角色3", { exact: true })).toBeVisible();
      } finally {
        await browser.close();
      }
    } finally {
      await fixture.close();
    }
  },
  35_000
);
