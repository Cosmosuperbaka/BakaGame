import { chromium, expect } from "@playwright/test";
import { readFileSync } from "node:fs";

const { origin, cookies } = JSON.parse(readFileSync(0, "utf8"));
if (new URL(origin).hostname !== "127.0.0.1" || !Array.isArray(cookies) || cookies.length !== 4)
  throw new Error("Expected isolated loopback roster fixture");

const browser = await chromium.launch({ channel: "chrome" });
const path = "/private-tools/cee/matches";
async function visit(cookie, target) {
  const context = await browser.newContext({ timezoneId: "UTC" });
  if (cookie) {
    await context.addCookies(
      cookie.split(";").map((part) => {
        const equal = part.indexOf("=");
        return {
          name: part.slice(0, equal).trim(),
          value: part.slice(equal + 1).trim(),
          url: origin,
        };
      })
    );
  }
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  await page.goto(new URL(target, origin).href);
  return page;
}

try {
  const guest = await visit(null, path + "/new");
  await expect(guest.getByText(/请先使用本站账号登录/)).toBeVisible();
  await expect(guest.getByRole("button", { name: "创建比赛" })).toHaveCount(0);

  const owner = await visit(cookies[0], path + "/new");
  await owner.getByLabel("赛事名称").fill("真实浏览器报名");
  const start = new Date(Date.now() + 86_400_000);
  const end = new Date(+start + 7_200_000);
  await owner.getByLabel("开始时间").fill(start.toISOString().slice(0, 16));
  await owner.getByLabel("结束时间").fill(end.toISOString().slice(0, 16));
  await owner.getByLabel("选手人数上限").fill("2");
  await owner.getByLabel("第 1 队名称").fill("星河队");
  await owner.getByLabel("第 2 队名称").fill("远山队");
  await owner.getByRole("button", { name: "创建比赛" }).click();
  await owner.getByRole("link", { name: "管理报名" }).click();
  await expect(owner.getByText("真实浏览器报名", { exact: true })).toBeVisible();
  const link = await owner.getByRole("link", { name: "报名链接" }).getAttribute("href");
  if (!link) throw new Error("No application link");

  const alice = await visit(cookies[1], link);
  const bob = await visit(cookies[2], link);
  const outsider = await visit(cookies[3], link.replace(/\/apply$/, "/enrollment"));
  await expect(outsider.getByText("当前账号无法查看该赛事的报名名单。")).toBeVisible();
  await expect(outsider.getByRole("button", { name: "锁定名单" })).toHaveCount(0);

  for (const [page, name] of [
    [alice, "甲选手"],
    [bob, "乙选手"],
  ]) {
    await page.getByLabel("参赛显示名").fill(name);
    await page.getByRole("button", { name: "提交报名" }).click();
    await expect(page.getByText("待审核", { exact: true })).toBeVisible();
  }
  await owner.getByRole("button", { name: "刷新名单" }).click();
  async function approve(name, team) {
    const row = owner.getByRole("listitem", { name });
    await row.getByRole("combobox", { name: "分配队伍" }).click();
    await owner.getByRole("option", { name: team }).click();
    await row.getByRole("button", { name: "批准", exact: true }).click();
    await expect(row.getByText("已批准", { exact: true })).toBeVisible();
  }
  await approve("甲选手", "星河队");
  await approve("乙选手", "星河队");
  await expect(owner.getByRole("button", { name: "锁定名单" })).toBeDisabled();
  const second = owner.getByRole("listitem", { name: "乙选手" });
  await second.getByRole("combobox", { name: "分配队伍" }).click();
  await owner.getByRole("option", { name: "远山队" }).click();
  await second.getByRole("button", { name: "调整分队" }).click();
  await expect(owner.getByRole("button", { name: "锁定名单" })).toBeEnabled();
  await expect(second.getByRole("combobox", { name: "分配队伍" })).toHaveText("远山队");
  await owner.getByRole("button", { name: "锁定名单" }).click();
  await expect(owner.getByText("名单已锁定", { exact: true })).toBeVisible();
  await owner.reload();
  await expect(owner.getByText("名单已锁定", { exact: true })).toBeVisible();
  await expect(owner.getByRole("button", { name: "调整分队" })).toHaveCount(0);
  await expect(owner.getByRole("link", { name: "进入比赛控制台" })).toHaveCount(0);

  for (const [page, team] of [
    [alice, "星河队"],
    [bob, "远山队"],
  ]) {
    await page.getByRole("button", { name: "刷新状态" }).click();
    await expect(page.getByText("已批准", { exact: true })).toBeVisible();
    await expect(page.getByText(team, { exact: true })).toBeVisible();
    await expect(page.getByText(/尚不提供比赛或转播入口/)).toBeVisible();
    await expect(page.getByRole("link", { name: "进入比赛" })).toHaveCount(0);
  }
  console.log(
    "Browser roster acceptance passed: authenticated create/apply/review/reassign/seal and denied outsider"
  );
} finally {
  await browser.close();
}
