import type { Page } from "@playwright/test";
import { e2e } from "./Endpoints";
import { closeIsolatedContext, expect, test } from "./fixtures/Isolation";

/**
 * 只替换可选的角色图片；返回的开关能掐断本页的全部连接（站点与游戏各一条）并暂时拒绝重连，
 * 用来验证断线期间保留画面、恢复后由服务端全量接上。
 */
async function useLocalCharacterImages(page: Page) {
  const link = {
    blocked: false,
    live: new Set<() => Promise<void>>(),
  };
  const loss = { armed: false, guesses: 0, reads: 0, dropped: 0 };
  // SQLite 补全缓存也可能已有图片 URL；阻止这些可选图片绕过 WS 隔离回源。
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (
      route.request().resourceType() === "image" &&
      !["localhost", "127.0.0.1"].includes(url.hostname)
    ) {
      return route.fulfill({
        contentType: "image/gif",
        body: Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64"),
      });
    }
    return route.fallback();
  });
  await page.routeWebSocket(e2e.isGameSocket, (socket) => {
    if (link.blocked) {
      void socket.close();
      return;
    }
    const server = socket.connectToServer();
    let unanswered: string | undefined;
    let suppressFeedback = false;
    server.onMessage((message) => {
      if (typeof message === "string" && unanswered) {
        const packet = JSON.parse(message) as { type: string; id?: string; event?: string };
        if (packet.type === "ack" && packet.id === unanswered) {
          loss.dropped++;
          return;
        }
        if (suppressFeedback && packet.event === "cee.game.privateState") return;
      }
      socket.send(message);
    });
    link.live.add(async () => {
      await server.close();
      await socket.close();
    });
    socket.onMessage((message) => {
      if (typeof message !== "string") {
        server.send(message);
        return;
      }
      const command = JSON.parse(message) as { type: string; id: string };
      if (command.type === "cee.game.guess") {
        loss.guesses++;
        if (loss.armed) {
          loss.armed = false;
          unanswered = command.id;
          suppressFeedback = true;
        }
      }
      if (suppressFeedback && command.type === "cee.room.requestSync") {
        loss.reads++;
        suppressFeedback = false;
      }
      if (command.type === "cee.character.image") {
        socket.send(
          JSON.stringify({
            type: "ack",
            id: command.id,
            requestType: command.type,
            payload: {
              imageUrl:
                "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
            },
          })
        );
      } else server.send(message);
    });
  });
  return {
    loss,
    /** 掐断当前游戏连接，之后的重连一律被拒，直到 `reconnect`。 */
    drop: async () => {
      link.blocked = true;
      const open = [...link.live];
      link.live.clear();
      await Promise.all(open.map((close) => close()));
    },
    reconnect: () => {
      link.blocked = false;
    },
  };
}

async function chooseCharacter(page: Page, name: string) {
  const search = page.getByRole("region", { name: "角色搜索" });
  await search.getByRole("combobox", { name: "搜索角色", exact: true }).fill(name);
  await search.getByRole("button", { name: "搜角色", exact: true }).click();
  // 结果面板走 Portal，不在搜索区的 DOM 子树里。
  await page
    .getByRole("listbox", { name: "搜索角色结果" })
    .getByRole("option", { name: new RegExp(name) })
    .first()
    .click();
}

async function expectViewportFits(page: Page) {
  expect(
    await page.evaluate(() => ({
      width: document.documentElement.scrollWidth <= innerWidth,
      height: document.documentElement.scrollHeight === innerHeight,
    }))
  ).toEqual({ width: true, height: true });
}

