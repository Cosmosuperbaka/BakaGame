import { expect, test, type Page } from "@playwright/test";
import { matchReplay, REPLAY_ITEMS } from "../src/stories/fixtures/Replay";

const { replay, rounds } = matchReplay("song");
const path = `/replay/${replay.id}`;

async function mockRpc(page: Page, procedure: string, result: unknown) {
  await page.route(`**/api/rpc/${procedure}`, (route) =>
    route.fulfill({
      json: {
        json:
          typeof result === "function"
            ? (result as (input: unknown) => unknown)(
                (route.request().postDataJSON() as { json: unknown }).json
              )
            : result,
      },
    })
  );
}

async function signIn(page: Page) {
  await mockRpc(page, "account/me", { id: "participant", name: "海豹", badges: [] });
  await mockRpc(page, "feedback/listMine", { items: [], unread: 0 });
  await mockRpc(page, "settings/get", { preferences: null, music: { netease: null, qq: null } });
  await mockRpc(page, "replays/get", replay);
  await mockRpc(page, "replays/round", ({ number }: { number: number }) =>
    rounds.find((round) => round.number === number)!
  );
}

test("游客直达回放页时可以登录，首页没有回放入口", async ({ page }) => {
  await mockRpc(page, "account/me", null);
  await page.goto(path);
  await expect(page.getByRole("heading", { name: "登录后就能看回放" })).toBeVisible();
  await expect(page.getByRole("button", { name: "登录", exact: true })).toBeVisible();
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  await page.goto("/");
  await expect(page.getByRole("main")).toBeVisible();
  await expect(page.locator('a[href*="/replay/"]')).toHaveCount(0);
});

test("窄屏从我的对局进入回放，逐步看到揭晓，再换一轮并退出", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await mockRpc(page, "replays/list", {
    items: [{ ...REPLAY_ITEMS[1]!, id: replay.id, roundCount: 2 }],
    total: 1,
  });
  await page.goto("/");
  await page.getByRole("button", { name: /^账号菜单/ }).click();
  await page.getByRole("menuitem", { name: "我的对局" }).click();
  await page.getByRole("dialog", { name: "我的对局" }).getByRole("link").click();
  await expect(page).toHaveURL(new RegExp(`${path}$`));

  const bar = page.getByRole("region", { name: "放映控制" });
  await bar.getByRole("button", { name: "暂停" }).click();
  await bar.getByRole("combobox", { name: "选择轮" }).click();
  await page.getByRole("option", { name: "第 2 轮" }).click();
  const seek = bar.getByRole("slider");
  await seek.press("Home");
  await bar.getByRole("button", { name: "下一步" }).click();

  // 揭晓前猜中也不说歌名，揭晓后才摆出来。
  const stage = page.locator("main");
  await expect(stage.getByText("这是哪首歌？")).toBeVisible();
  const hit =
    rounds[1]!.game === "song"
      ? rounds[1]!.events.findIndex(({ result }) => result === "correct")
      : -1;
  for (let step = 0; step <= hit; step += 1)
    await bar.getByRole("button", { name: "下一步" }).click();
  await expect(bar.getByText("海豹 猜中了")).toBeVisible();
  await expect(stage.getByText("月見ソーダ")).toHaveCount(0);
  await seek.press("End");
  await expect(stage.getByRole("heading", { name: "答案揭晓" })).toBeVisible();
  await expect(stage.getByText("月見ソーダ").first()).toBeVisible();

  await page.getByRole("button", { name: "退出回放" }).click();
  await expect(page).toHaveURL(/\/$/);
});

test("宽屏键盘控制放映，拖动进度条看得到那一刻", async ({ page }) => {
  await signIn(page);
  await page.goto(path);
  const bar = page.getByRole("region", { name: "放映控制" });
  await expect(bar.getByRole("button", { name: "暂停" })).toBeVisible();
  await page.keyboard.press("Space");
  await expect(bar.getByRole("button", { name: "播放" })).toBeVisible();
  await page.keyboard.press("Shift+ArrowRight");
  await expect(bar.getByRole("combobox", { name: "选择轮" })).toContainText("第 2 轮");
  await page.keyboard.press("End");
  await expect(page.getByRole("heading", { name: "答案揭晓" })).toBeVisible();
  await page.keyboard.press("Home");
  await expect(page.getByRole("heading", { name: "答案揭晓" })).toHaveCount(0);

  const track = (await bar.getByRole("slider").boundingBox())!;
  const y = track.y + track.height / 2;
  await page.mouse.move(track.x + track.width * 0.55, y);
  await page.mouse.down();
  await page.mouse.move(track.x + track.width - 2, y, { steps: 8 });
  await page.mouse.up();
  await expect(page.getByRole("heading", { name: "答案揭晓" })).toBeVisible();
});
