import { test } from "bun:test";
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

async function hit(p: Page) {
  const input = p.getByPlaceholder("角色名、别名或编号");
  await input.fill("Character 1");
  const candidate = p.getByRole("option").filter({ hasText: "Character 1" }).first();
  await candidate.click();
  await browserExpect(p.getByText("已猜中", { exact: true }).first()).toBeVisible();
}
async function expectScores(
  pages: readonly Page[],
  capture: Page,
  sweep: boolean,
  gameIndex: number
) {
  const wins = sweep
    ? [gameIndex + 1, 0]
    : gameIndex === 0
      ? [1, 0]
      : gameIndex === 1
        ? [1, 1]
        : [2, 1];
  for (const page of pages) {
    const board = page.getByRole("region", { name: page === capture ? "双队赛场" : "系列赛比分" });
    const teams = page === capture ? ["Red", "Blue"] : ["A 队", "B 队"];
    for (const [j, team] of teams.entries())
      await browserExpect(
        board.getByLabel(new RegExp(team + "，已胜 " + wins[j] + " 局，需胜 2 局"))
      ).toBeVisible({ timeout: 20_000 });
  }
}
async function expectDuelLayout(page: Page) {
  const court = page.getByRole("region", { name: "双队赛场" });
  const left = court.getByRole("region", { name: "Red作答" });
  const right = court.getByRole("region", { name: "Blue作答" });
  const score = court.getByRole("group", { name: "本局比分" });
  await browserExpect(left).toBeVisible();
  await browserExpect(right).toBeVisible();
  await browserExpect(score).toBeVisible();
  const [a, b, center] = await Promise.all([
    left.boundingBox(),
    right.boundingBox(),
    score.boundingBox(),
  ]);
  if (!a || !b || !center) throw Error("Duel layout geometry unavailable");
  browserExpect(a.x + a.width).toBeLessThanOrEqual(b.x + 1);
  browserExpect(Math.abs(a.y - b.y)).toBeLessThanOrEqual(1);
  browserExpect(center.x + center.width / 2).toBeGreaterThan(a.x);
  browserExpect(center.x + center.width / 2).toBeLessThan(b.x + b.width);
  if (process.env.CEE_DUEL_LAYOUT_CAPTURE)
    await court.screenshot({ path: process.env.CEE_DUEL_LAYOUT_CAPTURE });
}
const sweep = process.env.CEE_BO3_SWEEP === "1";
run(
  sweep
    ? "BO3: 2:0 final in two games"
    : "BO3: same private room, 1:0 -> 1:1 -> 2:1; actual host, two seats and designated capture",
  async () => {
    const f = await startCEEPrivateMatchBrowserFixture({
      maxAttempts: 1,
      durable: true,
      timeLimit: 8,
      pauseOnDisconnect: true,
      captureActor: true,
      captureArmed: false,
      answers: [1, 1, 1, 1, 1, 1],
    });
    try {
      const b = await chromium.launch({ channel: "chrome", headless: true });
      try {
        const [host, red, blue, cast] = await Promise.all([
          visit(b, f.origin, f.cookies.owner, f.urls.owner),
          visit(b, f.origin, f.cookies.red, f.urls.player),
          visit(b, f.origin, f.cookies.blue, f.urls.player),
          visit(b, f.origin, f.cookies.capture!, f.urls.capture),
        ]);
        const owner = host.page,
          rules = owner.getByRole("region", { name: "双队计分规则" });
        const best = rules.getByRole("combobox", { name: "系列赛赛制" });
        await best.click();
        await owner.getByRole("option", { name: /BO3/ }).click();
        await rules.getByLabel("赛点门槛").fill("1");
        await rules.getByRole("button", { name: "保存比赛规则" }).click();
        await browserExpect(rules.getByText("比赛规则已保存。", { exact: true })).toBeVisible();
        await expectDuelLayout(cast.page);
        const start = owner.getByRole("button", { name: "开始本题", exact: true }),
          next = owner.getByRole("button", { name: "开始下一小局", exact: true });
        for (const [i, winner] of (sweep
          ? [red.page, red.page]
          : [red.page, blue.page, red.page]
        ).entries()) {
          if (i > 0) {
            await browserExpect(next).toBeEnabled();
            await next.click();
          }
          for (let q = 0; q < 2; q++) {
            await browserExpect(start).toBeEnabled({ timeout: 18000 });
            await start.click();
            await browserExpect(best).toBeDisabled();
            await hit(winner);
            console.log("BO child", i + 1, "question", q + 1, "accepted");
          }
          await expectScores([owner, red.page, blue.page, cast.page], cast.page, sweep, i);
        }
        await browserExpect(start).toBeDisabled();
        await browserExpect(next).not.toBeVisible();
      } finally {
        await b.close();
      }
    } finally {
      await f.close();
    }
  },
  150000
);
