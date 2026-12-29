import type { Page } from "@playwright/test";
import { expect, isLoopbackUrl, test } from "./fixtures/Isolation";
import {
  REPLAY,
  REPLAY_AUDIO,
  REPLAY_ITEM,
  REPLAY_ROUNDS,
  REPLAY_SONG_TITLE,
} from "./fixtures/SongReplay";

const path = `/replay/${REPLAY.id}`;

async function mockRpc(page: Page, procedure: string, result: unknown) {
  await page.route(
    (url) => isLoopbackUrl(url) && url.pathname === `/api/rpc/${procedure}`,
    (route) =>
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
  await mockRpc(page, "replays/get", REPLAY);
  await mockRpc(page, "replays/round", ({ number }: { number: number }) =>
    REPLAY_ROUNDS.find((round) => round.number === number)!
  );
  await mockRpc(page, "replays/songAudio", REPLAY_AUDIO);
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
    items: [REPLAY_ITEM],
    total: 1,
  });
  await page.goto("/");
  await page.getByRole("button", { name: /^账号菜单/ }).click();
  await page.getByRole("button", { name: "我的对局" }).click();
  await page.getByRole("dialog", { name: "我的对局" }).getByRole("link").click();
  await expect(page).toHaveURL(new RegExp(`${path}$`));

  const bar = page.getByRole("region", { name: "放映控制" });
  await bar.getByRole("button", { name: "暂停" }).click();
  await bar.getByRole("combobox", { name: "选择轮" }).click();
  await page.getByRole("option", { name: "第 2 轮" }).click();
  const seek = bar.getByRole("slider");
  await expect(seek).toHaveAttribute("aria-valuemax", /^[1-9]\d*$/);
  await seek.press("Home");
  await bar.getByRole("button", { name: "下一步" }).click();

  // 揭晓前猜中也不说歌名，揭晓后才摆出来。
  const stage = page.locator("main");
  await expect(stage.getByText("这是哪首歌？")).toBeVisible();
  const hit = REPLAY_ROUNDS[1]!.events.findIndex(({ result }) => result === "correct");
  for (let step = 0; step <= hit; step += 1)
    await bar.getByRole("button", { name: "下一步" }).click();
  await expect(bar.getByText("海豹 猜中了")).toBeVisible();
  await expect(stage.getByText(REPLAY_SONG_TITLE)).toHaveCount(0);
  await seek.press("End");
  await expect(stage.getByRole("heading", { name: "答案揭晓" })).toBeVisible();
  await expect(stage.getByText(REPLAY_SONG_TITLE).first()).toBeVisible();

  await page.getByRole("button", { name: "退出回放" }).click();
  await expect(page).toHaveURL(/\/$/);
});

test("回放里放得出当时的歌：跟着放映走停，揭晓后换成副歌", async ({ page }) => {
  await signIn(page);
  await page.goto(path);
  const bar = page.getByRole("region", { name: "放映控制" });
  const song = page.locator("audio");
  const second = () => song.evaluate((audio: HTMLAudioElement) => audio.currentTime);
  // 直接打开地址时浏览器要等人先点一下才肯出声；点过放映条就算。
  await bar.getByRole("button", { name: "暂停" }).click();
  await bar.getByRole("slider").press("Home");
  await bar.getByRole("button", { name: "播放", exact: true }).click();
  await expect(page.getByRole("heading", { name: "音乐片段" })).toBeVisible();
  await expect.poll(second).toBeGreaterThan(5.2);
  await bar.getByRole("button", { name: "暂停" }).click();
  await expect(page.getByRole("button", { name: "接着放" })).toBeVisible();
  const stopped = await second();
  expect(stopped).toBeLessThan(10);
  await bar.getByRole("button", { name: "播放", exact: true }).click();
  await expect.poll(second).toBeGreaterThan(stopped);
  await page.keyboard.press("End");
  await expect(page.getByRole("heading", { name: "副歌" })).toBeVisible();
  await expect.poll(second).toBeGreaterThan(12.2);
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
  // 轮次标签先切换，异步到达的步骤才决定 End 的落点。等进度条真正有可跳转的步骤。
  await expect(bar.getByRole("slider")).toHaveAttribute("aria-valuemax", /^[1-9]\d*$/);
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

test("从猜歌大厅顶栏打开我的对局时默认筛选猜歌并展示房号", async ({ page }) => {
  await signIn(page);
  const requested: unknown[] = [];
  await page.route(
    (url) => isLoopbackUrl(url) && url.pathname === "/api/rpc/replays/list",
    (route) => {
      requested.push((route.request().postDataJSON() as { json: unknown }).json);
      return route.fulfill({ json: { json: { items: [REPLAY_ITEM], total: 1 } } });
    }
  );
  await page.goto("/songuessr");
  await page.getByRole("button", { name: "我的对局" }).click();
  const dialog = page.getByRole("dialog", { name: "我的对局" });
  await expect(dialog.getByRole("button", { name: "猜歌" })).toHaveAttribute(
    "aria-pressed",
    "true"
  );
  await expect(dialog.getByText("#1234")).toBeVisible();
  expect(requested[0]).toMatchObject({ game: "song" });
  await dialog.getByRole("link").click();
  await expect(page).toHaveURL(new RegExp(`${path}$`));
});

test("直达未关闭房间回放链接时提示等待，关房后可重新查看", async ({ page, pageQuality }) => {
  await signIn(page);
  let closed = false;
  pageQuality.muteResourceNoise(page);
  await page.route(
    (url) => isLoopbackUrl(url) && url.pathname === "/api/rpc/replays/get",
    (route) => {
      if (!closed) {
        pageQuality.expectHttpError(route.request(), 409);
        return route.fulfill({
          status: 409,
          contentType: "application/json",
          json: {
            json: {
              defined: false,
              code: "ROOM_NOT_CLOSED",
              status: 409,
              message: "房间关闭后才能查看回放",
            },
          },
        });
      }
      return route.fulfill({ json: { json: REPLAY } });
    }
  );
  await page.goto(path);
  await expect(page.getByRole("heading", { name: "房间还没有关闭" })).toBeVisible();
  await expect(page.getByText("房间关闭后才能查看回放")).toBeVisible();
  closed = true;
  await page.getByRole("button", { name: "重新查看" }).click();
  await expect(page.getByRole("region", { name: "放映控制" })).toBeVisible();
});
