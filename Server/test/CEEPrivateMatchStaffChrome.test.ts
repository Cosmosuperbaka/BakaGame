import { expect, test } from "bun:test";
import { expect as browserExpect } from "@playwright/test";
import { chromium, type Browser, type Page } from "playwright";
import { startCEEEnrollmentBrowserFixture } from "./support/CEEEnrollmentBrowserFixture";

const run = process.env.CEE_CHROME_ACCEPTANCE === "1" ? test : test.skip;
const observedSockets = new WeakMap<Page, string[]>();
type Wire = {
  operation: string;
  state?: { role?: string; roundId?: string; seatId?: string; pause?: unknown };
};
type TestWindow = Window & { staffSocket?: WebSocket; staffFrames?: Wire[] };

async function visit(browser: Browser, origin: string, header: string, path: string) {
  const context = await browser.newContext({ timezoneId: "UTC" });
  await context.addCookies(
    header.split(";").map((item) => {
      const part = item.trim();
      const i = part.indexOf("=");
      if (i < 1) throw new Error("Malformed test cookie");
      return { name: part.slice(0, i), value: part.slice(i + 1), url: origin };
    })
  );
  const page = await context.newPage();
  page.setDefaultTimeout(5_000);
  page.on("pageerror", (e) => console.error("Staff fixture browser error:", e.message));
  const seen: string[] = [];
  observedSockets.set(page, seen);
  page.on("websocket", (socket) => {
    const pathname = new URL(socket.url()).pathname;
    if (pathname.startsWith("/api/cee/private-matches/")) seen.push(pathname);
  });
  await page.goto(new URL(path, origin).toString());
  return page;
}

async function connectStaff(page: Page, matchId: string, lane = "socket"): Promise<Wire | null> {
  return page.evaluate(
    ({ id, lane }) =>
      new Promise<Wire | null>((resolve) => {
        const target = window as TestWindow;
        target.staffSocket?.close();
        target.staffFrames = [];
        const url = new URL(`/api/cee/private-matches/${id}/${lane}`, location.href);
        url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
        const socket = new WebSocket(url);
        target.staffSocket = socket;
        const finish = (value: Wire | null) => {
          clearTimeout(timer);
          resolve(value);
        };
        const timer = setTimeout(() => finish(null), 2_500);
        let initial = true;
        socket.onmessage = (event) => {
          const frame = JSON.parse(String(event.data)) as Wire;
          if (initial) {
            initial = false;
            finish(frame);
          } else target.staffFrames?.push(frame);
        };
        socket.onclose = () => finish(null);
        socket.onerror = () => finish(null);
      }),
    { id: matchId, lane }
  );
}

async function sendStaff(page: Page, payload: object): Promise<Wire | null> {
  return page.evaluate(async (payload) => {
    const target = window as TestWindow;
    target.staffSocket?.send(JSON.stringify(payload));
    const expiry = Date.now() + 2_500;
    while (!target.staffFrames?.length && Date.now() < expiry)
      await new Promise((resolve) => setTimeout(resolve, 15));
    return target.staffFrames?.shift() ?? null;
  }, payload);
}
async function closeStaff(page: Page) {
  await page.evaluate(() => (window as TestWindow).staffSocket?.close());
}

