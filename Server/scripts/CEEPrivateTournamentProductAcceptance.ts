/** Black-box acceptance on a disposable native-preview instance, not the user-facing room. */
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
  origin.pathname !== "/" ||
  origin.search ||
  origin.hash ||
  origin.username ||
  origin.password
)
  throw Error("Isolated loopback origin required");
const dir = await mkdtemp(join(tmpdir(), "BakaGame-native-product-"));
const browser = await chromium.launch({ headless: true, channel: "chrome" });
const errors: string[] = [];
async function shot(page: Page, file: string) {
  await page.screenshot({ path: join(dir, file + ".png"), animations: "disabled" });
}
async function profile(role?: string) {
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
    reducedMotion: "reduce",
    locale: "zh-CN",
    serviceWorkers: "block",
  });
  await ctx.route("**/*", (r) => {
    const u = new URL(r.request().url());
    return u.origin === origin.origin || u.protocol === "data:" || u.protocol === "blob:"
      ? r.continue()
      : r.abort();
  });
  const p = await ctx.newPage();
  p.setDefaultTimeout(15000);
  p.on("pageerror", (e) => errors.push(e.message));
  if (role) {
    await p.goto(origin.origin + "/__cee-preview/");
    await p.getByRole("button", { name: role, exact: true }).click();
  } else await p.goto(origin.href);
  await expect(p).toHaveURL(origin.href);
  const card = p.getByTestId("game-entry-animecharguessr");
  await expect(card.getByRole("link", { name: /多人/ })).toBeVisible();
  await expect(card.getByRole("link", { name: /排位/ })).toBeVisible();
  if (!role) {
    await card.scrollIntoViewIfNeeded();
    await shot(p, "01-original-home");
    await card.screenshot({ path: join(dir, "02-original-CEE-card.png") });
  }
  await card.getByRole("link", { name: /锦标赛|比赛/ }).click();
  await expect(p).toHaveURL(/\/cee\/tournament/);
  return p;
}
async function enter(p: Page, staff = false) {
  await p.getByRole("link", { name: staff ? "管理本场" : "进入本场比赛", exact: true }).click();
}
async function play(p: Page) {
  await enter(p);
  await p.getByRole("link", { name: "进入比赛", exact: true }).click();
}
let tracked: Page[] = [];
try {
  let red = await profile();
  await shot(red, "03-tournament-hub");
  const owner = await profile("赛事主办方");
  const blue = await profile("蓝队选手");
  let camera = await profile("直播席");
  tracked = [red, blue, owner, camera];
  await play(red);
  await play(blue);
  await enter(owner, true);
  await owner.getByRole("link", { name: "进入比赛控制台", exact: true }).click();
  await enter(camera);
  const captureLink = camera.getByRole("link", { name: "打开只读转播", exact: true });
  await expect(camera.getByRole("heading").first()).toBeVisible();
  try {
    await captureLink.waitFor({ state: "visible", timeout: 4000 });
    await captureLink.click();
  } catch {
    console.log("Capture status:", (await camera.locator("main").innerText()).slice(0, 400));
    await shot(camera, "capture-assignment-status");
    const preview = owner.getByRole("link", { name: "打开转播预览", exact: true }).first();
    const addr = await preview.getAttribute("href");
    if (!addr) throw Error("No organizer preview");
    camera = await owner.context().newPage();
    await camera.goto(new URL(addr, origin).href);
    console.log("Using organizer-only readonly preview fallback");
  }
  await shot(owner, "04-organizer-settings");
  await owner.getByRole("button", { name: "开始本题", exact: true }).click();
  const box = (p: Page) => p.getByPlaceholder("角色名、别名或编号");
  await expect(box(red)).toBeEnabled();
  await shot(red, "05-player-before-guess");
  const redCtx = red.context();
  await red.close();
  await expect(blue.getByText("比赛已暂停", { exact: true })).toBeVisible({ timeout: 10000 });
  await shot(blue, "05b-player-paused");
  red = await redCtx.newPage();
  await red.goto(origin.href);
  await red
    .getByTestId("game-entry-animecharguessr")
    .getByRole("link", { name: /锦标赛/ })
    .click();
  await play(red);
  const resume = owner.getByRole("button", { name: "继续比赛", exact: true });
  await expect(resume).toBeEnabled({ timeout: 10000 });
  await resume.click();
  await expect(box(red)).toBeEnabled({ timeout: 10000 });
  let resolved = false,
    wrong = false;
  let winner = "",
    firstWinner: Page | undefined;
  const names = [
    "惠惠",
    "鹿目圆",
    "平泽唯",
    "阿库娅",
    "晓美焰",
    "秋山澪",
    "佐藤和真",
    "巴麻美",
    "田井中律",
  ];
  for (const [i, n] of names.entries()) {
    const p = i < 6 ? red : blue;
    await box(p).fill(n);
    const option = p.getByRole("option").filter({ hasText: n });
    await expect(option).toBeVisible();
    if (i === 0) await shot(p, "06-native-search");
    await option.click();
    await expect(
      p.getByRole("region", { name: "我的猜测" }).getByText(n, { exact: true })
    ).toBeVisible();
    const history = p.getByRole("region", { name: "我的猜测" });
    resolved = await history.getByText("猜中", { exact: true }).isVisible();
    console.log("guess", n, resolved);
    if (resolved) {
      await expect(camera.getByText("已完成作答", { exact: true }).first()).toBeVisible({
        timeout: 10000,
      });
    } else {
      wrong = true;
    }
    if (!resolved && wrong) await shot(p, "07-player-feedback");
    if (resolved) {
      winner = n;
      firstWinner = p;
      await expect(camera.getByText(n, { exact: true })).toHaveCount(0);
      await shot(camera, "08-stream-hidden-exact");
      break;
    }
  }
  if (!resolved) throw Error("No confirmed exact-hit redaction");
  if (!firstWinner) throw Error("No winner");
  const other = firstWinner === red ? blue : red;
  await box(other).fill(winner);
  await other.getByRole("option").filter({ hasText: winner }).click();
  const release = owner.getByRole("button", { name: "发布本题答案", exact: true });
  await expect(release).toBeEnabled();
  await shot(owner, "09-official-standings");
  await release.click();
  await expect(camera.getByText(new RegExp("第 1 题答案.*" + winner))).toBeVisible();
  await shot(camera, "10-released-stream");
  await owner.getByRole("button", { name: "开始本题", exact: true }).click();
  await expect(box(red)).toBeEnabled();
  await expect(camera.getByText(new RegExp("第 1 题答案.*" + winner))).toHaveCount(0);
  const sets = [
    ["惠惠", "阿库娅", "佐藤和真"],
    ["鹿目圆", "晓美焰", "巴麻美"],
    ["平泽唯", "秋山澪", "田井中律"],
  ];
  const series = sets.find((s) => s.includes(winner))!;
  let blocked = false;
  for (const competitor of [red, blue]) {
    for (const name of series.filter((n) => n !== winner)) {
      if (!(await box(competitor).isVisible())) break;
      await box(competitor).fill(name);
      const opt = competitor.getByRole("option").filter({ hasText: name });
      await opt.click();
      const flag = competitor
        .getByRole("status")
        .filter({ hasText: /BP|封锁|禁用|禁止|未获准|未接受|未受理/ });
      try {
        await expect(flag.first()).toBeVisible({ timeout: 1500 });
        await expect(competitor.getByText("已猜 0 次", { exact: true })).toBeVisible();
        await expect(competitor.getByRole("region", { name: "我的猜测" })).toHaveCount(0);
        blocked = true;
        await shot(competitor, "11-series-bp");
        break;
      } catch {
        /* Best-effort failure diagnostics only. */
      }
    }
    if (blocked) break;
  }
  if (!blocked) throw Error("No player-visible next-round series BP rejection");
  if (errors.length) throw Error(errors.join(";"));
  console.log(JSON.stringify({ dir, chrome: browser.version(), wrong, resolved }));
} catch (error) {
  for (const page of tracked) {
    if (!page.isClosed())
      console.log(
        "DIAG",
        new URL(page.url()).pathname,
        (await page.locator("body").innerText()).slice(-950)
      );
  }
  throw error;
} finally {
  await browser.close();
}
