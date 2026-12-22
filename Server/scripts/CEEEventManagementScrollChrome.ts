/** Real-BakaGame browser path for intentionally isolated local event fixtures. */
import { chromium, type Browser, type Page } from "playwright";
import { expect } from "@playwright/test";
import { mkdtemp } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
const site = new URL(process.argv[2] ?? "");
if (
  site.port === "49330" ||
  site.protocol !== "http:" ||
  site.hostname !== "127.0.0.1" ||
  !site.port ||
  site.port === "61234" ||
  site.pathname !== "/" ||
  site.search ||
  site.hash
)
  throw Error("Fresh loopback instance required");
const artifacts = await mkdtemp(join(tmpdir(), "CEE-events-browser-"));
const names = ["春日骑士", "夏夜观测社"],
  players = ["测试选手明", "测试选手夕"];
const rbutton = (p: Page, label: string) => p.getByRole("button", { name: label, exact: true });
async function sign(b: Browser, roleKey: string) {
  const ctx = await b.newContext({
    viewport: { width: 1440, height: 900 },
    locale: "zh-CN",
    timezoneId: "UTC",
    reducedMotion: "reduce",
    serviceWorkers: "block",
  });
  await ctx.route("**/*", (r) => {
    const u = new URL(r.request().url());
    return u.origin === site.origin || u.protocol === "data:" || u.protocol === "blob:"
      ? r.continue()
      : r.abort();
  });
  const p = await ctx.newPage();
  p.setDefaultTimeout(12000);
  await p.goto(new URL("/__cee-preview/", site).href);
  await p.locator('form button[value="' + roleKey + '"]').click();
  await expect(p).toHaveURL(site.href);
  await p
    .getByTestId("game-entry-animecharguessr")
    .getByRole("link", { name: /锦标赛/ })
    .click();
  await expect(p.getByText("我的赛事", { exact: true })).toBeVisible();
  return p;
}
async function createEvent(p: Page, title: string) {
  await p.getByRole("link", { name: "创建赛事", exact: true }).click();
  await p.getByLabel("赛事名称").fill(title);
  for (let i = 0; i < 2; i++) await p.getByLabel("第 " + (i + 1) + " 队名称").fill(names[i]!);
  await rbutton(p, "创建赛事").click();
  await expect(p).toHaveURL(/\/cee\/tournament\/events\/[^/]+$/);
  const id = new URL(p.url()).pathname.split("/").at(-1)!;
  await expect(p.getByText(title, { exact: true }).first()).toBeVisible();
  return id;
}
async function submit(p: Page, id: string, name: string) {
  await p.getByLabel("赛事邀请码").fill(id);
  await p.getByLabel("参赛显示名").fill(name);
  await rbutton(p, "提交赛事报名").click();
  await expect(p).toHaveURL(new RegExp("/events/" + id + "$"));
}
async function addRoom(p: Page, name: string) {
  await p.getByLabel("房间名称").fill(name);
  const combo = p.getByRole("combobox", { name: "房间玩法", exact: true });
  await combo.selectOption({ label: "双队对抗" });
  const now = Date.now();
  for (const [k, v] of [
    ["开始时间", now - 180000],
    ["结束时间", now + 3_600_000],
  ] as const)
    await p.getByLabel(k, { exact: true }).fill(new Date(v).toISOString().slice(0, 16));
  for (const n of [...names, ...players]) {
    const check = p.getByRole("checkbox", { name: n, exact: true });
    if (!(await check.isChecked())) await check.click();
  }
  await rbutton(p, "创建比赛房间").click();
  const row = p.getByRole("article", { name, exact: true });
  await expect(row).toBeVisible();
  const href = await row.getByRole("link", { name: "管理房间" }).getAttribute("href");
  const id = href?.match(/\/matches\/([^/]+)\/organizer/)?.[1];
  if (!id) throw Error("Organizer room link has no fixed ID");
  return { id, row };
}
const b = await chromium.launch({ channel: "chrome", headless: true });
const pages: Page[] = [];
try {
  const [owner, second, red, blue, green, outsider] = await Promise.all(
    ["owner", "owner2", "red", "blue", "green", "outsider"].map((v) => sign(b, v))
  );
  pages.push(owner!, second!, red!, blue!, green!, outsider!);
  const title = "长名单滚动验收";
  const id = await createEvent(owner!, title);
  const id2 = await createEvent(second!, title);
  expect(id2).not.toBe(id);
  const eventUrl = site.origin + "/api/cee/tournament-events/" + id;
  expect((await second!.request.get(eventUrl)).status()).toBe(404);
  expect((await outsider!.request.get(eventUrl)).status()).toBe(404);
  const mine = await (await owner!.request.get(site.origin + "/api/cee/tournament-events")).json();
  expect(mine.events.some((e: { eventId: string }) => e.eventId === id)).toBe(true);
  expect(mine.events.some((e: { eventId: string }) => e.eventId === id2)).toBe(false);
  await Promise.all(
    [
      [red!, players[0]!],
      [blue!, players[1]!],
      [green!, "测试候补"],
    ].map(([p, n]) => submit(p as Page, id, n as string))
  );
  await owner!.reload();
  for (const [i, n] of players.entries()) {
    const row = owner!.getByRole("listitem", { name: n });
    await row.getByRole("combobox", { name: "分配队伍" }).selectOption({ label: names[i]! });
    await row.getByRole("button", { name: "保存分队", exact: true }).click();
    await expect(row.getByText(names[i]!, { exact: true }).first()).toBeVisible();
  }
  const boss = owner!;
  for (let i = 3; i <= 12; i++) {
    await rbutton(boss, "添加队伍").click();
    await boss.getByLabel("第 " + i + " 队名称", { exact: true }).fill("审核队伍" + i);
  }
  await rbutton(boss, "保存队伍").click();
  await boss.reload();
  await expect(boss.getByLabel("第 12 队名称", { exact: true })).toHaveValue("审核队伍12");
  for (const [w, h] of [
    [2048, 1064],
    [390, 844],
  ]) {
    await boss.setViewportSize({ width: w!, height: h! });
    await boss.reload();
    const target = boss.getByRole("button", { name: "创建比赛房间", exact: true });
    await expect(target).toBeAttached();
    const scroller = boss.getByRole("region", { name: "赛事管理内容" });
    await expect(scroller).toBeVisible();
    const viewport = async (el: import("playwright").Locator) =>
      el.evaluate((e) => {
        const b = e.getBoundingClientRect();
        return b.top >= 0 && b.bottom <= innerHeight && b.right <= innerWidth && b.left >= 0;
      });
    expect(await viewport(target)).toBe(false);
    await boss.mouse.move(Math.floor(w! * 0.53), Math.floor(h! * 0.78));
    for (let k = 0; k < 30 && !(await viewport(target)); k++) {
      await boss.mouse.wheel(0, Math.floor(h! * 0.65));
      await boss.waitForTimeout(80);
    }
    expect(await viewport(target)).toBe(true);
    expect(await scroller.evaluate((e) => e.scrollTop)).toBeGreaterThan(0);
    expect(await boss.evaluate(() => document.documentElement.scrollTop)).toBe(0);
    expect(await boss.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(w!);
    await boss.screenshot({ path: join(artifacts, w + "-bottom.png") });
    await boss.reload();
    const last = boss.getByLabel("第 12 队名称", { exact: true });
    for (let k = 0; k < 100 && !(await last.evaluate((e) => e === document.activeElement)); k++)
      await boss.keyboard.press("Tab");
    await expect(last).toBeFocused();
    expect(await viewport(last)).toBe(true);
    await boss.keyboard.press("End");
    await boss.keyboard.type("甲");
    const save = boss.getByRole("button", { name: "保存队伍", exact: true });
    for (let i = 0; i < 5 && !(await save.evaluate((e) => e === document.activeElement)); i++)
      await boss.keyboard.press("Tab");
    await expect(save).toBeFocused();
    await Promise.all([
      boss.waitForResponse(
        (r) => r.request().method() !== "GET" && r.url().includes("/tournament-events/") && r.ok()
      ),
      boss.keyboard.press("Enter"),
    ]);
    await boss.reload();
    await expect(last).toHaveValue(/甲$/);
    const made = await addRoom(boss, "滚动分房-" + w);
    await expect(made.row.getByRole("link", { name: "管理房间" })).toBeVisible();
  }
  console.log(
    JSON.stringify({
      passed: true,
      artifacts,
      widths: [2048, 390],
      approvedPlayers: 2,
      teamCount: 12,
    })
  );
} finally {
  await b.close();
}
