import { expect, test } from "bun:test";
import { expect as browserExpect } from "@playwright/test";
import { chromium, type Browser, type Page } from "playwright";
import { startCEEEnrollmentBrowserFixture } from "./support/CEEEnrollmentBrowserFixture";

const run = process.env.CEE_CHROME_ACCEPTANCE === "1" ? test : test.skip;

async function visit(browser: Browser, origin: string, cookieHeader: string, path: string) {
  const context = await browser.newContext({ timezoneId: "UTC" });
  await context.addCookies(
    cookieHeader.split(";").map((part) => {
      const token = part.trim();
      const i = token.indexOf("=");
      if (i < 1) throw new Error("Invalid synthetic login cookie");
      return { name: token.slice(0, i), value: token.slice(i + 1), url: origin };
    })
  );
  const page = await context.newPage();
  page.setDefaultTimeout(5_000);
  page.on("pageerror", (error) => console.error("Enrollment fixture page error:", error.message));
  await page.goto(new URL(path, origin).toString());
  return page;
}

function nativeEntry(
  page: Page,
  matchId: string
): Promise<{ operation?: string; state?: unknown } | null> {
  return page.evaluate(
    (id) =>
      new Promise((resolve) => {
        const url = new URL(`/api/cee/private-matches/${id}/socket`, location.href);
        url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
        const socket = new WebSocket(url);
        const finish = (value: { operation?: string; state?: unknown } | null) => {
          clearTimeout(timer);
          resolve(value);
          socket.close();
        };
        const timer = setTimeout(() => finish(null), 2_500);
        socket.onmessage = (event) => {
          try {
            finish(JSON.parse(String(event.data)));
          } catch {
            finish(null);
          }
        };
        socket.onerror = () => finish(null);
        socket.onclose = () => finish(null);
      }),
    matchId
  );
}

type Application = {
  applicationId: string;
  label: string;
  status: string;
  seatId?: string;
  teamId?: string;
};
type Roster = {
  title: string;
  matchId: string;
  revision: number;
  sealed: boolean;
  applications: Application[];
};