run(
  "Chrome staff approved by the organizer receive narrow rights and optional capture retains the pause",
  async () => {
    const fixture = await startCEEEnrollmentBrowserFixture({ staff: true });
    try {
      const browser = await chromium.launch({ channel: "chrome", headless: true });
      try {
        const { origin, cookies, reads } = fixture;
        if (!cookies.referee || !cookies.revoked || !cookies.camera)
          throw new Error("Missing test staff accounts");
        const tools = "/private-tools/cee/matches";
        const owner = await visit(browser, origin, cookies.owner, `${tools}/new`);
        const begin = Date.now() + 3_600_000;
        const end = begin + 7_200_000;
        await owner.getByLabel("赛事名称").fill("Staff permissions fixture");
        await owner.getByLabel("开始时间").fill(new Date(begin).toISOString().slice(0, 16));
        await owner.getByLabel("结束时间").fill(new Date(end).toISOString().slice(0, 16));
        await owner.getByLabel("选手人数上限").fill("2");
        await owner.getByRole("button", { name: "创建比赛", exact: true }).click();
        const manage = owner.getByRole("link", { name: "管理报名" });
        await browserExpect(manage).toBeVisible();
        const matchId = (await manage.getAttribute("href"))?.match(
          /\/matches\/([\w-]+)\/enrollment$/
        )?.[1];
        if (!matchId) throw new Error("No synthetic match ID");
        await manage.click();
        const appApi = `${origin}/api/cee/organizer-matches/${matchId}`;
        const game = `${origin}/api/cee/private-matches/${matchId}`;
        const applyPath = `${tools}/${matchId}/apply`;
        const red = await visit(browser, origin, cookies.red, applyPath);
        const blue = await visit(browser, origin, cookies.blue, applyPath);
        const referee = await visit(browser, origin, cookies.referee, applyPath);
        const revoked = await visit(browser, origin, cookies.revoked, applyPath);
        const camera = await visit(browser, origin, cookies.camera, applyPath);
        const outsider = await visit(browser, origin, cookies.outsider, applyPath);
        const apply = async (page: Page, label: string, role?: "裁判" | "主播") => {
          if (role) {
            await page
              .getByRole("combobox", { name: /报名身份|申请身份|申请职务|角色|参赛身份/ })
              .click();
            await page.getByRole("option", { name: role, exact: true }).click();
          }
          await page.getByLabel(role ? "职务显示名" : "参赛显示名").fill(label);
          await page.getByRole("button", { name: "提交报名", exact: true }).click();
          await browserExpect(
            page.getByText(role ? "待任命" : "待审核", { exact: true })
          ).toBeVisible();
        };
        await Promise.all([
          apply(red, "Red entrant"),
          apply(blue, "Blue entrant"),
          apply(referee, "Active referee", "裁判"),
          apply(revoked, "Revoked referee", "裁判"),
          apply(camera, "Designated source", "主播"),
        ]);
        const mine = async (page: Page) => (await page.request.get(`${appApi}/application`)).json();
        const refresh = owner.getByRole("button", { name: "刷新名单" });
        await refresh.click();
        const row = (label: string) => owner.getByRole("listitem", { name: label });
        const approve = async (label: string, team?: string) => {
          const target = row(label);
          if (team) {
            await target.getByRole("combobox", { name: "分配队伍" }).click();
            await owner.getByRole("option", { name: team }).click();
          }
          await target.getByRole("button", { name: team ? "批准" : "任命", exact: true }).click();
          await browserExpect(
            target.getByText(
              team ? "已批准" : label === "Designated source" ? "主播资格已审核" : "已任命",
              { exact: true }
            )
          ).toBeVisible();
        };
        await approve("Red entrant", "第 1 队");
        await approve("Blue entrant", "第 2 队");
        await approve("Active referee");
        await approve("Revoked referee");
        await approve("Designated source");

        expect((await mine(referee)).application).toMatchObject({
          status: "approved",
          requestedRole: "referee",
        });
        expect((await mine(camera)).application).toMatchObject({
          status: "approved",
          requestedRole: "capture",
        });
        expect((await mine(camera)).application.seatId).toBeUndefined();
        expect((await mine(referee)).application.seatId).toBeUndefined();
        const neverApproved = reads.runtime;
        expect(await connectStaff(referee, matchId)).toBeNull();
        expect(reads.runtime).toBe(neverApproved); // Still unsealed.
        await row("Revoked referee")
          .getByRole("button", { name: /撤销|撤回/ })
          .click();
        await browserExpect(row("Revoked referee").getByText(/已撤销|未获批准/)).toBeVisible();
        await owner.getByRole("button", { name: "锁定名单" }).click();
        await browserExpect(owner.getByText("名单已锁定", { exact: true })).toBeVisible();

        const freshRevoked = await visit(browser, origin, cookies.revoked, applyPath);
        const beforeDenials = reads.runtime;
        expect((await freshRevoked.request.get(game)).status()).toBe(404);
        expect(await connectStaff(freshRevoked, matchId)).toBeNull();
        expect(await connectStaff(outsider, matchId)).toBeNull();
        expect(await connectStaff(camera, matchId)).toBeNull();
        expect(reads.runtime).toBe(beforeDenials);
        expect((await camera.request.get(`${game}/capture-readout`)).status()).toBe(404);
        expect((await outsider.request.get(`${game}/capture-readout`)).status()).toBe(404);
        expect((await referee.request.get(`${game}/duel-rules`)).status()).toBe(404);
        expect((await camera.request.get(`${game}/capture-config`)).status()).toBe(404);
        expect(await connectStaff(camera, matchId, "capture-socket")).toBeNull(); // Read grant alone never arms.

        const config = await (await owner.request.get(`${game}/capture-config`)).json();
        const candidate = config.candidates.find(
          (candidate: { label: string }) => candidate.label === "Designated source"
        );
        if (!candidate)
          throw new Error("Approved capture account did not become a scoped candidate");
        const armed = await owner.request.post(`${game}/capture-config`, {
          headers: { origin },
          data: {
            key: candidate.key,
            armed: true,
            ...(typeof config.revision === "number" ? { expectedRevision: config.revision } : {}),
          },
        });
        expect(armed.status()).toBe(200);
        await camera.getByRole("button", { name: "刷新状态" }).click();
        const passiveLink = camera.getByRole("link", { name: "打开只读转播" });
        await browserExpect(passiveLink).toBeVisible();
        const passivePath = await passiveLink.getAttribute("href");
        if (!passivePath) throw new Error("Missing designated staff preview link");
        const passive = await visit(browser, origin, cookies.camera, passivePath);
        await browserExpect(passive.getByRole("region", { name: "赛事直播" })).toBeVisible();
        const afterPassive = await (await owner.request.get(`${game}/capture-config`)).json();
        expect(afterPassive).toMatchObject({ armed: true, online: false });
        expect(afterPassive.established).not.toBe(true);
        expect(observedSockets.get(passive)).toEqual([]);
        expect(await connectStaff(camera, matchId, "capture-socket")).toEqual({
          operation: "capture-ready",
        });

        fixture.moveClockTo(
          new Date(new Date(begin).toISOString().slice(0, 16) + ":00Z").getTime() + 1_000
        );
        const organizerGame = await visit(
          browser,
          origin,
          cookies.owner,
          `${tools}/${matchId}/organizer`
        );
        const redGame = await visit(browser, origin, cookies.red, `${tools}/${matchId}/player`);
        const blueGame = await visit(browser, origin, cookies.blue, `${tools}/${matchId}/player`);
        await browserExpect(redGame.getByText("参赛选手", { exact: true })).toBeVisible();
        await browserExpect(blueGame.getByText("参赛选手", { exact: true })).toBeVisible();
        expect(await connectStaff(referee, matchId)).toMatchObject({
          operation: "entry",
          state: { role: "referee" },
        });
        const opened = await sendStaff(referee, { operation: "open" });
        expect(opened?.operation).toBe("open");
        expect(opened?.state?.roundId).toBeTruthy();
        expect(
          await sendStaff(referee, {
            operation: "guess",
            roundId: opened?.state?.roundId,
            characterId: 1,
          })
        ).toMatchObject({ operation: "denied" });
        await closeStaff(referee);
        await Bun.sleep(280);
        const afterOrdinaryRef = await connectStaff(organizerGame, matchId);
        expect(afterOrdinaryRef?.operation).toBe("entry");
        expect(afterOrdinaryRef?.state?.pause).toBeUndefined();
        const redInput = redGame.getByRole("combobox", { name: "搜索角色" });
        await browserExpect(redInput).toBeEnabled();
        await browserExpect(
          organizerGame.getByText("比赛已暂停", { exact: true })
        ).not.toBeVisible();

        await closeStaff(camera);
        await browserExpect(redGame.getByText("比赛已暂停", { exact: true })).toBeVisible();
        await browserExpect(redInput).not.toBeVisible();
        expect(await connectStaff(camera, matchId, "capture-socket")).toEqual({
          operation: "capture-ready",
        });
        const resume = organizerGame.getByRole("button", { name: "继续比赛", exact: true });
        await browserExpect(resume).toBeEnabled();
        expect(await connectStaff(referee, matchId)).toMatchObject({
          operation: "entry",
          state: { role: "referee" },
        });
        expect(await sendStaff(referee, { operation: "resume" })).toMatchObject({
          operation: "denied",
        });
        await resume.click();
        await browserExpect(redInput).toBeEnabled({ timeout: 10_000 });
      } finally {
        await browser.close();
      }
    } finally {
      await fixture.close();
    }
  },
  55_000
);
