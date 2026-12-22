/** Actual Chrome validation against a fresh, synthetic four-team preview only. */
import { chromium } from "playwright";
import { expect } from "@playwright/test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
  throw Error("Fresh loopback preview required");
const artifacts = await mkdtemp(join(tmpdir(), "cee-bracket-browser-"));
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    locale: "zh-CN",
    timezoneId: "UTC",
    reducedMotion: "reduce",
    serviceWorkers: "block",
  });
  await context.route("**/*", (r) => {
    const u = new URL(r.request().url());
    return u.origin === site.origin || u.protocol === "data:" || u.protocol === "blob:"
      ? r.continue()
      : r.abort();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  await page.goto(new URL("/__cee-preview/", site).href);
  await page.locator('form button[value="owner"]').click();
  await expect(page).toHaveURL(site.href);
  const base = site.origin + "/api/cee/tournament-events";
  const list = (await (await page.request.get(base)).json()) as {
    events: { eventId: string; role: string }[];
  };
  let id = "";
  for (const e of list.events.filter((v) => v.role === "owner")) {
    const detail = (await (await page.request.get(base + "/" + e.eventId)).json()) as {
      teams: unknown[];
    };
    if (detail.teams.length === 4) {
      id = e.eventId;
      break;
    }
  }
  if (!id) throw Error("Requires isolated four-team preview");
  await page.goto(site.origin + "/cee/tournament/events/" + id);
  const setup = page.getByRole("region", { name: "赛事阶段设置" });
  await expect(setup).toBeVisible();
  await setup.getByLabel("普通对局 BO").selectOption("1");
  await setup.getByLabel("总决赛 BO").selectOption("5");
  await setup.getByLabel(/败者组冠军赢下总决赛/).setChecked(true);
  await setup.getByRole("button", { name: "生成双败对阵表" }).click();
  const upper = page.getByRole("region", { name: "胜者组", exact: true }),
    lower = page.getByRole("region", { name: "败者组", exact: true }),
    final = page.getByRole("region", { name: "总决赛", exact: true });
  await expect(upper.getByRole("article")).toHaveCount(3);
  await expect(lower.getByRole("article")).toHaveCount(2);
  await expect(final.getByRole("article")).toHaveCount(2);
  await expect(upper.locator("svg path")).toHaveCount(2);
  const first = upper.getByRole("article", { name: /胜者组第 1 轮 · 1 场/ });
  const next = upper.getByRole("article", { name: /胜者组第 2 轮/ });
  const left = await first.boundingBox(),
    right = await next.boundingBox();
  if (!left || !right || left.x + left.width >= right.x)
    throw Error("Bracket rounds are not laid out horizontally");
  await upper.screenshot({ path: join(artifacts, "01-upper-bracket.png") });
  await lower.screenshot({ path: join(artifacts, "01-lower-bracket.png") });
  await final.screenshot({ path: join(artifacts, "01-grand-final.png") });
  await first.getByRole("button", { name: "安排对局" }).click();
  await expect(page.getByRole("heading", { name: "安排对阵 U1-0" })).toBeVisible();
  await page.getByRole("button", { name: "创建正式对局" }).click();
  await expect(first.getByText("已安排", { exact: true })).toBeVisible();
  await expect(first.getByRole("link", { name: "管理对局" })).toBeVisible();
  await upper.screenshot({ path: join(artifacts, "02-bracket-linked-room.png") });
  await first.getByRole("link", { name: "管理对局" }).click();
  const rules = page.getByRole("region", { name: "双队计分规则" });
  await expect(rules.getByRole("combobox", { name: "系列赛赛制" })).toBeDisabled();
  await expect(rules.getByText(/本场 BO 根据赛事对阵阶段锁定/)).toBeVisible();
  await expect(rules.getByLabel("赛点门槛")).toBeEnabled();
  await rules.screenshot({ path: join(artifacts, "03-fixed-bo-room.png") });
  console.log(
    JSON.stringify({ result: "pass", artifactDirectory: artifacts, chrome: browser.version() })
  );
} finally {
  await browser.close();
}