test("增强房双浏览器连续两局、重连、聊天与三档布局", async ({
  isolatedContext,
  page,
}, testInfo) => {
  test.setTimeout(process.env.CI ? 180_000 : 120_000);
  const guestContext = await isolatedContext({ reducedMotion: "reduce" });
  const guest = await guestContext.newPage();
  // 只替换可选头像补全；角色检索、出题、猜测及状态同步仍走真实 SQLite 与服务端。
  const [, guestLink] = await Promise.all([
    useLocalCharacterImages(page),
    useLocalCharacterImages(guest),
  ]);
  const hostName = "名称很长的房主玩家用于验证默认头像和分数排列";
  const guestName = `猜角色访客${Date.now().toString(36)}`;
  await page.emulateMedia({ reducedMotion: "reduce" });
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/cee");
    await page.getByRole("textbox", { name: "用户名" }).fill(hostName);
    await page.getByRole("button", { name: "创建房间", exact: true }).click();
    await page.getByRole("textbox", { name: "房间名称" }).fill("连续两局验收房间");
    await page.getByRole("button", { name: "创建", exact: true }).click();
    await expect(page).toHaveURL(/\/cee\/room\/\d{4}$/);
    const roomUrl = page.url();
    // 直链进房自动加入（与另外两个游戏一致），不再拦截「设置用户名」：先写入访客名再进入。
    await guest.addInitScript(
      (name) => window.localStorage.setItem("bakagame:username", name),
      guestName
    );
    await guest.goto(roomUrl);
    await expect(guest.getByRole("heading", { name: "等待开始" })).toBeVisible();
    // 姓名改用自定义浮层后不再有 title：按可见文本断言访客已进入房主的玩家列表。
    await expect(page.getByText(guestName, { exact: true })).toBeVisible();

    // 设置改成等待页内折叠面板加防抖自动保存：没有保存按钮，改动直达服务端。
    // 用访客侧的设置摘要断言落库——它只可能来自服务端广播，能证明确实保存成功。
    const guestGuessSettings = guest.getByRole("button", { name: "猜测设置", exact: true });
    await expect(guestGuessSettings).toHaveAccessibleDescription(/每次 60 秒/);
    await page.getByRole("button", { name: "猜测设置", exact: true }).click();
    const actionLimit = page.getByRole("spinbutton", { name: "每次行动限时" });
    await actionLimit.fill("0");
    await actionLimit.press("Enter");
    await expect(guestGuessSettings).toHaveAccessibleDescription(/不限行动时间/);
    // 房主不准备；随机出题要等其他人都准备好。
    await expect(page.getByRole("button", { name: "准备", exact: true })).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "等待玩家准备 (0/1)", exact: true })
    ).toBeDisabled();

    const chat = "联机聊天".repeat(75);
    await page.getByPlaceholder("请输入文本").fill(chat);
    await page.getByRole("button", { name: "发送消息" }).click();
    await expect(guest.getByTestId("chat-message-bubble").filter({ hasText: chat })).toBeVisible();
    // 出题方式在题目设置里；指定出题人时开始游戏先进入选人阶段，出题人不必准备。
    await page.getByRole("button", { name: "题目设置", exact: true }).click();
    await page
      .getByRole("radiogroup", { name: "出题方式" })
      .getByText("指定出题人", { exact: true })
      .click();
    await expect(page.getByRole("radio", { name: "指定出题人", exact: true })).toBeChecked();
    await page.getByRole("button", { name: "开始并指定出题人", exact: true }).click();
    await expect(guest.getByText("等待房主指定本局出题人")).toBeVisible();
    await page.getByRole("button", { name: hostName, exact: true }).click();
    await expect(page.getByRole("heading", { name: "选择本局答案" })).toBeVisible();
    await chooseCharacter(page, "后藤一里");
    await page.getByRole("textbox", { name: "文本提示 1", exact: true }).fill("吉他手");
    await page.getByRole("button", { name: "确认答案并开始" }).click();
    await expect(guest.getByRole("heading", { name: "猜猜是哪位角色" })).toBeVisible();
    await expect(guest.getByText(/答案对猜题者隐藏/)).toHaveCount(0);
    // 模拟这一次猜测的 ACK 和私有推送均未送达，后续消息仍可正常接收。
    guestLink.loss.armed = true;
    await chooseCharacter(guest, "伊地知虹夏");
    await expect(guest.getByRole("region", { name: "猜测反馈" })).toContainText("伊地知虹夏", {
      timeout: 8000,
    });
    await expect(guest.getByRole("combobox", { name: "搜索角色", exact: true })).toHaveValue("");
    expect(guestLink.loss).toMatchObject({ guesses: 1, reads: 1, dropped: 1 });
    await guest.reload();
    await expect(guest.getByRole("region", { name: "猜测反馈" })).toContainText("伊地知虹夏");

    // 断线保留房间画面与已输入的搜索词，顶栏报断线；连上后由服务端全量接上，提示收起。
    const searchBox = guest
      .getByRole("region", { name: "角色搜索" })
      .getByRole("combobox", { name: "搜索角色", exact: true });
    await searchBox.fill("后藤");
    await guestLink.drop();
    const lost = guest.getByText("断线中...", { exact: true });
    await expect(lost.first()).toBeVisible();
    await expect(guest.getByRole("region", { name: "猜测反馈" })).toContainText("伊地知虹夏");
    await expect(searchBox).toHaveValue("后藤");
    guestLink.reconnect();
    await expect(lost).toHaveCount(0, { timeout: 20_000 });
    await expect(guest.getByRole("region", { name: "猜测反馈" })).toContainText("伊地知虹夏");
    await expect(searchBox).toHaveValue("后藤");

    for (const viewport of [
      { width: 1440, height: 900 },
      { width: 1100, height: 800 },
      { width: 900, height: 800 },
      { width: 832, height: 800 },
      { width: 768, height: 800 },
      { width: 390, height: 844 },
    ]) {
      await guest.setViewportSize(viewport);
      await expectViewportFits(guest);
      const feedback = guest.getByRole("region", { name: "猜测反馈" });
      await feedback.scrollIntoViewIfNeeded();
      // 一次出手的反馈不用横滑就看得全：整行放不下时标签落到角色与数值下面。
      await expect
        .poll(() => feedback.evaluate((element) => element.scrollWidth - element.clientWidth))
        .toBe(0);
      const row = feedback.getByRole("row").filter({ hasText: "伊地知虹夏" });
      for (const cell of await row.getByRole("cell").all())
        await expect(cell).toBeInViewport({ ratio: 1 });
      // 聊天栏 xl 起常驻；其下与玩家栏同时常驻会挤窄游戏区，改由顶栏按钮打开覆盖面板。
      if (viewport.width < 1280) {
        await guest.getByRole("button", { name: "聊天", exact: true }).click();
        await expect(guest.getByRole("dialog", { name: "聊天", exact: true })).toBeVisible();
        await guest.keyboard.press("Escape");
        await expect(guest.getByRole("dialog", { name: "聊天", exact: true })).toHaveCount(0);
      }
      if (viewport.width < 768) {
        await guest.getByRole("button", { name: "玩家列表", exact: true }).click();
        await expect(guest.getByRole("dialog", { name: "玩家", exact: true })).toContainText(
          hostName
        );
        await guest.getByRole("button", { name: "关闭面板" }).click();
        await expect(guest.getByRole("dialog", { name: "玩家", exact: true })).toHaveCount(0);
      }
      await guest.screenshot({ path: testInfo.outputPath(`cee-${viewport.width}.png`) });
    }
    await guest.setViewportSize({ width: 1440, height: 900 });
    await chooseCharacter(guest, "后藤一里");
    await expect(guest.getByRole("heading", { name: "答案揭晓" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "答案揭晓" })).toBeVisible();
    await expect(guest.getByRole("table", { name: "本局得分" })).toContainText("快速 2");
    await page.getByRole("button", { name: "返回等待房间" }).click();
    await expect(guest.getByRole("heading", { name: "等待开始" })).toBeVisible();
    await page.getByRole("button", { name: "开始并指定出题人", exact: true }).click();
    await page.getByRole("button", { name: guestName, exact: true }).click();
    await expect(guest.getByRole("heading", { name: "选择本局答案" })).toBeVisible();
    await chooseCharacter(guest, "伊地知虹夏");
    await guest.getByRole("button", { name: "确认答案并开始" }).click();
    await chooseCharacter(page, "伊地知虹夏");
    await expect(page.getByRole("heading", { name: "答案揭晓" })).toBeVisible();
    await expect(page.getByRole("table", { name: "本局得分" })).toContainText("首猜 12");
    await expect(page.getByText("第 2 局", { exact: true })).toBeVisible();
    await page.evaluate(() => document.documentElement.classList.add("dark"));
    await page.evaluate(() =>
      Promise.allSettled(document.getAnimations().map((animation) => animation.finished))
    );
    await page.screenshot({ path: testInfo.outputPath("cee-settled-dark.png") });
    await guest.getByRole("button", { name: "离开房间" }).click();
    // 主动离开：房间页卸载时退房，大厅不为这次退房转骨架；紧接着建房排在退房之后，不会撞上仍在房间里。
    await guest.getByRole("button", { name: "创建房间", exact: true }).click();
    await guest.getByRole("button", { name: "创建", exact: true }).click();
    await expect(guest.getByRole("heading", { name: "等待玩家加入" })).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(/\/cee$/);
    await page.getByRole("button", { name: "创建房间", exact: true }).click();
    await page.getByRole("button", { name: "创建", exact: true }).click();
    await expect(page.getByRole("heading", { name: "等待玩家加入" })).toBeVisible();
    await page.getByRole("button", { name: "离开房间" }).click();
  } finally {
    await closeIsolatedContext(guestContext);
  }
});

test("直链测试房在房间不存在时就地创建并允许单人开局", async ({ page }) => {
  // 测试房不进大厅、没有创建入口；冷启动的隔离服务里它必然不存在。
  // 直链进入必须用同一房号就地建起它，否则永远停在「房间不存在或已经关闭」。
  // 直链进房自动加入（与另外两个游戏一致），不再拦截「设置用户名」。
  await page.goto("/cee/room/Oblivionis");
  await expect(page.getByRole("heading", { name: "等待玩家加入" })).toBeVisible();
  // 单人测试房允许房主一人试玩：普通房此处是禁用的「等待玩家加入」。
  const start = page.getByRole("button", { name: "开始游戏", exact: true });
  await expect(start).toBeEnabled();
  await start.click();
  await expect(page.getByRole("heading", { name: "猜猜是哪位角色" })).toBeVisible();
});
