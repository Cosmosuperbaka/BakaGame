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
  "Chrome keeps the same seat and question through an organizer-controlled disconnect pause",
  async () => {
    const fixture = await startCEEPrivateMatchBrowserFixture({
      pauseOnDisconnect: true,
      timeLimit: 60,
    });
    try {
      const browser = await chromium.launch({ channel: "chrome", headless: true });
      try {
        const { origin, cookies, urls } = fixture;
        let owner = await visit(browser, origin, cookies.owner, urls.owner);
        let red = await visit(browser, origin, cookies.red, urls.player);
        const blue = await visit(browser, origin, cookies.blue, urls.player);
        const observer = await visit(browser, origin, cookies.owner, urls.broadcast);
        const input = (page: Page) => page.getByRole("combobox", { name: "搜索角色" });
        const start = owner.page.getByRole("button", { name: "开始本题" });
        await browserExpect(start).toBeEnabled();
        await start.click();
        await browserExpect(input(blue.page)).toBeEnabled();
        await guess(red.page, "Character 2");
        await browserExpect(observer.page.getByText("角色2", { exact: true })).toBeVisible();

        await owner.context.close();
        owner = await visit(browser, origin, cookies.owner, urls.owner);
        await browserExpect(input(blue.page)).toBeEnabled();

        await red.context.close();
        const paused = (page: Page) =>
          page.getByText(/比赛已暂停|因掉线暂停|暂停作答|等待选手重连/).first();
        const resume = owner.page.getByRole("button", { name: /恢复比赛|继续比赛|恢复作答/ });
        await browserExpect(paused(blue.page)).toBeVisible();
        await browserExpect(resume).not.toBeVisible();
        await browserExpect(
          observer.page.getByRole("complementary", { name: "比赛暂停状态" })
        ).toBeVisible();
        await browserExpect(observer.page.getByText(/答案.*角色1/)).not.toBeVisible();

        red = await visit(browser, origin, cookies.red, urls.player);
        expect(
          await (
            await red.page.request.get(`${origin}/api/cee/private-matches/${fixture.matchId}`)
          ).json()
        ).toMatchObject({ seatId: "red-seat", role: "player" });
        await browserExpect(red.page.getByText(/已猜\s*1\s*次/)).toBeVisible();
        await browserExpect(red.page.getByText("角色2", { exact: true })).toBeVisible();
        await browserExpect(paused(red.page)).toBeVisible();
        await browserExpect(resume).toBeEnabled();
        const clickedAt = Date.now();
        await resume.click();
        await browserExpect(owner.page.getByText(/即将恢复|秒后继续/).first()).toBeVisible();
        await browserExpect(input(blue.page)).toBeEnabled({ timeout: 10_000 });
        expect(Date.now() - clickedAt).toBeGreaterThanOrEqual(2_800);
        await guess(red.page, "Character 1");
        await browserExpect(
          observer.page.getByText("已猜中", { exact: true }).first()
        ).toBeVisible();
        await browserExpect(observer.page.getByText(/答案.*角色1/)).not.toBeVisible();
        await guess(blue.page, "Character 1");
        await browserExpect(
          owner.page.getByRole("region", { name: "比赛比分" }).getByText("3", { exact: true })
        ).toHaveCount(2);
      } finally {
        await browser.close();
      }
    } finally {
      await fixture.close();
    }
  },
  45_000
);

run(
  "Chrome passive OBS does not pause but the armed capture source does after its last tab closes",
  async () => {
    const fixture = await startCEEPrivateMatchBrowserFixture({
      pauseOnDisconnect: true,
      captureActor: true,
      timeLimit: 60,
    });
    try {
      const browser = await chromium.launch({ channel: "chrome", headless: true });
      try {
        const { origin, cookies, urls } = fixture;
        if (!cookies.capture || !urls.capture)
          throw new Error("Synthetic dedicated capture missing");
        const owner = await visit(browser, origin, cookies.owner, urls.owner);
        const red = await visit(browser, origin, cookies.red, urls.player);
        const blue = await visit(browser, origin, cookies.blue, urls.player);
        const observer = await visit(browser, origin, cookies.owner, urls.broadcast);
        await owner.page.getByRole("button", { name: "开始本题" }).click();
        const blueInput = blue.page.getByRole("combobox", { name: "搜索角色" });
        await browserExpect(blueInput).toBeEnabled(); // Assigned+armed does not require a first connection.
        await observer.context.close();
        await browserExpect(blueInput).toBeEnabled(); // Passive OBS isn't the source.
        await guess(red.page, "Character 2");

        const source = await visit(browser, origin, cookies.capture, urls.capture);
        const twin = await visit(browser, origin, cookies.capture, urls.capture);
        await browserExpect(source.page.getByText("角色2", { exact: true })).toBeVisible();
        await browserExpect(twin.page.getByText("角色2", { exact: true })).toBeVisible();
        await source.context.close();
        await browserExpect(blueInput).toBeEnabled();
        await twin.context.close();
        await browserExpect(blue.page.getByText("比赛已暂停", { exact: true })).toBeVisible();
        await browserExpect(blueInput).not.toBeVisible();
        const reconnect = await visit(browser, origin, cookies.capture, urls.capture);
        await browserExpect(
          reconnect.page.getByRole("complementary", { name: "比赛暂停状态" })
        ).toBeVisible();
        expect(await reconnect.page.getByText(/答案.*角色1/).count()).toBe(0);
        const resume = owner.page.getByRole("button", { name: "继续比赛" });
        await browserExpect(resume).toBeEnabled();
        await resume.click();
        await browserExpect(blueInput).toBeEnabled({ timeout: 10_000 });
        await guess(red.page, "Character 1");
        await guess(blue.page, "Character 1");
        await browserExpect(
          owner.page.getByRole("region", { name: "比赛比分" }).getByText("3", { exact: true })
        ).toHaveCount(2);
      } finally {
        await browser.close();
      }
    } finally {
      await fixture.close();
    }
  },
  45_000
);
