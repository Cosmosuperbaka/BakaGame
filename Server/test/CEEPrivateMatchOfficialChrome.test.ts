import { expect, test } from "bun:test";
import { expect as visible } from "@playwright/test";
import { chromium, type Browser, type Page } from "playwright";
import { startCEEEnrollmentBrowserFixture } from "./support/CEEEnrollmentBrowserFixture";

const run = process.env.CEE_CHROME_ACCEPTANCE === "1" ? test : test.skip;
const base = "/private-tools/cee/matches";

async function visit(browser: Browser, origin: string, header: string, path: string) {
  const context = await browser.newContext({ timezoneId: "UTC" });
  await context.addCookies(
    header.split(";").map((value) => {
      const part = value.trim();
      const i = part.indexOf("=");
      if (i < 1) throw new Error("Invalid synthetic sign-in cookie");
      return { name: part.slice(0, i), value: part.slice(i + 1), url: origin };
    })
  );
  const page = await context.newPage();
  page.setDefaultTimeout(7_000);
  await page.goto(new URL(path, origin).toString());
  return page;
}

async function guess(page: Page, label: string) {
  await page.getByRole("combobox", { name: "搜索角色" }).fill(label);
  await page
    .getByRole("option")
    .filter({ has: page.getByText(label, { exact: true }) })
    .click();
}