run(
  "Chrome organizer creates, applicants remain private, and one concurrent approval wins the last real seat",
  async () => {
    const fixture = await startCEEEnrollmentBrowserFixture();
    try {
      const browser = await chromium.launch({ channel: "chrome", headless: true });
      try {
        const { origin, cookies, reads } = fixture;
        const path = "/private-tools/cee/matches";
        const owner = await visit(browser, origin, cookies.owner, `${path}/new`);
        const outsider = await visit(browser, origin, cookies.outsider, `${path}/new`);
        const rootApi = `${origin}/api/cee/organizer-matches`;
        const startAt = Date.now() + 3_600_000;
        const endAt = startAt + 7_200_000;
        const title = "Synthetic local duel";
        const post = (page: Page, url: string, data: object) =>
          page.request.post(url, { headers: { origin }, data });
        expect(
          (
            await post(outsider, rootApi, {
              title,
              startAt,
              endAt,
              timeZone: "UTC",
              seatLimit: 2,
              mode: "duel",
            })
          ).status()
        ).toBe(404);
        await owner.getByLabel("赛事名称").fill(title);
        await owner.getByLabel("开始时间").fill(new Date(startAt).toISOString().slice(0, 16));
        await owner.getByLabel("结束时间").fill(new Date(endAt).toISOString().slice(0, 16));
        await owner.getByLabel("选手人数上限").fill("2");
        await owner.getByRole("button", { name: "创建比赛", exact: true }).click();
        const manage = owner.getByRole("link", { name: "管理报名" });
        await browserExpect(manage).toBeVisible();
        const href = await manage.getAttribute("href");
        const matchId = href?.match(/\/matches\/([\w-]+)\/enrollment$/)?.[1];
        if (!matchId) throw new Error("No private match link after creation");
        await manage.click();
        const appApi = `${rootApi}/${matchId}`;
        const game = `${origin}/api/cee/private-matches/${matchId}`;
        const applyPath = `${path}/${matchId}/apply`;
        const ownerList = async () => {
          const r = await owner.request.get(`${appApi}/applications`);
          expect(r.status()).toBe(200);
          return r.json() as Promise<Roster>;
        };
        const mine = async (p: Page) => {
          const r = await p.request.get(`${appApi}/application`);
          expect(r.status()).toBe(200);
          return r.json() as Promise<{ sealed: boolean; application: Application | null }>;
        };

        const red = await visit(browser, origin, cookies.red, applyPath);
        const blue = await visit(browser, origin, cookies.blue, applyPath);
        const rival = await visit(browser, origin, cookies.rival, applyPath);
        const attemptsBefore = reads.runtime;
        expect((await red.request.get(game)).status()).toBe(404);
        expect((await red.request.get(`${appApi}/applications`)).status()).toBe(404);
        expect(await nativeEntry(red, matchId)).toBeNull();
        expect(reads.runtime).toBe(attemptsBefore);
        expect((await mine(red)).application).toBeNull();
        const apply = async (page: Page, label: string) => {
          await page.getByLabel("参赛显示名").fill(label);
          await page.getByRole("button", { name: "提交报名", exact: true }).click();
          await browserExpect(page.getByText("待审核", { exact: true })).toBeVisible();
        };
        await Promise.all([
          apply(red, "Red application"),
          apply(blue, "Blue application"),
          apply(rival, "Rival application"),
        ]);
        const firstRed = (await mine(red)).application!;
        const blueRequest = (await mine(blue)).application!;
        const rivalRequest = (await mine(rival)).application!;
        expect(firstRed.applicationId).not.toBe(blueRequest.applicationId);
        expect(firstRed.applicationId).not.toBe(rivalRequest.applicationId);
        const duplicate = await post(red, `${appApi}/applications`, { label: "Red tries again" });
        expect(duplicate.status()).toBe(200);
        expect((await duplicate.json()).application).toEqual(firstRed);
        const ownOnly = await (await outsider.request.get(`${appApi}/application`)).json();
        expect(ownOnly.application).toBeNull();
        expect(ownOnly.applications).toBeUndefined();
        expect(ownOnly.roomId).toBeUndefined();
        expect(ownOnly.ownerUserId).toBeUndefined();

        const refreshList = owner.getByRole("button", { name: "刷新名单" });
        await refreshList.click();
        const redRow = owner.getByRole("listitem", { name: "Red application" });
        await redRow.getByRole("combobox", { name: "分配队伍" }).click();
        await owner.getByRole("option", { name: "第 1 队" }).click();
        await redRow.getByRole("button", { name: "批准", exact: true }).click();
        await browserExpect(redRow.getByText("已批准", { exact: true })).toBeVisible();
        await red.getByRole("button", { name: "刷新状态" }).click();
        await browserExpect(
          red.getByText("主办方锁定名单后可进场。", { exact: true })
        ).toBeVisible();
        const approved = (await mine(red)).application!;
        const redSeat = approved.seatId;
        if (typeof redSeat !== "string") throw new Error("Missing approved seat ID");
        expect(approved).toMatchObject({
          applicationId: firstRed.applicationId,
          status: "approved",
          teamId: "team-1",
          seatId: redSeat,
        });
        const approvedRetry = await post(red, `${appApi}/applications`, {
          label: "Still same account",
        });
        expect(approvedRetry.status()).toBe(200);
        expect((await approvedRetry.json()).application).toEqual(approved);
        expect((await red.request.get(game)).status()).toBe(404); // Approval does not bypass roster sealing.
        expect(await nativeEntry(red, matchId)).toBeNull();
        expect(
          (
            await post(rival, `${appApi}/applications`, {
              label: "Red application",
              seatId: redSeat,
            })
          ).status()
        ).toBe(404);
        const preRace = await ownerList();
        const review = (page: Page, applicationId: string) =>
          post(page, `${appApi}/applications/review`, {
            applicationId,
            expectedRevision: preRace.revision,
            decision: "approve",
            teamId: "team-2",
          });
        expect((await review(blue, blueRequest.applicationId)).status()).toBe(404);
        const contenders = await Promise.all([
          review(owner, blueRequest.applicationId),
          review(owner, rivalRequest.applicationId),
        ]);
        expect(contenders.filter((r) => r.ok())).toHaveLength(1);
        expect(contenders.filter((r) => r.status() === 404 || r.status() === 409)).toHaveLength(1);
        const winner = contenders[0]!.ok() ? blue : rival;
        const loser = contenders[0]!.ok() ? rival : blue;
        const winnerOwn = (await mine(winner)).application!;
        const winnerSeat = winnerOwn.seatId;
        if (typeof winnerSeat !== "string") throw new Error("Missing winning seat ID");
        expect(winnerOwn).toMatchObject({
          status: "approved",
          teamId: "team-2",
          seatId: winnerSeat,
        });
        expect(winnerSeat).not.toBe(redSeat);
        expect(
          (await ownerList()).applications.filter((a) => a.status === "approved")
        ).toHaveLength(2);

        await refreshList.click();
        const seal = owner.getByRole("button", { name: "锁定名单" });
        await browserExpect(seal).toBeEnabled();
        await seal.click();
        await browserExpect(owner.getByText("名单已锁定", { exact: true })).toBeVisible();
        expect((await ownerList()).sealed).toBe(true);

        const beforeDenied = reads.runtime;
        for (const rejected of [loser, outsider]) {
          expect((await rejected.request.get(game)).status()).toBe(404);
          expect(await nativeEntry(rejected, matchId)).toBeNull();
        }
        expect(reads.runtime).toBe(beforeDenied);
        await red.getByRole("button", { name: "刷新状态" }).click();
        await browserExpect(red.getByRole("link", { name: "进入比赛" })).toBeVisible();
        expect(await (await red.request.get(game)).json()).toMatchObject({
          matchId,
          role: "player",
          seatId: redSeat,
          teamId: "team-1",
        });
        expect(await nativeEntry(red, matchId)).toMatchObject({
          operation: "entry",
          state: { seatId: redSeat, teamId: "team-1" },
        });
        expect(await nativeEntry(winner, matchId)).toMatchObject({
          operation: "entry",
          state: { seatId: winnerSeat, teamId: "team-2" },
        });
        await red.getByRole("link", { name: "进入比赛" }).click();
        await browserExpect(red.getByText("参赛选手", { exact: true })).toBeVisible();
        expect(await (await red.request.get(game)).json()).toMatchObject({
          seatId: redSeat,
          teamId: "team-1",
        });
        await red.context().close();
        const rejoined = await visit(browser, origin, cookies.red, `${path}/${matchId}/player`);
        await browserExpect(rejoined.getByText("参赛选手", { exact: true })).toBeVisible();
        expect(await (await rejoined.request.get(game)).json()).toMatchObject({
          seatId: redSeat,
          teamId: "team-1",
        });
      } finally {
        await browser.close();
      }
    } finally {
      await fixture.close();
    }
  },
  55_000
);
