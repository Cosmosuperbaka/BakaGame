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
  await page.getByRole("textbox", { name: /搜索角色/ }).fill(label);
  await page.getByRole("button", { name: "搜角色", exact: true }).click();
  await page.getByRole("button", { name: `提交 ${label}`, exact: true }).click();
}

run(
  "Chrome saves pre-first duel rules with BP preservation and plays genuine overtime",
  async () => {
    const fixture = await startCEEPrivateMatchBrowserFixture({ maxAttempts: 1, durable: true });
    try {
      const browser = await chromium.launch({ channel: "chrome", headless: true });
      try {
        const { origin, cookies, matchId, urls, reads } = fixture;
        const tools = new URL(`/api/cee/private-matches/${matchId}`, origin).toString();
        const outsider = await visit(browser, origin, cookies.outsider, urls.player);
        await browserExpect(outsider.page.getByRole("button", { name: "重新连接" })).toBeVisible();
        expect((await outsider.page.request.get(tools)).status()).toBe(404);
        const rulesUrl = `${tools}/duel-rules`;
        expect((await outsider.page.request.get(rulesUrl)).status()).toBe(404);
        expect(reads.runtime).toBe(0);
        const red = await visit(browser, origin, cookies.red, urls.player);
        const blue = await visit(browser, origin, cookies.blue, urls.player);
        const owner = await visit(browser, origin, cookies.owner, urls.owner);
        const staleOwner = await visit(browser, origin, cookies.owner, urls.owner);
        const observer = await visit(browser, origin, cookies.owner, urls.broadcast);
        const readRules = async () => (await owner.page.request.get(rulesUrl)).json();
        const original = await readRules();
        const configured = {
          resetBPOnOvertime: false,
          seriesPoints: 2,
          exactPoints: 4,
          matchPoint: 4,
          overtime: { mode: "race", target: 1 },
        };
        const changeRules = async (page: Page, revision: number) =>
          page.request.post(rulesUrl, {
            headers: { origin },
            data: { expectedRevision: revision, rules: { ...configured, matchPoint: 9 } },
          });
        const rules = owner.page.getByRole("region", { name: "双队计分规则" });
        const submit = rules.getByRole("button", { name: "保存比赛规则" });
        const point = rules.getByLabel("赛点门槛");
        const resetBP = rules.getByRole("switch", { name: "进入加时时清空作品 BP" });
        await browserExpect(resetBP).toBeChecked();
        expect((await readRules()).rules.resetBPOnOvertime).toBe(true);
        await resetBP.click();
        await browserExpect(resetBP).not.toBeChecked();
        await rules.getByLabel("同系列得分").fill("2");
        await rules.getByLabel("精确命中得分").fill("4");
        await point.fill("4");
        const overtime = rules.getByRole("combobox", { name: "加时方式" });
        await overtime.click();
        await owner.page.getByRole("option", { name: "CS 式加时" }).click();
        await browserExpect(rules.getByLabel("加时命中目标")).not.toBeVisible();
        await overtime.click();
        await owner.page.getByRole("option", { name: "精确命中竞速" }).click();
        await rules.getByLabel("加时命中目标").fill("1");
        await submit.click();
        await browserExpect(rules.getByText(/双队规则已保存|比赛规则已保存/)).toBeVisible();
        await browserExpect.poll(readRules).toMatchObject({ editable: true, rules: configured });
        const preStart = await readRules();
        const stale = await changeRules(staleOwner.page, original.revision);
        expect(stale.status()).toBe(409);
        expect(await stale.json()).toEqual({ error: "stale_revision" });
        await staleOwner.context.close();
        await owner.page.reload();
        await browserExpect(resetBP).toBeVisible();
        await browserExpect(resetBP).not.toBeChecked();
        expect((await readRules()).rules).toEqual(configured);
        expect((await changeRules(red.page, preStart.revision)).status()).toBe(404);
        const start = owner.page.getByRole("button", { name: "开始本题" });
        await browserExpect(start).toBeEnabled();
        await start.click();
        await browserExpect(red.page.getByRole("textbox", { name: /搜索角色/ })).toBeEnabled();
        await browserExpect(point).toBeDisabled();
        const rulesAfterStart = await readRules();
        expect(rulesAfterStart).toMatchObject({ editable: false, rules: configured });
        const locked = await changeRules(owner.page, rulesAfterStart.revision);
        expect(locked.status()).toBe(409);
        expect(await locked.json()).toEqual({ error: "rules_locked" });
        expect((await readRules()).rules).toEqual(configured);
        await browserExpect(resetBP).toBeDisabled();
        await browserExpect(resetBP).not.toBeChecked();
        await guess(red.page, "Character 2");
        await guess(blue.page, "Character 2");
        await browserExpect(start).toBeEnabled();
        await start.click();
        await guess(red.page, "Character 1");
        await browserExpect(observer.page.getByText("已完成作答", { exact: true })).toBeVisible();
        await browserExpect(observer.page.getByText(/角色1/)).not.toBeVisible();
        await guess(blue.page, "Character 1");

        const board = owner.page.getByRole("region", { name: "比赛比分" });
        await browserExpect(board.getByText("加时赛", { exact: true })).toBeVisible();
        await browserExpect(board.getByText("4", { exact: true })).toHaveCount(2);
        await browserExpect(
          red.page.getByRole("region", { name: "比赛比分" }).getByText("加时赛", { exact: true })
        ).toBeVisible();
        await browserExpect(start).toBeEnabled();
        await start.click();
        await guess(red.page, "Character 3");
        await browserExpect(red.page.getByText(/本次操作未受理/)).toBeVisible();
        await browserExpect(red.page.getByText(/已猜\s*0\s*次/)).toBeVisible();
        await guess(red.page, "Character 4");
        await browserExpect(observer.page.getByText("角色4", { exact: true })).toBeVisible();
        await guess(blue.page, "Character 1");
        await browserExpect(board.getByText("比赛结束", { exact: true })).toBeVisible();
        await browserExpect(board.getByText("B 队获胜", { exact: true })).toBeVisible();
        await browserExpect(board.getByText(/加时命中：0\s*:\s*1/)).toBeVisible();
        await browserExpect(board.getByText("4", { exact: true })).toHaveCount(2);
        await browserExpect(start).toBeDisabled();
        await browserExpect(point).toBeDisabled();
        expect((await readRules()).rules).toEqual(configured);
      } finally {
        await browser.close();
      }
    } finally {
      await fixture.close();
    }
  },
  42_000
);
