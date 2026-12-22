import { expect, test } from "bun:test";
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
  let roundId: string | undefined;
  page.on("websocket", (socket) => {
    if (!socket.url().endsWith("/socket")) return;
    socket.on("framereceived", ({ payload }) => {
      const frame = JSON.parse(String(payload)) as { state?: { roundId?: unknown } };
      if (typeof frame.state?.roundId === "string") roundId = frame.state.roundId;
    });
  });
  await page.goto(new URL(path, origin).toString());
  return { context, page, currentRoundId: () => roundId };
}

async function guess(page: Page, label: string) {
  await page.getByRole("combobox", { name: /搜索角色/ }).fill(label);
  await page
    .getByRole("option")
    .filter({ has: page.getByText(label, { exact: true }) })
    .click();
}

for (const mode of ["solo", "teams"] as const) {
  run(
    `Chrome rejoins the same durable ${mode} qualifier after two SQLite writer replacements`,
    async () => {
      const fixture = await startCEEPrivateMatchBrowserFixture({
        durable: true,
        qualification: mode,
        qualifierQuestions: 1,
        matchPoint: 3,
        maxAttempts: 1,
      });
      try {
        const browser = await chromium.launch({ channel: "chrome", headless: true });
        try {
          const { origin, cookies, matchId, urls, roomId } = fixture;
          if (!cookies.green) throw new Error("Missing synthetic third account");
          const greenCookie = cookies.green;
          const api = new URL(`/api/cee/private-matches/${matchId}`, origin).toString();
          const joinRoles = async () => ({
            owner: await visit(browser, origin, cookies.owner, urls.owner),
            red: await visit(browser, origin, cookies.red, urls.player),
            blue: await visit(browser, origin, cookies.blue, urls.player),
            green: await visit(browser, origin, greenCookie, urls.player),
          });
          let roles = await joinRoles();
          const observer = await visit(browser, origin, cookies.owner, urls.broadcast);
          const outsider = await visit(browser, origin, cookies.outsider, urls.player);
          const start = () => roles.owner.page.getByRole("button", { name: "开始本题" });
          const board = (page = roles.owner.page) =>
            page.getByRole("region", { name: "晋级赛积分榜" });
          const input = (page: Page) => page.getByRole("combobox", { name: "搜索角色" });
          const replaceAndRejoin = async () => {
            for (const { context } of Object.values(roles)) await context.close();
            await fixture.restartDurableQualifier();
            roles = await joinRoles();
            await observer.page.reload();
          };
          const privateRead = async () => {
            expect((await outsider.page.request.get(`${api}/capture-readout`)).status()).toBe(404);
            expect((await roles.blue.page.request.get(`${api}/capture-readout`)).status()).toBe(
              404
            );
            expect((await roles.green.page.request.get(`${api}/broadcast-readout`)).status()).toBe(
              404
            );
            const owned = await roles.owner.page.request.get(api);
            expect(owned.status()).toBe(200);
            expect(await owned.json()).toMatchObject({ matchId, roomId });
          };

          await privateRead();
          await browserExpect(board().getByText("预选赛", { exact: true })).toBeVisible();
          await browserExpect(board().getByRole("listitem")).toHaveCount(3);
          await start().click();
          await guess(roles.red.page, "Character 1");
          await guess(roles.blue.page, "Character 2");
          await guess(roles.green.page, "Character 3");
          await browserExpect(board().getByText("晋级加赛", { exact: true })).toBeVisible();
          await start().click();
          await guess(roles.blue.page, "Character 1");
          await browserExpect(roles.blue.page.getByText(/已猜\s*1\s*次/)).toBeVisible();
          await browserExpect(input(roles.green.page)).toBeEnabled();
          await browserExpect(observer.page.getByText(/答案.*角色1/)).not.toBeVisible();
          const tiedRoundId = roles.blue.currentRoundId();
          expect(tiedRoundId).toBeTruthy();
          await replaceAndRejoin();

          await browserExpect(board().getByText("晋级加赛", { exact: true })).toBeVisible();
          await browserExpect(board().getByText("0 分", { exact: true })).toHaveCount(2);
          await browserExpect(roles.blue.page.getByText(/第\s*2\s*题/)).toBeVisible();
          expect(roles.blue.currentRoundId()).toBe(tiedRoundId);
          expect(
            await (
              await roles.blue.page.request.get(`${origin}/api/cee/private-matches/${matchId}`)
            ).json()
          ).toMatchObject({ seatId: "blue-seat", role: "player" });
          await browserExpect(roles.blue.page.getByText(/已猜\s*1\s*次/)).toBeVisible();
          await browserExpect(
            roles.blue.page
              .getByRole("region", { name: "我的猜测" })
              .getByText("角色1", { exact: true })
          ).toBeVisible();
          await browserExpect(input(roles.blue.page)).not.toBeVisible();
          await browserExpect(input(roles.green.page)).toBeEnabled();
          await privateRead();

          await guess(roles.green.page, "Character 4");
          await browserExpect(board().getByText("决赛", { exact: true })).toBeVisible();
          await browserExpect(board().getByText("0 分", { exact: true })).toHaveCount(2);
          await replaceAndRejoin();

          await browserExpect(board().getByText("决赛", { exact: true })).toBeVisible();
          await browserExpect(board().getByRole("listitem")).toHaveCount(2);
          const official = await roles.owner.page.request.get(`${api}/competition-config`);
          expect(official.status()).toBe(200);
          expect(await official.json()).toMatchObject({
            editable: false,
            fixedForRecovery: true,
            config: {
              mode: mode === "solo" ? "individualQualifier" : "teamQualifier",
              qualifierQuestions: 1,
              matchPoint: 3,
            },
          });
          await browserExpect(
            roles.owner.page.getByText("固定赛制", { exact: true })
          ).toBeVisible();
          await browserExpect(board().getByText("0 分", { exact: true })).toHaveCount(2);
          await browserExpect(
            roles.green.page.getByText("已淘汰，仅可查看赛事进度。", { exact: true })
          ).toBeVisible();
          await browserExpect(input(roles.green.page)).not.toBeVisible();
          await privateRead();
          await start().click();
          await guess(roles.red.page, "Character 1");
          await guess(roles.blue.page, "Character 1");
          await browserExpect(board().getByText("3 分", { exact: true })).toHaveCount(2);
          await browserExpect(board().getByText("可争冠", { exact: true })).toHaveCount(2);
          await start().click();
          await browserExpect(input(roles.green.page)).not.toBeVisible();
          await guess(roles.red.page, "Character 2");
          await guess(roles.blue.page, "Character 1");
          await browserExpect(board().getByText("比赛结束", { exact: true })).toBeVisible();
          await browserExpect(board().getByText("参赛方 2获胜", { exact: true })).toBeVisible();
        } finally {
          await browser.close();
        }
      } finally {
        await fixture.close();
      }
    },
    50_000
  );
}
