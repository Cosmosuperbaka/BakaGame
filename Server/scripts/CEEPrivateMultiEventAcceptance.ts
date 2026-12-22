/** Real-BakaGame browser path for intentionally isolated local event fixtures. */
import { chromium, type Browser, type Page } from "playwright";
import { expect } from "@playwright/test";
import { mkdtemp } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
const site = new URL(process.argv[2] ?? "");
if (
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
async function enterPlayer(p: Page, title: string) {
  await p.reload();
  const row = p.getByRole("article", { name: title, exact: true });
  await row.getByRole("link", { name: "进入房间", exact: true }).click();
  await expect(p.getByText("比赛比分", { exact: true }).first()).toBeVisible();
}
const b = await chromium.launch({ channel: "chrome", headless: true });
const pages: Page[] = [];
try {
  const [owner, second, red, blue, green, outsider] = await Promise.all(
    ["owner", "owner2", "red", "blue", "green", "outsider"].map((v) => sign(b, v))
  );
  pages.push(owner!, second!, red!, blue!, green!, outsider!);
  const title = "冬季角色交流赛";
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
  const a = await addRoom(owner!, "预选赛一号桌"),
    z = await addRoom(owner!, "复赛二号桌");
  expect(a.id).not.toBe(z.id);
  await owner!.screenshot({ path: join(artifacts, "01-organizer-event-two-rooms.png") });
  await red!.reload();
  await expect(red!.getByRole("article", { name: "预选赛一号桌" })).toBeVisible();
  await expect(red!.getByRole("article", { name: "复赛二号桌" })).toBeVisible();
  await red!.screenshot({ path: join(artifacts, "02-player-two-assignments.png") });
  const detail = await (await green!.request.get(eventUrl)).json();
  expect(detail.rooms).toEqual([]);
  await green!.reload();
  await expect(green!.getByRole("article", { name: "预选赛一号桌" })).toHaveCount(0);
  const req = (room: string) => site.origin + "/api/cee/private-matches/" + room;
  expect((await green!.request.get(req(a.id))).status()).toBe(404);
  expect((await second!.request.get(req(a.id))).status()).toBe(404);
  await a.row.getByRole("link", { name: "管理房间" }).click();
  await Promise.all([enterPlayer(red!, "预选赛一号桌"), enterPlayer(blue!, "预选赛一号桌")]);
  for (const n of names) await expect(owner!.getByText(n, { exact: true }).first()).toBeVisible();
  await rbutton(owner!, "开始本题").click();
  const roster = [
    "惠惠",
    "鹿目圆",
    "平泽唯",
    "阿库娅",
    "晓美焰",
    "秋山澪",
    "佐藤和真",
    "巴麻美",
    "田井中律",
    "鹿目达也",
  ];
  const guess = async (p: Page, n: string) => {
    await p.getByPlaceholder("角色名、别名或编号").fill(n);
    await p.getByRole("option").filter({ hasText: n }).click();
    const h = p.getByRole("region", { name: "我的猜测" });
    await expect(h.getByText(n, { exact: true }).first()).toBeVisible();
    return h.getByText("已猜中", { exact: true }).isVisible();
  };
  let answer = "",
    last = 0;
  for (const [i, n] of roster.entries()) {
    last = i % 2;
    if (await guess([red!, blue!][last]!, n)) {
      answer = n;
      break;
    }
  }
  if (!answer) throw Error("No exact answer");
  await guess([red!, blue!][1 - last]!, answer);
  await expect(owner!.getByText(/第 1 题 · 本题已结算/).first()).toBeVisible();
  const official = async (id: string) => {
    const r = await owner!.request.get(req(id) + "/broadcast-readout");
    expect(r.status()).toBe(200);
    return r.json();
  };
  const first = await official(a.id),
    untouched = await official(z.id);
  expect(untouched.liveGuesses ?? []).toEqual([]);
  expect(untouched.scores.map((s: { score: number }) => s.score)).toEqual([0, 0]);
  expect(first.scores.map((s: { score: number }) => s.score)).toEqual([3, 3]);
  expect(untouched.scores.map((s: { label: string }) => s.label)).toEqual(names);
  await owner!.screenshot({ path: join(artifacts, "03-one-room-settled.png") });
  const again = site.origin + "/cee/tournament/events/" + id;
  await Promise.all([owner!, red!, blue!].map((p) => p.goto(again)));
  await owner!
    .getByRole("article", { name: "复赛二号桌" })
    .getByRole("link", { name: "管理房间" })
    .click();
  await Promise.all([enterPlayer(red!, "复赛二号桌"), enterPlayer(blue!, "复赛二号桌")]);
  await rbutton(owner!, "开始本题").click();
  const families = [
    ["惠惠", "阿库娅", "佐藤和真"],
    ["鹿目圆", "晓美焰", "巴麻美", "鹿目达也"],
    ["平泽唯", "秋山澪", "田井中律"],
  ];
  const choices = families.find((g) => g.includes(answer))!.filter((n) => n !== answer);
  const redHit = await guess(red!, choices[0]!);
  const legalWrong = redHit ? !(await guess(blue!, choices[1]!)) : true;
  expect(legalWrong).toBe(true);
  const still = await official(a.id);
  expect(still.scores).toEqual(first.scores);
  expect(still.revision).toBe(first.revision);
  await red!.screenshot({ path: join(artifacts, "04-second-room-independent-guesses.png") });
  console.log(
    JSON.stringify({
      result: "pass",
      chrome: b.version(),
      artifacts,
      teams: names,
      firstScore: first.scores,
      secondScore: untouched.scores,
    })
  );
} catch (error) {
  for (const p of pages) {
    try {
      console.log(
        new URL(p.url()).pathname,
        (await p.locator("body").innerText({ timeout: 1000 })).slice(-450)
      );
    } catch {
      /* Best-effort failure diagnostics only. */
    }
  }
  throw error;
} finally {
  await b.close();
}
