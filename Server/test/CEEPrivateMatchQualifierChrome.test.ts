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

for (const mode of ["solo", "teams"] as const) {
  run(
    `Chrome runs ${mode} qualifiers from pre-start settings through a unique champion`,
    async () => {
      const fixture = await startCEEPrivateMatchBrowserFixture({
        qualification: mode,
        maxAttempts: 1,
        qualifierQuestions: 3,
        matchPoint: 5,
      });
      try {
        const browser = await chromium.launch({ channel: "chrome", headless: true });
        try {
          const { origin, cookies, matchId, urls, reads } = fixture;
          const api = new URL(`/api/cee/private-matches/${matchId}`, origin).toString();
          const configUrl = `${api}/competition-config`;
          const outsider = await visit(browser, origin, cookies.outsider, urls.player);
          await browserExpect(
            outsider.page.getByRole("button", { name: "重新连接" })
          ).toBeVisible();
          expect((await outsider.page.request.get(configUrl)).status()).toBe(404);
          expect(reads.runtime).toBe(0);
          if (!cookies.green) throw new Error("Fixture did not supply a third sanctioned entrant");
          const red = await visit(browser, origin, cookies.red, urls.player);
          const blue = await visit(browser, origin, cookies.blue, urls.player);
          const green = await visit(browser, origin, cookies.green, urls.player);
          const owner = await visit(browser, origin, cookies.owner, urls.owner);
          const stale = await visit(browser, origin, cookies.owner, urls.owner);
          const observer = await visit(browser, origin, cookies.owner, urls.broadcast);
          const read = async () => (await owner.page.request.get(configUrl)).json();
          const config = {
            mode: mode === "solo" ? "individualQualifier" : "teamQualifier",
            qualifierQuestions: 1,
            matchPoint: 3,
          };
          const mutate = (page: Page, expectedRevision: number) =>
            page.request.post(configUrl, {
              headers: { origin },
              data: { expectedRevision, config: { ...config, matchPoint: 9 } },
            });
          const initial = await read();
          const selector = owner.page.getByRole("combobox", { name: "比赛模式" });
          await selector.click();
          await owner.page
            .getByRole("option", { name: mode === "solo" ? "单人晋级赛" : "多队晋级赛" })
            .click();
          const questions = owner.page.getByLabel("预选赛题数");
          const point = owner.page.getByLabel("决赛赛点门槛");
          await questions.fill("1");
          await point.fill("3");
          await owner.page.getByRole("button", { name: "保存比赛模式" }).click();
          await browserExpect(
            owner.page.getByText("比赛模式已保存。", { exact: true })
          ).toBeVisible();
          await browserExpect.poll(read).toMatchObject({ editable: true, config });
          const saved = await read();
          const staleResult = await mutate(stale.page, initial.revision);
          expect(staleResult.status()).toBe(409);
          expect(await staleResult.json()).toEqual({ error: "stale_revision" });
          expect((await mutate(red.page, saved.revision)).status()).toBe(404);
          const start = owner.page.getByRole("button", { name: "开始本题" });
          const board = owner.page.getByRole("region", { name: "晋级赛积分榜" });
          const inputs = (page: Page) => page.getByRole("combobox", { name: /搜索角色/ });
          await browserExpect(board.getByText("预选赛", { exact: true })).toBeVisible();
          await browserExpect(board.getByRole("listitem")).toHaveCount(3);
          await start.click();
          await browserExpect(inputs(red.page)).toBeEnabled();
          await browserExpect(selector).toBeDisabled();
          await browserExpect(point).toBeDisabled();
          const locked = await read();
          expect(locked).toMatchObject({ editable: false, config });
          const lockedResult = await mutate(owner.page, locked.revision);
          expect(lockedResult.status()).toBe(409);
          expect(await lockedResult.json()).toEqual({ error: "rules_locked" });

          await guess(red.page, "Character 1");
          await browserExpect(
            observer.page.getByText("已猜中", { exact: true }).first()
          ).toBeVisible();
          await browserExpect(observer.page.getByText(/角色1/)).not.toBeVisible();
          await guess(blue.page, "Character 2");
          await guess(green.page, "Character 3");
          await browserExpect(board.getByText("晋级加赛", { exact: true })).toBeVisible();
          await start.click();
          await browserExpect(inputs(green.page)).toBeEnabled();
          await browserExpect(inputs(red.page)).not.toBeVisible();
          await guess(blue.page, "Character 1");
          await guess(green.page, "Character 4");

          await browserExpect(board.getByText("决赛", { exact: true })).toBeVisible();
          await browserExpect(board.getByRole("listitem")).toHaveCount(2);
          await browserExpect(board.getByText("0 分", { exact: true })).toHaveCount(2);
          await browserExpect(
            green.page.getByText("已淘汰，仅可查看赛事进度。", { exact: true })
          ).toBeVisible();
          await browserExpect(inputs(green.page)).not.toBeVisible();
          await start.click();
          await guess(red.page, "Character 1");
          await guess(blue.page, "Character 1");
          await browserExpect(board.getByText("决赛", { exact: true })).toBeVisible();
          await browserExpect(board.getByText("3 分", { exact: true })).toHaveCount(2);
          await start.click();
          await guess(red.page, "Character 2");
          await guess(blue.page, "Character 1");
          await browserExpect(board.getByText("比赛结束", { exact: true })).toBeVisible();
          await browserExpect(board.getByText("参赛方 2获胜")).toBeVisible();
          await browserExpect(start).toBeDisabled();
          expect((await read()).config).toEqual(config);
        } finally {
          await browser.close();
        }
      } finally {
        await fixture.close();
      }
    },
    45_000
  );
}
