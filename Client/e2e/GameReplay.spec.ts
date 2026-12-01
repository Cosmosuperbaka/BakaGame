import { expect, test, type Page } from "@playwright/test";
import { SONG_REPLAY } from "../src/stories/fixtures/GameReplay";

const recordId = "d4023f48-31fe-4144-88e3-e51babedab53";
const path = `/replay/${recordId}`;

async function mockRpc(page: Page, procedure: string, result: unknown) {
  await page.route(`**/api/rpc/${procedure}`, (route) => route.fulfill({ json: { json: result } }));
}

test("游客直达回放页时可以登录，首页没有回放入口", async ({ page }) => {
  await mockRpc(page, "account/me", null);
  await page.goto(path);
  await expect(page.getByRole("heading", { name: "对局回放" })).toBeVisible();
  await expect(page.getByRole("button", { name: "登录", exact: true })).toBeVisible();
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  await page.goto("/");
  await expect(page.getByRole("main")).toBeVisible();
  await expect(page.locator('a[href*="/replay/"]')).toHaveCount(0);
});

test("窄屏直达历史对局可逐条播放并跳到另一个已结算回合", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockRpc(page, "account/me", { id: "participant", name: "海豹", badges: [] });
  await mockRpc(page, "feedback/listMine", { items: [], unread: 0 });
  await mockRpc(page, "settings/get", { preferences: null, music: { netease: null, qq: null } });
  await page.route("**/api/rpc/account/gameReplay", async (route) => {
    expect(route.request().postDataJSON()).toEqual({ json: { id: recordId } });
    await route.fulfill({ json: { json: SONG_REPLAY } });
  });
  await page.goto(path);
  const player = page.getByRole("region", { name: "事件回放" });
  await player.getByRole("button", { name: "暂停回放" }).click();
  await player.getByRole("button", { name: "下一条" }).click();
  await expect(player.getByText(SONG_REPLAY.rounds[0]!.events[1]!.detail)).toBeVisible();
  await player.getByRole("button", { name: "下一条" }).click();
  await expect(player.getByLabel("回合得分")).toContainText("2 分");
  await page.getByRole("combobox", { name: "选择回合" }).click();
  await page.getByRole("option", { name: "第 3 回合" }).click();
  await expect(player.getByText(SONG_REPLAY.rounds[1]!.result)).toBeVisible();
  await expect(player.getByRole("button", { name: "下一条" })).toBeDisabled();
});
