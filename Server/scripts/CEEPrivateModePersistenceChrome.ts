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
const solo = process.argv[3] === "solo";
const dir = await mkdtemp(join(tmpdir(), "CEE-native-team-clues-"));
const browser = await chromium.launch({ channel: "chrome", headless: true });
const all: Page[] = [];
const capture = (p: Page, file: string) =>
  p.screenshot({ path: join(dir, file + ".png"), animations: "disabled" });
const btn = (p: Page, n: string) => p.getByRole("button", { name: n, exact: true });
const link = (p: Page, n: string) => p.getByRole("link", { name: n, exact: true });
const teams = ["冬木骑士团", "星海观测队", "花咲轻音部"],
  aliases = ["测试选手甲", "测试选手乙", "测试选手丙"];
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
  await choose(owner, "比赛模式", solo ? "个人晋级赛" : "多队晋级赛");
  await owner.getByLabel("选手人数上限").fill("3");
  if (!solo) await owner.getByLabel("队伍数量").fill("3");
  if (!solo)
    for (let i = 0; i < 3; i++)
      await owner.getByLabel("第 " + (i + 1) + " 队名称").fill(i === 2 ? "待更名队" : teams[i]!);
  for (const n of ["性别", "年份", "评分", "热度", "作品标签", "角色标签", "声优", "额外标签"]) {
    const sw = owner.getByRole("switch", { name: n, exact: true });
    const current = (await sw.getAttribute("aria-checked")) === "true";
    if (current !== (n === "作品标签" || n === "年份")) await sw.click();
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
  if (!solo) {
    await owner.getByLabel("第 3 队名称").fill(teams[2]!);
    await btn(owner, "保存队伍").click();
  }
  const users = await Promise.all(["红队选手", "蓝队选手", "绿队选手", "直播席"].map(profile));
  const players = users.slice(0, 3);
  for (const [i, p] of users.entries()) {
    await p.goto(invite.href);
    if (i === 3) await choose(p, "申请身份", "主播");
    await p
      .getByLabel(i === 3 ? "职务显示名" : "参赛显示名")
      .fill(i === 3 ? "测试转播席" : aliases[i]!);
    await btn(p, "提交报名").click();
    await expect(p.getByText(i === 3 ? "待任命" : "待审核", { exact: true })).toBeVisible();
  }
  expect((await players[0]!.request.get(roomApi)).status()).toBe(404);
  await btn(owner, "刷新名单").click();
  for (const [i, n] of [...aliases, "测试转播席"].entries()) {
    const row = owner.getByRole("listitem", { name: n });
    if (i < 3 && !solo) {
      await row.getByRole("combobox", { name: "分配队伍" }).click();
      await owner.getByRole("option", { name: i === 0 ? teams[1] : teams[i], exact: true }).click();
    }
    await row.getByRole("button", { name: i === 3 ? "任命" : "批准", exact: true }).click();
    await expect(
      row.getByText(i === 3 ? "主播资格已审核" : "已批准", { exact: true })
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
    for (const n of teams) await expect(p.getByText(n, { exact: true }).first()).toBeVisible();
  }
  for (const n of teams) await expect(owner.getByText(n, { exact: true }).first()).toBeVisible();
  const fixed = owner.url(),
    panel = owner.getByRole("region", { name: "比赛模式", exact: true }),
    choice = panel.getByRole("combobox", { name: "比赛模式" });
  await choice.click();
  await owner.getByRole("option", { name: "单人晋级赛", exact: true }).click();
  await panel.getByLabel("预选赛题数").fill("7");
  await panel.getByLabel("决赛赛点门槛").fill("12");
  const saved = owner.waitForRequest((r) => r.method() === "POST" && r.url().includes(id));
  await panel.getByRole("button", { name: "保存比赛模式" }).click();
  const patch = await saved;
  await expect(panel.getByText("比赛模式已保存。", { exact: true })).toBeVisible();
  await owner.reload();
  expect(owner.url()).toBe(fixed);
  await expect(choice).toHaveText("单人晋级赛");
  await expect(panel.getByLabel("预选赛题数")).toHaveValue("7");
  await expect(panel.getByLabel("决赛赛点门槛")).toHaveValue("12");
  await btn(owner, "开始本题").click();
  await expect(panel.getByText("比赛模式已锁定。", { exact: true })).toBeVisible();
  await expect(choice).toBeDisabled();
  const endpoint = patch.url();
  const before = await (await owner.request.get(endpoint)).json();
  const denied = await owner.request.post(endpoint, {
    headers: { origin: origin.origin },
    data: { ...patch.postDataJSON(), expectedRevision: before.revision },
  });
  expect([403, 404, 409, 423]).toContain(denied.status());
  const after = await (await owner.request.get(endpoint)).json();
  expect(after.config).toEqual(before.config);
  console.log(
    JSON.stringify({
      pass: true,
      sameMatchId: true,
      actualMode: "individualQualifier",
      qualifyingQuestions: 7,
      championshipThreshold: 12,
      rejected: denied.status(),
    })
  );
} finally {
  await browser.close();
}
