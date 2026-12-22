/** Isolated real-Chrome tournament acceptance; no real accounts, no production target. */
import { chromium, type Page } from "playwright";
import { expect } from "@playwright/test";
import { mkdtemp } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
const origin = new URL(process.argv[2] ?? "");
if (
  origin.protocol !== "http:" ||
  origin.hostname !== "127.0.0.1" ||
  !origin.port ||
  ["61234", "49330"].includes(origin.port) ||
  origin.pathname !== "/" ||
  origin.search ||
  origin.hash
)
  throw Error("Test-owned loopback only");
const solo = false;
const dir = await mkdtemp(join(tmpdir(), "CEE-native-team-clues-"));
const browser = await chromium.launch({ channel: "chrome", headless: true });
const all: Page[] = [];
const capture = (p: Page, file: string) =>
  p.screenshot({ path: join(dir, file + ".png"), animations: "disabled" });
const btn = (p: Page, n: string) => p.getByRole("button", { name: n, exact: true });
const link = (p: Page, n: string) => p.getByRole("link", { name: n, exact: true });
const teams = ["冬木骑士团", "星海观测队"],
  aliases = ["测试选手甲", "测试选手乙"];
type TagRow = { kind: string; text: string; matched: boolean };
type HistoryRow = {
  label: string;
  correct: boolean;
  feedback?: Record<string, string>;
  values?: { year?: number; rating?: number; popularity?: number };
  tags?: TagRow[];
  extraTags?: unknown;
};
type HistoryState = { history?: HistoryRow[] };
const raw = new Map<Page, HistoryState[]>();
async function profile(role: string) {
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    locale: "zh-CN",
    timezoneId: "UTC",
    serviceWorkers: "block",
    reducedMotion: "reduce",
  });
  const p = await ctx.newPage();
  all.push(p);
  p.setDefaultTimeout(12000);
  raw.set(p, []);
  await ctx.route("**/*", (r) => {
    const url = new URL(r.request().url());
    return url.origin === origin.origin || ["blob:", "data:"].includes(url.protocol)
      ? r.continue()
      : r.abort();
  });
  p.on("websocket", (s) =>
    s.on("framereceived", (f) => {
      try {
        const packet = JSON.parse(String(f.payload));
        if (packet.state) raw.get(p)!.push(packet.state);
      } catch {
        /* Ignore non-JSON WebSocket frames or unavailable diagnostic text. */
      }
    })
  );
  await p.goto(new URL("/__cee-preview/", origin).href);
  await btn(p, role).click();
  await expect(p).toHaveURL(origin.href);
  await p
    .getByTestId("game-entry-animecharguessr")
    .getByRole("link", { name: /锦标赛/ })
    .click();
  return p;
}
async function choose(p: Page, label: string, option: string) {
  await p.getByRole("combobox", { name: label, exact: true }).click();
  await p.getByRole("option", { name: option, exact: true }).click();
}
function history(p: Page) {
  for (const state of [...raw.get(p)!].reverse())
    if (Array.isArray(state.history)) return state.history;
  return [];
}
async function guess(p: Page, n: string) {
  await p.getByPlaceholder("角色名、别名或编号").fill(n);
  await p.getByRole("option").filter({ hasText: n }).click();
  await expect.poll(() => history(p).some((x) => x.label === n)).toBe(true);
  const row = history(p).find((x) => x.label === n);
  if (!row) throw Error("Expected guess history row");
  return row;
}
try {
  const owner = await profile("赛事主办方");
  await owner.goto(new URL("/private-tools/cee/matches/new", origin).href);
  await owner.getByLabel("赛事名称").fill("冬日三队邀请赛");
  const now = Date.now();
  for (const [l, t] of [
    ["开始时间", now - 120000],
    ["结束时间", now + 3600000],
  ] as const)
    await owner.getByLabel(l).fill(new Date(t).toISOString().slice(0, 16));
  await choose(owner, "比赛模式", "双队对抗");
  await owner.getByLabel("选手人数上限").fill("2");
  if (!solo)
    for (let i = 0; i < 2; i++) await owner.getByLabel("第 " + (i + 1) + " 队名称").fill(teams[i]!);
  for (const n of ["性别", "年份", "评分", "热度", "作品标签", "角色标签", "声优", "额外标签"]) {
    const sw = owner.getByRole("switch", { name: n, exact: true });
    await expect(sw).toBeVisible();
  }
  await capture(owner, "01-created-rules");
  await btn(owner, "创建比赛").click();
  await link(owner, "管理报名").click();
  const anchor = await link(owner, "报名链接").getAttribute("href");
  if (!anchor) throw Error("No organizer-provided invitation");
  const invite = new URL(anchor, origin);
  const id = invite.pathname.match(/\/matches\/([^/]+)\/apply/)?.[1];
  if (!id) throw Error("Invalid invite");
  const roomApi = origin.origin + "/api/cee/private-matches/" + id;

  const users = await Promise.all(["红队选手", "蓝队选手", "直播席"].map(profile));
  const players = users.slice(0, 2),
    cam = users[2]!;
  for (const [i, p] of users.entries()) {
    await p.goto(invite.href);
    if (i === 2) await choose(p, "申请身份", "主播");
    await p
      .getByLabel(i === 2 ? "职务显示名" : "参赛显示名")
      .fill(i === 2 ? "测试转播席" : aliases[i]!);
    await btn(p, "提交报名").click();
    await expect(p.getByText(i === 2 ? "待任命" : "待审核", { exact: true })).toBeVisible();
  }
  expect((await players[0]!.request.get(roomApi)).status()).toBe(404);
  await btn(owner, "刷新名单").click();
  for (const [i, n] of [...aliases, "测试转播席"].entries()) {
    const row = owner.getByRole("listitem", { name: n });
    if (i < 2 && !solo) {
      await row.getByRole("combobox", { name: "分配队伍" }).click();
      await owner.getByRole("option", { name: i === 0 ? teams[1] : teams[i], exact: true }).click();
    }
    await row.getByRole("button", { name: i === 2 ? "任命" : "批准", exact: true }).click();
    await expect(
      row.getByText(i === 2 ? "主播资格已审核" : "已批准", { exact: true })
    ).toBeVisible();
  }
  if (!solo) {
    const moved = owner.getByRole("listitem", { name: aliases[0] });
    await moved.getByRole("combobox", { name: "分配队伍" }).click();
    await owner.getByRole("option", { name: teams[0], exact: true }).click();
    await moved.getByRole("button", { name: "调整分队", exact: true }).click();
  }
  await capture(owner, "02-approved-seats");
  await btn(owner, "锁定名单").click();
  await expect(owner.getByText("名单已锁定", { exact: true })).toBeVisible();
  await link(owner, "进入比赛控制台").click();
  for (const p of players) {
    await p.reload();
    await link(p, "进入比赛").click();
    for (const n of solo ? [] : teams)
      await expect(p.getByText(n, { exact: true }).first()).toBeVisible();
  }
  for (const n of solo ? [] : teams)
    await expect(owner.getByText(n, { exact: true }).first()).toBeVisible();
  await btn(owner, "转播设置").click();
  await choose(owner, "直播账号", "测试转播席");
  await btn(owner, "保存指定账号").click();
  await expect(owner.getByText("已指定账号", { exact: true })).toBeVisible();
  await cam.reload();
  await link(cam, "打开只读转播").click();
  for (const n of solo ? [] : teams)
    await expect(cam.getByText(n, { exact: true }).first()).toBeVisible();
  await capture(cam, "03-three-teams-stream");
  const cols = teams.map((t) => cam.getByRole("region", { name: t + "作答", exact: true })),
    toggles = teams.map((t) => cam.getByRole("button", { name: t + "作品封锁", exact: true })),
    panels = teams.map((t) => cam.getByRole("region", { name: t + "封锁列表", exact: true }));
  async function locks(i: number) {
    const toggle = toggles[i]!;
    await expect(toggle).toBeVisible();
    if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
    await expect(panels[i]!).toBeVisible();
    return (await panels[i]!.innerText()).trim();
  }
  const before = await Promise.all([locks(0), locks(1)]);
  await btn(owner, "开始本题").click();
  const faces = ["平泽唯", "鹿目圆"];
  for (const [i, n] of faces.entries()) {
    const hit = await guess(players[i]!, n);
    if (hit.correct)
      throw Error(
        "Scenario draw matched an initial probe; start fresh with another sanctioned draw."
      );
    const row = cols[i]!.getByRole("listitem").filter({ has: cam.getByText(n, { exact: true }) });
    await expect(row).toBeVisible();
    await expect(cols[1 - i]!.getByText(n, { exact: true })).toHaveCount(0);
    await expect(row.getByLabel("参赛者")).toContainText(aliases[i]!);
    const shape = (e: Element) => ({
      text: (e as HTMLElement).innerText,
      title: [...e.querySelectorAll("[title]")].map((a) => a.getAttribute("title")),
      icon: [...e.querySelectorAll('[role="img"]')].map((a) => a.getAttribute("aria-label")),
    });
    expect(await row.getByLabel("猜测线索").evaluate(shape)).toEqual(
      await players[i]!.getByRole("region", { name: "我的猜测" })
        .getByLabel("猜测线索")
        .last()
        .evaluate(shape)
    );
  }
  expect(await Promise.all([locks(0), locks(1)])).toEqual(before);
  await capture(cam, "01-desktop-two-sides");
  const desktop = await Promise.all(cols.map((c) => c.boundingBox()));
  expect(desktop[0]!.x + desktop[0]!.width).toBeLessThanOrEqual(desktop[1]!.x + 1);
  await cam.setViewportSize({ width: 390, height: 844 });
  const mobile = await Promise.all(cols.map((c) => c.boundingBox()));
  expect(mobile[0]!.y + mobile[0]!.height).toBeLessThanOrEqual(mobile[1]!.y + 1);
  expect(await cam.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await cam.screenshot({ path: join(dir, "02-mobile-stacked.png"), fullPage: true });
  const pool = ["惠惠", "阿库娅", "晓美焰", "秋山澪", "佐藤和真", "田井中律", "巴麻美", "鹿目达也"];
  let answer = "",
    winner = -1;
  for (const [i, n] of pool.entries()) {
    const k = i % 2;
    if ((await guess(players[k]!, n)).correct) {
      answer = n;
      winner = k;
      break;
    }
  }
  expect(winner).not.toBe(-1);
  await expect(cols[winner]!.getByText("已猜中", { exact: true })).toBeVisible();
  const status = cols[winner]!.getByRole("listitem")
    .filter({ has: cam.getByText("已猜中", { exact: true }) })
    .first();
  await expect(status.locator("svg.lucide-check").first()).toBeVisible();
  await expect(status.getByLabel("猜测线索")).toHaveCount(0);
  await expect(status.getByText(answer, { exact: true })).toHaveCount(0);
  await guess(players[1 - winner]!, answer);
  await expect(btn(owner, "发布本题答案")).toBeEnabled();
  await btn(owner, "开始本题").click();
  const after = await Promise.all([locks(0), locks(1)]);
  expect(after[0]).not.toEqual(before[0]);
  expect(after[1]).not.toEqual(before[1]);
  await cam.reload();
  expect(await Promise.all([locks(0), locks(1)])).toEqual(after);
  for (const [i, t] of toggles.entries()) {
    await t.click();
    await expect(t).toHaveAttribute("aria-expanded", "false");
    await expect(panels[i]!).toBeHidden();
  }
  await cam.setViewportSize({ width: 1440, height: 900 });
  await Promise.all([locks(0), locks(1)]);
  await capture(cam, "03-desktop-saved-bp");
  console.log(JSON.stringify({ passed: true, dir, before, after }));
} finally {
  await browser.close();
}
