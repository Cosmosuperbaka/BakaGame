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
  origin.port === "61234" ||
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
  values?: {
    year?: number;
    gender?: string;
    latestYear?: number;
    appearancesCount?: number;
    rating?: number;
    popularity?: number;
  };
  tags?: TagRow[];
  extraTags?: unknown;
};
type HistoryState = { history?: HistoryRow[] };
type BroadcastRow = {
  kind: string;
  characterLabel?: string;
  tags?: TagRow[];
  feedback?: Record<string, string>;
  values?: unknown;
  extraTags?: unknown;
};
type CaptureProjection = { liveGuesses?: BroadcastRow[]; releasedQuestion?: unknown };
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
  const players = users.slice(0, 3),
    cam = users[3]!;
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
  await btn(owner, "开始本题").click();
  const names = [
    "惠惠",
    "平泽唯",
    "鹿目圆",
    "阿库娅",
    "秋山澪",
    "晓美焰",
    "佐藤和真",
    "田井中律",
    "巴麻美",
    "鹿目达也",
  ];
  let answer = "",
    winner = -1,
    positive = false,
    zero = false;
  const box = (p: Page) => p.getByPlaceholder("角色名、别名或编号");
  await expect(box(players[0]!)).toBeEnabled();
  async function observe(p: Page, n: string) {
    const row = await guess(p, n);
    if (row.correct) return true;
    const tags = row.tags;
    if (!tags || !row.values) throw Error("Expected enabled measured clues and tags");
    const projection = () =>
      cam.request
        .get(roomApi + "/capture-readout")
        .then((r) => r.json() as Promise<CaptureProjection>);
    await expect
      .poll(async () => {
        const live = await projection();
        return live.liveGuesses?.some((x) => x.kind === "wrong" && x.characterLabel === n);
      })
      .toBe(true);
    const payload = await projection();
    const wrong = payload.liveGuesses?.find((g) => g.kind === "wrong" && g.characterLabel === n);
    if (!wrong) throw Error("Expected wrong guess in capture");
    expect(wrong.tags).toEqual(tags);
    expect(wrong.feedback).toEqual(row.feedback);
    expect(Object.keys(row.feedback || {}).sort()).toEqual([
      "appearancesCount",
      "franchise",
      "latestYear",
      "year",
    ]);
    expect(row.values.year ?? 0).toBeGreaterThan(1900);
    expect(row.values.gender).toBeUndefined();
    expect(row.values.rating).toBeUndefined();
    expect(row.values.popularity).toBeUndefined();
    expect(wrong.values).toEqual(row.values);
    const k = players.indexOf(p),
      alias = aliases[k]!,
      line = cam
        .getByRole("region", { name: "公开作答" })
        .getByRole("listitem")
        .filter({ has: cam.getByText(alias, { exact: true }) })
        .filter({ has: cam.getByText(n, { exact: true }) })
        .last();
    const who = line.getByLabel("参赛者", { exact: true });
    await expect(who.locator("strong")).toHaveText(solo ? alias : teams[k]!);
    if (solo) {
      expect((await who.innerText()).trim()).toBe(alias);
    } else {
      await expect(who.locator("span")).toHaveText(alias);
    }
    expect(await who.innerText()).not.toMatch(/[0-9a-f]{8}-[0-9a-f-]{27,}/i);
    const liveClues = line.getByLabel("猜测线索"),
      myRow = p
        .getByRole("region", { name: "我的猜测" })
        .getByRole("listitem")
        .filter({ has: p.getByText(n, { exact: true }) })
        .last(),
      myClues = myRow.getByLabel("猜测线索");
    const shape = (el: Element) => ({
      text: (el as HTMLElement).innerText,
      titles: [...el.querySelectorAll("[title]")].map((x) => x.getAttribute("title")),
      icons: [...el.querySelectorAll('[role="img"],svg[aria-label],img[alt]')].map(
        (x) => x.getAttribute("aria-label") ?? x.getAttribute("alt")
      ),
    });
    await expect(liveClues).toBeVisible();
    expect(await liveClues.evaluate(shape)).toEqual(await myClues.evaluate(shape));
    await expect(liveClues).toContainText(String(row.values.year ?? 0));
    await capture(cam, solo ? "08-individual-live" : "08-team-live");
    expect(row.extraTags).toBeUndefined();
    expect(wrong.extraTags).toBeUndefined();
    expect(tags.length).toBeGreaterThan(0);
    expect(tags.every((t) => t.kind === "subject")).toBe(true);
    const any = tags.some((t) => t.matched === true);
    positive ||= any;
    zero ||= !any;
    const lab = p.locator('[aria-label="标签反馈"]');
    await expect(lab.last()).toBeVisible();
    await expect(cam.getByRole("region", { name: "公开作答" })).toContainText(tags[0]!.text, {
      timeout: 12000,
    });
    await capture(p, any ? "04-positive-tags" : "05-zero-overlap");
    return false;
  }
  for (const [i, n] of names.entries()) {
    const k = i % 3;
    if (await observe(players[k]!, n)) {
      answer = n;
      winner = k;
      break;
    }
  }
  if (!answer) throw Error("Did not guess answer");
  const rivals = players.map((p, i) => ({ p, i })).filter((x) => x.i !== winner);
  for (const { p } of rivals) {
    for (const n of ["平泽唯", "秋山澪", "鹿目圆", "阿库娅", "巴麻美"]) {
      if (positive && zero) break;
      if (n === answer || history(p).some((r) => r.label === n)) continue;
      await observe(p, n);
    }
  }
  expect(positive).toBe(true);
  expect(zero).toBe(true);
  await expect(cam.getByText("已完成", { exact: true }).first()).toBeVisible();
  const interim = (await (
    await cam.request.get(roomApi + "/capture-readout")
  ).json()) as CaptureProjection;
  const complete = interim.liveGuesses?.find((x) => x.kind === "complete");
  if (!complete) throw Error("Expected masked completion row");
  expect(complete.characterLabel).toBeUndefined();
  expect(complete.values).toBeUndefined();
  expect(complete.feedback).toBeUndefined();
  expect(complete.tags).toBeUndefined();
  const done = cam
    .getByRole("listitem")
    .filter({ has: cam.getByText("已完成", { exact: true }) })
    .first();
  await expect(done.getByLabel("猜测线索")).toHaveCount(0);
  await expect(done.locator("img,[role=img]")).toHaveCount(0);
  expect(interim.releasedQuestion).toBeUndefined();
  await capture(cam, "06-stream-before-release");
  for (const { p } of rivals) await guess(p, answer);
  const reveal = btn(owner, "发布本题答案");
  await expect(reveal).toBeEnabled();
  await reveal.click();
  await expect(cam.getByText(new RegExp("第 1 题答案.*" + answer))).toBeVisible();
  await capture(cam, "07-only-after-release");
  console.log(
    JSON.stringify({
      result: "passed",
      dir,
      chrome: browser.version(),
      positive,
      zero,
      teamCount: teams.length,
    })
  );
} catch (e) {
  for (const p of all)
    if (!p.isClosed()) {
      try {
        console.log(
          new URL(p.url()).pathname,
          (await p.locator("body").innerText({ timeout: 1200 })).slice(-430)
        );
      } catch {
        /* Ignore non-JSON WebSocket frames or unavailable diagnostic text. */
      }
    }
  throw e;
} finally {
  await browser.close();
}