run(
  "Chrome creates, seats, runs and settles a new durable tournament in the same room",
  async () => {
    const fixture = await startCEEEnrollmentBrowserFixture({ official: true });
    try {
      const browser = await chromium.launch({ channel: "chrome", headless: true });
      try {
        const { origin, cookies, reads } = fixture;
        const owner = await visit(browser, origin, cookies.owner, `${base}/new`);
        const begin = Math.ceil((Date.now() + 3_600_000) / 60_000) * 60_000;
        await owner.getByLabel("赛事名称").fill("Isolated official tournament");
        await owner.getByLabel("开始时间").fill(new Date(begin).toISOString().slice(0, 16));
        await owner
          .getByLabel("结束时间")
          .fill(new Date(begin + 7_200_000).toISOString().slice(0, 16));
        await owner.getByLabel("选手人数上限").fill("2");
        await owner.getByRole("button", { name: "创建比赛", exact: true }).click();
        const manage = owner.getByRole("link", { name: "管理报名" });
        await visible(manage).toBeVisible();
        const href = await manage.getAttribute("href");
        const id = href?.match(/\/matches\/([\w-]+)\/enrollment$/)?.[1];
        if (!id) throw new Error("No newly created match");
        await manage.click();
        const path = `${base}/${id}`;
        const api = `${origin}/api/cee/private-matches/${id}`;
        const enrollment = `${origin}/api/cee/organizer-matches/${id}`;
        const red = await visit(browser, origin, cookies.red, `${path}/apply`);
        const blue = await visit(browser, origin, cookies.blue, `${path}/apply`);
        const outsider = await visit(browser, origin, cookies.outsider, `${path}/apply`);
        await Promise.all(
          [
            [red, "Red entrant"],
            [blue, "Blue entrant"],
          ].map(async ([target, label]) => {
            if (typeof label !== "string") throw Error("Invalid test entrant label");
            const page = target as Page;
            await page.getByLabel("参赛显示名").fill(label);
            await page.getByRole("button", { name: "提交报名", exact: true }).click();
            await visible(page.getByText("待审核", { exact: true })).toBeVisible();
          })
        );
        const before = reads.runtime;
        expect((await red.request.get(api)).status()).toBe(404);
        expect((await outsider.request.get(`${api}/broadcast-readout`)).status()).toBe(404);
        expect(reads.runtime).toBe(before);
        await owner.getByRole("button", { name: "刷新名单" }).click();
        for (const [label, side] of [
          ["Red entrant", "第 1 队"],
          ["Blue entrant", "第 2 队"],
        ]) {
          const row = owner.getByRole("listitem", { name: label });
          await row.getByRole("combobox", { name: "分配队伍" }).click();
          await owner.getByRole("option", { name: side }).click();
          await row.getByRole("button", { name: "批准", exact: true }).click();
          await visible(row.getByText("已批准", { exact: true })).toBeVisible();
        }
        await owner.getByRole("button", { name: "锁定名单" }).click();
        await visible(owner.getByText("名单已锁定", { exact: true })).toBeVisible();
        fixture.moveClockTo(begin + 1_000);
        const personal = await (await red.request.get(`${enrollment}/application`)).json();
        expect(personal.application.seatId).toBeTruthy();
        expect((await outsider.request.get(api)).status()).toBe(404);
        await owner.goto(`${origin}${path}/organizer`);
        const rules = owner.getByRole("region", { name: "双队计分规则" });
        await rules.getByLabel("精确命中得分").fill("4");
        await rules.getByLabel("赛点门槛").fill("4");
        await rules.getByRole("button", { name: "保存比赛规则" }).click();
        await visible(rules.getByText("比赛规则已保存。", { exact: true })).toBeVisible();
        expect(await (await owner.request.get(`${api}/duel-rules`)).json()).toMatchObject({
          editable: true,
          rules: { exactPoints: 4, matchPoint: 4 },
        });
        const observer = await owner.context().newPage();
        const link = owner.getByRole("link", { name: "打开转播预览" });
        await visible(link).toBeVisible();
        const preview = await link.getAttribute("href");
        if (!preview) throw new Error("No host preview link");
        await observer.goto(new URL(preview, origin).toString());
        await Promise.all([red, blue].map((page) => page.goto(`${origin}${path}/player`)));
        await Promise.all(
          [red, blue].map((page) =>
            visible(page.getByText("参赛选手", { exact: true })).toBeVisible()
          )
        );
        const start = owner.getByRole("button", { name: "开始本题" });
        await visible(start).toBeEnabled();
        await start.click();
        await visible(red.getByRole("combobox", { name: "搜索角色" })).toBeEnabled();
        // A contestant leaves while the round is still active. Re-entry is with the same signed-in seat.
        const redContext = red.context();
        await red.close();
        await visible(blue.getByText("比赛已暂停", { exact: true })).toBeVisible();
        const resumedRed = await redContext.newPage();
        await resumedRed.goto(`${origin}${path}/player`);
        const resume = owner.getByRole("button", { name: "继续比赛", exact: true });
        await visible(resume).toBeEnabled();
        await resume.click();
        await visible(resumedRed.getByRole("combobox", { name: "搜索角色" })).toBeEnabled({
          timeout: 10_000,
        });
        expect(
          (await (await resumedRed.request.get(`${enrollment}/application`)).json()).application
            .seatId
        ).toBe(personal.application.seatId);
        await guess(resumedRed, "角色1");
        await visible(observer.getByText("已猜中", { exact: true }).first()).toBeVisible();
        await visible(observer.getByText("角色1", { exact: true })).not.toBeVisible();
        await guess(blue, "角色2");
        const board = owner.getByRole("region", { name: "比赛比分" });
        await visible(board.getByText("4", { exact: true })).toBeVisible();
        expect(await (await owner.request.get(`${api}/duel-rules`)).json()).toMatchObject({
          editable: false,
        });
        const readout = async () => (await owner.request.get(`${api}/broadcast-readout`)).json();
        expect((await readout()).releasedQuestion).toBeUndefined();
        const reveal = owner.getByRole("button", { name: "发布本题答案", exact: true });
        await visible(reveal).toBeEnabled();
        await reveal.click();
        await visible(observer.getByText(/第 1 题答案：角色1/)).toBeVisible();
        expect((await readout()).releasedQuestion).toMatchObject({
          number: 1,
          answerLabel: "角色1",
        });
        await visible(start).toBeEnabled();
        await start.click();
        await visible(blue.getByRole("combobox", { name: "搜索角色" })).toBeEnabled();
        await visible(observer.getByText(/第 1 题答案：角色1/)).not.toBeVisible();
        await guess(blue, "角色4");
        await visible(observer.getByText("角色4", { exact: true })).toBeVisible();
        expect((await readout()).releasedQuestion).toBeUndefined();
        await guess(resumedRed, "角色1");
        await visible(board.getByText("比赛结束", { exact: true })).toBeVisible();
        await visible(board.getByText("第 1 队获胜", { exact: true })).toBeVisible();
      } finally {
        await browser.close();
      }
    } finally {
      await fixture.close();
    }
  },
  65_000
);
