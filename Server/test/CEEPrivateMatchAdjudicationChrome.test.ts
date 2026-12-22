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
  await page.goto(new URL(path, origin).toString());
  return { context, page };
}

async function guess(page: Page, label: string) {
  await page.getByRole("textbox", { name: /搜索角色/ }).fill(label);
  await page.getByRole("button", { name: "搜角色", exact: true }).click();
  await page.getByRole("button", { name: `提交 ${label}`, exact: true }).click();
}

type ActionBody = { operationId: string; roundId: string; expectedRevision: number };
type Authority = {
  roundId: string;
  revision: number;
  bpResetEpoch: number;
  canReset: boolean;
  canReveal: boolean;
};
type Receipt = {
  kind: string;
  operationId: string;
  roundId: string;
  revision: number;
  bpResetEpoch: number;
};

run(
  "Chrome owner checks a committed BP reset after losing its reply and then deliberately publishes the answer",
  async () => {
    const fixture = await startCEEPrivateMatchBrowserFixture({ durable: true, maxAttempts: 1 });
    try {
      const browser = await chromium.launch({ channel: "chrome", headless: true });
      try {
        const { origin, cookies, matchId, roomId, urls } = fixture;
        const owner = await visit(browser, origin, cookies.owner, urls.owner);
        const red = await visit(browser, origin, cookies.red, urls.player);
        const blue = await visit(browser, origin, cookies.blue, urls.player);
        const outsider = await visit(browser, origin, cookies.outsider, urls.player);
        const observer = await visit(browser, origin, cookies.owner, urls.broadcast);
        const api = new URL(`/api/cee/private-matches/${matchId}`, origin).toString();
        const readAuthority = async () => {
          const response = await owner.page.request.get(`${api}/adjudication`);
          expect(response.status()).toBe(200);
          return response.json() as Promise<Authority>;
        };
        const readPreview = async () => {
          const response = await owner.page.request.get(`${api}/broadcast-readout`);
          expect(response.status()).toBe(200);
          return response.json();
        };
        const post = (actor: Page, action: string, data: ActionBody) =>
          actor.request.post(`${api}/${action}`, { headers: { origin }, data });
        const actionAt = (cursor: Authority): ActionBody => ({
          roundId: cursor.roundId,
          expectedRevision: cursor.revision,
          operationId: crypto.randomUUID(),
        });

        expect((await outsider.page.request.get(`${api}/adjudication`)).status()).toBe(404);
        expect((await red.page.request.get(`${api}/broadcast-readout`)).status()).toBe(404);
        const start = owner.page.getByRole("button", { name: "开始本题" });
        const panel = owner.page.getByRole("region", { name: "赛事裁决" });
        const reset = panel.getByRole("button", { name: "重置作品 BP" });
        const reveal = panel.getByRole("button", { name: "发布本题答案" });
        const check = panel.getByRole("button", { name: /核对.*原操作/ });
        await start.click();
        await browserExpect(red.page.getByRole("textbox", { name: "搜索角色" })).toBeEnabled();
        const active = await readAuthority();
        expect(active).toMatchObject({ bpResetEpoch: 0, canReset: false, canReveal: false });
        const activeAction = actionAt(active);
        expect((await post(owner.page, "bp-reset", activeAction)).status()).toBe(404);
        expect((await post(owner.page, "broadcast-release", activeAction)).status()).toBe(404);
        await browserExpect(reset.and(owner.page.locator("button:enabled"))).toHaveCount(0);
        await browserExpect(reveal.and(owner.page.locator("button:enabled"))).toHaveCount(0);

        await guess(red.page, "Character 2");
        await browserExpect(observer.page.getByText("角色2", { exact: true })).toBeVisible();
        await guess(blue.page, "Character 1");
        await browserExpect(reset).toBeEnabled();
        expect((await readPreview()).releasedQuestion).toBeUndefined();
        const before = await readAuthority();
        expect(before).toMatchObject({ bpResetEpoch: 0, canReset: true, canReveal: true });
        expect((await post(blue.page, "broadcast-release", actionAt(before))).status()).toBe(404);

        const resetRequests: ActionBody[] = [];
        const receiptReads: string[] = [];
        owner.page.on("request", (request) => {
          if (
            request.method() === "GET" &&
            request.url().startsWith(`${api}/adjudication/receipts/`)
          )
            receiptReads.push(request.url());
        });
        let firstReceipt: Receipt | undefined;
        let rejectedStatus: number | undefined;
        await owner.page.route(`${api}/bp-reset`, async (route) => {
          resetRequests.push(route.request().postDataJSON() as ActionBody);
          if (resetRequests.length > 1) {
            await route.continue();
            return;
          }
          // Real HTTP commit in the local server; intentionally withhold only the browser reply.
          const reply = await route.fetch();
          if (reply.status() === 200) firstReceipt = await reply.json();
          else rejectedStatus = reply.status();
          await route.abort("failed");
        });
        await reset.click();
        await browserExpect
          .poll(() => firstReceipt ?? rejectedStatus)
          .toMatchObject({ kind: "bp-reset", bpResetEpoch: 1 });
        await browserExpect(panel.getByText(/操作结果尚未确认/)).toBeVisible();
        const afterCommit = await readAuthority();
        expect(afterCommit).toMatchObject({ roundId: before.roundId, bpResetEpoch: 1 });
        expect(resetRequests).toHaveLength(1);

        await owner.page.reload();
        await browserExpect(check).toBeVisible();
        await browserExpect(start).toBeDisabled();
        expect(resetRequests).toHaveLength(1);
        await check.click();
        await browserExpect(panel.getByText(/本题裁决已确认|作品 BP 已重置/)).toBeVisible();
        expect(await readAuthority()).toEqual(afterCommit);
        if (!firstReceipt) throw new Error("Expected committed reset receipt");
        expect(resetRequests).toEqual([
          {
            operationId: firstReceipt.operationId,
            roundId: firstReceipt.roundId,
            expectedRevision: before.revision,
          },
        ]);
        expect(receiptReads).toEqual([`${api}/adjudication/receipts/${firstReceipt.operationId}`]);
        expect((await readPreview()).releasedQuestion).toBeUndefined();

        await browserExpect(reveal).toBeEnabled();
        await reveal.click();
        await browserExpect(observer.page.getByText(/答案.*角色1/)).toBeVisible();
        const published = await readPreview();
        expect(published.scores.map(({ score }: { score: number }) => score)).toEqual([0, 3]);
        expect((await owner.page.request.get(api)).status()).toBe(200);
        expect(await (await owner.page.request.get(api)).json()).toMatchObject({ matchId, roomId });
        await start.click();
        await browserExpect(red.page.getByRole("textbox", { name: "搜索角色" })).toBeEnabled();
        await browserExpect(observer.page.getByText(/答案.*角色1/)).not.toBeVisible();
        expect((await readPreview()).releasedQuestion).toBeUndefined();
        await guess(red.page, "Character 3");
        await browserExpect(observer.page.getByText("角色3", { exact: true })).toBeVisible();
      } finally {
        await browser.close();
      }
    } finally {
      await fixture.close();
    }
  },
  45_000
);
