import { assertLobbyRendering } from "./fixtures/LobbyRendering";
import { e2e } from "./Endpoints";
import type { BrowserContext, ElementHandle, Locator, Page } from "@playwright/test";
import { closeIsolatedContext, expect, isLoopbackUrl, test } from "./fixtures/Isolation";

async function expectActionAreaScrollable(page: Page) {
  const viewport = page.getByTestId("game-area-scroll");

  await expect(viewport).toBeVisible();
  await expect
    .poll(() => viewport.evaluate((element) => element.scrollHeight - element.clientHeight))
    .toBeGreaterThan(0);
  await expect(viewport).toHaveCSS("overflow-y", "auto");
  await viewport.evaluate((element) => element.scrollTo({ top: 0 }));
  await expect.poll(() => viewport.evaluate((element) => element.scrollTop)).toBe(0);
  await viewport.hover();
  await page.mouse.wheel(0, 600);
  await expect.poll(() => viewport.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
}

/**
 * 旧玩家行此刻的渲染不透明度落在哪一档：祖先链逐层累乘，淡出中间态严格在 (0,1)，卸载后读不到。
 * 只认这一个节点，避免把同样半透明的新入场行误读成淡出中。
 */
async function exitState(row: ElementHandle<SVGElement | HTMLElement>) {
  return row
    .evaluate((element) => {
      let opacity = 1;
      for (let node: HTMLElement | null = element as HTMLElement; node; node = node.parentElement)
        opacity *= Number(getComputedStyle(node).opacity);
      return opacity > 0 && opacity < 1 ? "exiting" : opacity > 0 ? "solid" : "gone";
    })
    .catch(() => "gone" as const);
}

/**
 * 把该玩家所在行的淡出从创建时起拉长。淡出只有一瞬，机器一慢，帧间隔比整段动画还长：
 * 既采不到中间态，也点不到中间态，用例就悄悄退化成「切过去再切回来」的正例。
 * 拉长的只是时长，缓动与状态序列不变，快慢两种机器点到的都是同一次竞争。
 */
async function stretchFadeOut(page: Page, text: string) {
  await page.evaluate(
    ({ text }) => {
      const original = Element.prototype.animate;
      Element.prototype.animate = function (
        this: Element,
        keyframes: Keyframe[] | PropertyIndexedKeyframes,
        options?: number | KeyframeAnimationOptions
      ) {
        const opacity = (keyframes as unknown as { opacity?: number[] }).opacity;
        const duration = typeof options === "object" ? options.duration : undefined;
        const fadingOut =
          typeof duration === "number" &&
          opacity?.[0] === 1 &&
          opacity?.[1] === 0 &&
          this.textContent?.includes(text);
        return original.call(
          this,
          keyframes,
          fadingOut
            ? { ...(options as KeyframeAnimationOptions), duration: duration * 20 }
            : options
        );
      };
    },
    { text }
  );
}

async function removeAllTestBots(page: Page) {
  const bots = page.getByLabel("测试人机", { exact: true });
  const removeBot = page.getByRole("button", { name: "移除一个测试人机" });

  for (let index = 0; index < 16; index += 1) {
    const count = await bots.count();
    if (count === 0) return;
    await expect(removeBot).toBeEnabled();
    await removeBot.click();
    await expect(bots).toHaveCount(count - 1);
  }

  await expect(bots).toHaveCount(0);
}

test("节日落雪缺少配色样式时，首页切换明暗仍能绘制雪花", async ({ page }) => {
  await page.clock.setFixedTime(new Date(2026, 11, 25, 12));
  await page.emulateMedia({ reducedMotion: "no-preference" });
  // 模拟脚本已到而配色缺失，保留布局，使用浏览器自己的 CanvasGradient 解析色标。
  await page.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => {
      for (const key of ["--flake-core", "--flake-rim"])
        document.documentElement.style.setProperty(key, "initial", "important");
    });
  });
  await page.goto("/");
  const snow = page.locator('canvas[aria-hidden="true"]');
  await expect(snow).toHaveCount(2);
  const hasSnow = () =>
    snow.evaluateAll((layers) =>
      layers.some((layer) => {
        const canvas = layer as HTMLCanvasElement;
        const ctx = canvas.getContext("2d");
        if (!ctx || !canvas.width || !canvas.height) return false;
        const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
        return data.some((byte, i) => i % 4 === 3 && byte > 0);
      })
    );
  await expect.poll(hasSnow).toBe(true);
  await page.evaluate(() => document.documentElement.classList.toggle("dark"));
  await expect.poll(hasSnow).toBe(true);
  await expect(page.getByRole("heading", { name: "Baka Game" })).toBeVisible();
});

test("landing page exposes three playable games and keeps placeholders disabled", async ({
  page,
}) => {
  await page.goto("/");

  await expect(page.getByRole("heading", { name: "Baka Game" })).toBeVisible();
  await expect(page.getByRole("link", { name: /Who is Faker/ })).toBeVisible();
  await expect(page.getByText("Songuessr")).toBeVisible();
  await expect(
    page.getByTestId("game-entry-songuessr").getByRole("link", { name: /多人模式/ })
  ).toBeVisible();
  await expect(
    page.getByTestId("game-entry-animecharguessr").getByRole("link", { name: /多人模式/ })
  ).toBeVisible();
  await expect(page.locator('[aria-disabled="true"]').first()).toBeVisible();
  // 六款游戏同一张网格：三款神秘游戏的卡片和正式游戏一样，「开始游戏」点了只提示敬请期待，不离开首页。
  const games = page.getByRole("list", { name: "全部游戏" });
  await expect(games.getByRole("listitem")).toHaveCount(6);
  for (const index of [1, 2, 3])
    await expect(games.getByRole("button", { name: `神秘游戏${index} 开始游戏` })).toBeVisible();
  const mystery = games.getByRole("button", { name: "神秘游戏1 开始游戏" });
  await mystery.click();
  await expect(mystery).toContainText("敬请期待");
  await expect(page).toHaveURL(/\/$/);
  await page.getByRole("link", { name: /Who is Faker/ }).click();
  await expect(page).toHaveURL(/\/whoisfaker$/);
  // 大厅标题写「Who is」接 Faker 图标，标题的可读名仍是完整的「Who is Faker」。
  await expect(page.getByRole("heading", { name: "Who is Faker" })).toBeVisible();
});

test("入口、图标和文字按钮悬停时整体放大，移出后按原来的坐标绘制", async ({ page }) => {
  async function checkHover(control: Locator) {
    await expect(control).toBeEnabled();
    const measure = () =>
      control.evaluate((element) => {
        const style = getComputedStyle(element);
        const box = element.getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(element);
        return {
          width: box.width,
          center: [box.x + box.width / 2, box.y + box.height / 2],
          content: range.getBoundingClientRect().width,
          icon: element.querySelector("svg")?.getBoundingClientRect().width,
          transform: style.transform,
          surface: [style.backgroundColor, style.boxShadow],
        };
      });
    // 等页面入场结束，避免把上一层的入场缩放算到按钮上。
    await control.evaluate(async (element) => {
      for (let node: Element | null = element; node; node = node.parentElement) {
        await Promise.allSettled(
          node
            .getAnimations()
            .filter((a) => a.effect?.getTiming().iterations !== Infinity)
            .map((a) => a.finished)
        );
      }
    });
    const rest = await measure();
    // 归位不能在最后一帧把变换整个移除。
    expect(rest.transform).not.toBe("none");
    await control.hover();
    // 等到放大幅度超过下方比例比较的容差，首帧极小的变化不足以证明内容同步缩放。
    await expect.poll(async () => (await measure()).width).toBeGreaterThan(rest.width * 1.005);
    const hover = await measure();
    const scale = hover.width / rest.width;
    expect(scale).toBeGreaterThan(1);
    expect(hover.content / rest.content).toBeCloseTo(scale, 2);
    if (rest.icon) expect(hover.icon! / rest.icon).toBeCloseTo(scale, 2);
    expect(hover.center[0]).toBeCloseTo(rest.center[0], 2);
    expect(hover.center[1]).toBeCloseTo(rest.center[1], 2);
    await page.mouse.move(0, 0);
    await expect.poll(measure).toEqual(rest);
  }

  await page.goto("/");
  await checkHover(page.getByRole("link", { name: /Who is Faker/ }));
  await checkHover(page.getByRole("button", { name: "设置", exact: true }));
  await page.goto("/whoisfaker");
  await checkHover(page.getByRole("button", { name: "创建房间", exact: true }));
});

test("landing game posters line up in a tidy grid and stay clear of the footer", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const viewport of [
    { width: 2048, height: 1050, columns: 3 },
    { width: 1024, height: 500, columns: 3 },
    { width: 844, height: 390, columns: 3 },
    { width: 390, height: 844, columns: 2 },
  ]) {
    await page.setViewportSize(viewport);
    await page.goto("/");

    const cards = page.getByRole("list", { name: "全部游戏" }).getByRole("listitem");
    await expect(cards).toHaveCount(6);
    const boxes = await cards.evaluateAll((items) =>
      items.map((item) => {
        const rect = item.getBoundingClientRect();
        return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
      })
    );
    const headerBox = await page.locator("header").boundingBox();
    expect(headerBox).not.toBeNull();

    // 按网格位置逐张核对：同一行顶边对齐、等高，同一列左边对齐；行与行、列与列互不重叠。
    const { columns } = viewport;
    for (const [index, box] of boxes.entries()) {
      const rowHead = boxes[index - (index % columns)]!;
      const columnHead = boxes[index % columns]!;
      expect(Math.abs(box.y - rowHead.y)).toBeLessThan(1);
      expect(Math.abs(box.height - rowHead.height)).toBeLessThan(1);
      expect(Math.abs(box.x - columnHead.x)).toBeLessThan(1);
      if (index % columns > 0) {
        const left = boxes[index - 1]!;
        expect(box.x).toBeGreaterThanOrEqual(left.x + left.width);
      }
      if (index >= columns) {
        const above = boxes[index - columns]!;
        expect(box.y).toBeGreaterThanOrEqual(above.y + above.height);
      }
    }

    // 顶部不遮挡 header
    expect(boxes[0]!.y).toBeGreaterThanOrEqual(headerBox!.y + headerBox!.height);
    // 页脚排在内容之后、整页一起滚，矮视口下要守的是滚到底之后末张卡片整张露在页脚上方。
    const last = cards.last();
    await last.hover();
    await page.mouse.wheel(0, 10_000);
    await expect
      .poll(async () => {
        const lastBox = await last.boundingBox();
        const footer = await page.locator("footer").boundingBox();
        return footer!.y - (lastBox!.y + lastBox!.height);
      })
      .toBeGreaterThanOrEqual(0);
  }
});

test("players in a room are prompted when a newer build is deployed", async ({ page }) => {
  await page.route("**/?version-check=*", async (route) => {
    if (!isLoopbackUrl(route.request().url())) return route.fallback();
    await route.fulfill({
      contentType: "text/html",
      body: '<!doctype html><html><head><meta name="bakagame-build" content="newer-build"></head></html>',
    });
  });

  const unique = Date.now().toString(36);
  await page.goto("/whoisfaker");
  await page.getByPlaceholder("用户名").fill(`版本测试${unique}`);
  await page.getByRole("button", { name: "创建房间" }).click();
  await page.getByPlaceholder("输入房间名称").fill(`版本测试房${unique}`);
  await page.getByRole("button", { name: "创建", exact: true }).click();

  await expect(page).toHaveURL(/\/whoisfaker\/room\/\d{4}$/);
  await expect(page.getByRole("status").filter({ hasText: "游戏有新版本" })).toContainText(
    "游戏有新版本，请刷新后继续游玩"
  );
  await expect(page.getByRole("button", { name: "刷新", exact: true })).toBeVisible();
});

test("removed routes fall back to a live page and unknown routes say so", async ({ page }) => {
  // 已下线的旧入口仍跳回首页。
  await page.goto("/animecharguessr");
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("heading", { name: "Baka Game" })).toBeVisible();

  // 站内没有的地址明说页面不存在：地址留在原处，并给一个回首页的真链接。
  await page.goto("/unknown");
  await expect(page).toHaveURL(/\/unknown$/);
  await expect(page.getByRole("heading", { name: "页面不存在" })).toBeVisible();
  await page.getByRole("link", { name: "回到首页" }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("heading", { name: "Baka Game" })).toBeVisible();

  await page.goto("/whoisfaker/unknown");
  await expect(page).toHaveURL(/\/whoisfaker$/);
  await expect(page.getByRole("heading", { name: "Who is Faker" })).toBeVisible();

  await page.goto("/songuessr/unknown");
  await expect(page).toHaveURL(/\/songuessr$/);
  await expect(page.getByRole("heading", { name: "Songuessr" })).toBeVisible();
});

test("Songuessr is reachable from the landing page", async ({ page }) => {
  await page.goto("/");
  await page
    .getByTestId("game-entry-songuessr")
    .getByRole("link", { name: /多人模式/ })
    .click();

  await expect(page).toHaveURL(/\/songuessr$/);
  await expect(page.getByRole("heading", { name: "Songuessr" })).toBeVisible();
  await expect(page.getByRole("button", { name: "创建房间" })).toBeVisible();
});

test("Songuessr lobby and Who is Faker share the unified application shell structure", async ({
  page,
}) => {
  const verifyShellContract = async () => {
    await expect(page.locator("header")).toBeVisible();
    await expect(page.locator("main")).toBeVisible();
    await expect(page.locator("header a[href='/'], header button").first()).toBeVisible();
    const widthFits = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth
    );
    expect(widthFits).toBe(true);
  };

  await page.goto("/whoisfaker");
  await verifyShellContract();

  await page.goto("/songuessr");
  await verifyShellContract();
});

test("长玩家名不会挤出两款游戏玩家栏中的分数", async ({ page }, testInfo) => {
  const name = "默认头像与长名称排列验收玩家";
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const game of ["whoisfaker", "songuessr"]) {
    await page.goto(`/${game}`);
    await page.getByPlaceholder("用户名").fill(name);
    await page.getByRole("button", { name: "创建房间", exact: true }).click();
    await page.getByPlaceholder("输入房间名称").fill("玩家栏验收");
    await page.getByRole("button", { name: "创建", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/${game}/room/\\d{4}$`));
    const score = page.getByLabel("0 分", { exact: true });
    await expect(score).toBeInViewport();
    // 进房走跨页过渡：减弱动效下也要过几帧才结束，期间命中检测落在过渡伪元素所在的根节点上。
    // 新页的 DOM 此时已在视口里，所以轮询等过渡收尾，而不是只取一次。
    await expect
      .poll(() =>
        score.evaluate((element) => {
          const rect = element.getBoundingClientRect();
          const x = rect.x + rect.width / 2;
          const y = rect.y + rect.height / 2;
          return element.contains(document.elementFromPoint(x, y));
        })
      )
      .toBe(true);
    // 姓名改用自定义浮层后不再有 title：直接按可见文本断言。
    // TeamPicker 的成员叠层是 aria-hidden 的头像，不含全名文本，不会撞车。
    await expect(page.getByText(name, { exact: true })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath(`${game}-default-avatar.png`) });
  }
});

test("landing header and footer stay tidy on narrow phones", async ({ page }) => {
  for (const width of [320, 360, 390]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Songuessr" })).toBeVisible();
    await page.evaluate(() => document.fonts.ready);

    // 顶栏一行：站名在左、设置账号反馈三个图标钮在右，互不重叠，也不把页面撑出横向滚动。
    const brand = await page.getByRole("heading", { name: "Baka Game" }).boundingBox();
    const actions = await Promise.all(
      [/^设置$/, /^账号$/, /^反馈/].map((name) => page.getByRole("button", { name }).boundingBox())
    );
    expect(brand).not.toBeNull();
    for (const box of actions) {
      expect(box).not.toBeNull();
      expect(box!.x).toBeGreaterThanOrEqual(brand!.x + brand!.width);
      expect(Math.abs(box!.y + box!.height / 2 - (brand!.y + brand!.height / 2))).toBeLessThan(8);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width
    );

    // 海报上的游戏名与入口胶囊完整显示：胶囊不越出海报边缘，文字也不被挤出胶囊。
    const overflowing = await page
      .getByRole("list", { name: "全部游戏" })
      .getByRole("listitem")
      .evaluateAll((posters) =>
        posters.flatMap((poster) => {
          const frame = poster.getBoundingClientRect();
          return [...poster.querySelectorAll("h3, a, button, [aria-disabled='true']")]
            .filter((element) => {
              const box = element.getBoundingClientRect();
              return (
                box.left < frame.left ||
                box.right > frame.right ||
                box.top < frame.top ||
                element.scrollWidth > element.clientWidth
              );
            })
            .map((element) => element.textContent);
        })
      );
    expect(overflowing).toEqual([]);

    // 页脚的友情链接名字完整显示，不被两栏挤成省略号。
    const clipped = await page
      .getByRole("navigation", { name: "友情链接" })
      .getByRole("link")
      .evaluateAll(
        (links) =>
          links.filter((link) => {
            const label = link.querySelector("span");
            return !label || label.scrollWidth > label.clientWidth;
          }).length
      );
    expect(clipped).toBe(0);
  }
});

test("明暗揭示还在播时点设置里的另一款主题，弹窗不关、这一下照常生效", async ({ page }) => {
  await page.goto("/");
  // 拉长揭示，让下一次点击一定落在播放途中，不随机器快慢时有时无
  await page.evaluate(() =>
    document.documentElement.style.setProperty("--motion-spring-settle-duration", "4s")
  );
  await page.getByRole("button", { name: /^设置$/ }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  const themes = dialog.getByRole("radiogroup", { name: "主题" });
  const other = themes.getByRole("radio", { checked: false }).first();
  const otherId = await other.getAttribute("value");
  // 原生 radio 视觉隐藏，点的是包着它的那颗选项
  const label = other.locator("xpath=..");
  await label.click({ trial: true });
  const box = await label.boundingBox();
  expect(box).not.toBeNull();

  await dialog.getByRole("radiogroup", { name: "明暗" }).getByText("深色", { exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-appearance-transition", "");
  // 不用 locator.click：它会等命中检测回到元素上（揭示播完）才点，测不到播放途中这一下
  await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2);

  await expect(dialog).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-theme", otherId ?? "");
  await expect(page.locator("html")).toHaveClass(/(^|\s)dark(\s|$)/);
});

test("下拉收起途中点别处照常生效、再点触发框能重开", async ({ page }) => {
  await page.goto("/abouts");
  // 拉长收起，让紧接着的点击一定落在收起途中
  await page.evaluate(() =>
    document.documentElement.style.setProperty("--motion-duration-instant", "3s")
  );
  // 展开时 Radix 给页面其余部分挂 aria-hidden，按角色找不到触发框，改按它指向的标签找
  const trigger = page.locator('[role="combobox"][aria-labelledby="credits-license-label"]');
  const search = page.getByRole("searchbox", { name: "搜索依赖" });
  const listbox = page.locator("[data-radix-popper-content-wrapper] > [role=listbox]");
  const center = async (locator: typeof trigger) => {
    const box = await locator.boundingBox();
    expect(box).not.toBeNull();
    return { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2 };
  };
  await trigger.scrollIntoViewIfNeeded();
  const at = await center(trigger);
  const searchAt = await center(search);

  await trigger.click();
  await expect(trigger).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Escape");
  await expect(listbox).toHaveAttribute("data-state", "closed");
  // 不用 locator.click：收起途中它会等命中检测落回元素上，测不到这一下
  await page.mouse.click(searchAt.x, searchAt.y);
  await expect(search).toBeFocused();
  await page.keyboard.type("react");
  await expect(search).toHaveValue("react");
  // 收起播完后焦点也不被拉回触发框
  await expect(listbox).toHaveCount(0);
  await expect(search).toBeFocused();

  await trigger.click();
  await expect(trigger).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Escape");
  await expect(listbox).toHaveAttribute("data-state", "closed");
  await page.mouse.click(at.x, at.y);
  await expect(trigger).toHaveAttribute("aria-expanded", "true");
  await expect(listbox).toHaveAttribute("data-state", "open");
});

test("landing and lobby stay within a mobile viewport", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");

  await expect(page.getByRole("heading", { name: "Baka Game" })).toBeVisible();
  expect(
    await page.evaluate(() => ({
      widthFits: document.documentElement.scrollWidth <= window.innerWidth,
      heightFits: document.documentElement.scrollHeight === window.innerHeight,
      overflow: getComputedStyle(document.documentElement).overflow,
    }))
  ).toEqual({ widthFits: true, heightFits: true, overflow: "hidden" });

  await page.getByRole("link", { name: /Who is Faker/ }).click();
  await expect(page.getByRole("heading", { name: "Who is Faker" })).toBeVisible();
  expect(
    await page.evaluate(() => ({
      widthFits: document.documentElement.scrollWidth <= window.innerWidth,
      heightFits: document.documentElement.scrollHeight === window.innerHeight,
      overflow: getComputedStyle(document.documentElement).overflow,
    }))
  ).toEqual({ widthFits: true, heightFits: true, overflow: "hidden" });
});

test("internal scrolling works without visible scrollbar chrome", async ({ page }) => {
  await page.goto("/");

  const result = await page.evaluate(() => {
    const probe = document.createElement("div");
    const content = document.createElement("div");
    probe.className = "scrollbar-hidden";
    probe.style.cssText =
      "position:fixed;inset:0 auto auto 0;width:100px;height:80px;overflow:auto";
    content.style.cssText = "width:240px;height:240px";
    probe.append(content);
    document.body.append(probe);

    probe.scrollTo({ left: probe.scrollWidth, top: probe.scrollHeight });
    const measurement = {
      scrollLeft: probe.scrollLeft,
      scrollTop: probe.scrollTop,
    };
    probe.remove();
    return measurement;
  });

  expect(result).toEqual({
    scrollLeft: 140,
    scrollTop: 160,
  });
});

test("拖过房间标题不选字，输入框和聊天正文仍能选择复制", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/songuessr");
  await page.getByPlaceholder("用户名").fill("拖选测试");
  await page.getByRole("button", { name: "创建房间" }).click();
  const name = "拖动不会选中房名";
  await page.getByPlaceholder("输入房间名称").fill(name);
  await page.getByRole("button", { name: "创建", exact: true }).click();
  // 房间还有供读屏用的标题，鼠标拖的是顶栏里可见的房名。
  const heading = page
    .locator("header [aria-hidden=true]")
    .and(page.getByText(name, { exact: true }));
  await expect(heading).toBeVisible();
  const dragText = async (locator: Locator) => {
    await locator.hover();
    const rect = await locator.evaluate((element) => {
      const text = document.createRange();
      text.selectNodeContents(element);
      return text.getBoundingClientRect().toJSON();
    });
    const y = rect.y + rect.height / 2;
    await page.mouse.move(rect.left + 1, y);
    await page.mouse.down();
    await page.mouse.move(rect.right - 1, y, { steps: 10 });
    await page.mouse.up();
    return page.evaluate(() => window.getSelection()?.toString());
  };
  expect(await dragText(heading)).toBe("");

  const input = page.getByPlaceholder("请输入文本");
  const message = "这段消息可以复制";
  await input.fill(message);
  await input.press("ControlOrMeta+a");
  expect(
    await input.evaluate((field: HTMLInputElement) =>
      field.value.slice(field.selectionStart!, field.selectionEnd!)
    )
  ).toBe(message);
  await page.getByRole("button", { name: "发送消息" }).click();
  const bubble = page.getByTestId("chat-message-bubble").filter({ hasText: message });
  await expect(bubble).toBeVisible();
  expect(await dragText(bubble)).toBe(message);
});

test("stickers load from stable paths and long chat messages stay inside both panels", async ({
  page,
}) => {
  const unique = Date.now().toString(36);
  const measureBubble = async (text: string) => {
    const bubble = page.getByTestId("chat-message-bubble").filter({ hasText: text }).last();
    await expect(bubble).toBeVisible();
    return bubble.evaluate((element) => {
      return {
        clientWidth: (element as HTMLElement).clientWidth,
        scrollWidth: (element as HTMLElement).scrollWidth,
      };
    });
  };

  await page.goto("/whoisfaker");
  await page.getByPlaceholder("用户名").fill(`长消息${unique}`);
  await page.getByRole("button", { name: "创建房间" }).click();
  await page.getByPlaceholder("输入房间名称").fill(`长消息房${unique}`);
  await page.getByRole("button", { name: "创建", exact: true }).click();

  const stickerResponse = page.waitForResponse((response) =>
    /\/stickers\/[0-9a-f]{24}\.(?:apng|gif|jpe?g|png|webp)$/.test(new URL(response.url()).pathname)
  );
  await page.getByRole("button", { name: "发送表情" }).click();
  const firstSticker = page.locator('img[src^="/stickers/"]').first();
  await expect(firstSticker).toBeVisible();
  expect((await stickerResponse).status()).toBe(200);
  expect(await firstSticker.getAttribute("src")).toMatch(
    /^\/stickers\/[0-9a-f]{24}\.(?:apng|gif|jpe?g|png|webp)$/
  );
  expect(
    await firstSticker.evaluate((image) => (image as HTMLImageElement).naturalWidth)
  ).toBeGreaterThan(0);
  await page.getByRole("button", { name: "发送表情" }).click();

  const whoMessage = "W".repeat(200);
  await page.getByPlaceholder("请输入文本").fill(whoMessage);
  await page.getByRole("button", { name: "发送消息" }).click();
  const whoMetrics = await measureBubble(whoMessage);
  expect(whoMetrics.scrollWidth).toBeLessThanOrEqual(whoMetrics.clientWidth + 1);

  await page.goto("/songuessr");
  await page.getByPlaceholder("用户名").fill(`歌聊${unique}`);
  await page.getByRole("button", { name: "创建房间" }).click();
  await page.getByPlaceholder("输入房间名称").fill(`歌聊房${unique}`);
  await page.getByRole("button", { name: "创建", exact: true }).click();

  const songMessage = "S".repeat(200);
  await page.getByPlaceholder("请输入文本").fill(songMessage);
  await page.getByRole("button", { name: "发送消息" }).click();
  const songMetrics = await measureBubble(songMessage);
  expect(songMetrics.scrollWidth).toBeLessThanOrEqual(songMetrics.clientWidth + 1);
});

test("two browser sessions can create and join the same server room", async ({
  isolatedContext,
  page,
}) => {
  const unique = Date.now().toString(36);
  const roomName = `E2E 集成房间 ${unique}`;
  const hostName = `房主${unique}`;
  const guestName = `访客${unique}`;

  await page.setViewportSize({ width: 1280, height: 400 });
  await page.goto("/whoisfaker");
  await page.getByPlaceholder("用户名").fill(hostName);
  await page.getByRole("button", { name: "创建房间" }).click();
  await page.getByPlaceholder("输入房间名称").fill(roomName);
  await page.getByRole("button", { name: "创建", exact: true }).click();

  await expect(page).toHaveURL(/\/whoisfaker\/room\/\d{4}$/);
  await expect(page.getByRole("heading", { name: roomName, exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "复制房间链接" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "复制", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "身份设置", exact: true }).click();
  await expect(page.getByText("卧底人数", { exact: true })).toBeVisible();
  await expectActionAreaScrollable(page);

  const roomId = page.url().split("/").at(-1);
  const guestContext = await isolatedContext();
  const guestPage = await guestContext.newPage();
  await guestPage.goto("/whoisfaker");
  await guestPage.getByPlaceholder("用户名").fill(guestName);
  await guestPage.getByRole("button", { name: new RegExp(roomName) }).click();

  await expect(guestPage).toHaveURL(new RegExp(`/whoisfaker/room/${roomId}$`));
  await expect(guestPage.getByRole("heading", { name: roomName, exact: true })).toBeVisible();
  await expect(guestPage.getByRole("button", { name: "复制房间链接" })).toHaveCount(0);
  await expect(guestPage.getByRole("button", { name: "复制", exact: true })).toBeVisible();
  await expect(page.getByText(guestName, { exact: true })).toBeVisible();
  await closeIsolatedContext(guestContext);
});

test("独自一人在旁观动画途中切回，自己的玩家行仍然可见", async ({ page }) => {
  const unique = Date.now().toString(36);
  const name = `独自${unique}`;
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/whoisfaker");
  await page.getByPlaceholder("用户名").fill(name);
  await page.getByRole("button", { name: "创建房间" }).click();
  await page.getByRole("button", { name: "创建", exact: true }).click();
  await expect(page).toHaveURL(/\/whoisfaker\/room\/\d{4}$/);
  const row = page.getByText(name, { exact: true });
  await expect(row).toBeVisible();
  // 抓住此刻这一行的节点：下面的中间态必须发生在「旧行」身上，新入场那一行同样半透明，按文本读分不开。
  const oldRow = await row.elementHandle();
  if (!oldRow) throw new Error("找不到本人的玩家行");
  // 等进房的入场动画落定，下面的切换才是「第一次」换组：以本行连同祖先完全不透明为准，
  // 不睡固定时长——慢机器上 1 秒可能不够，快机器上又白等。
  await expect
    .poll(
      () =>
        row.evaluate((element) => {
          for (let node: Element | null = element; node; node = node.parentElement)
            if (getComputedStyle(node).opacity !== "1") return false;
          return true;
        }),
      { message: "进房的入场动画没有落定：本行或其祖先仍未完全不透明" }
    )
    .toBe(true);

  await stretchFadeOut(page, name);
  await page.getByRole("button", { name: "加入旁观" }).click();
  // 旧行淡出播到一半时切回来，正是会把行「复活」成透明态的时机。
  // 中间态实测出来才点，读不到就显式失败：这样快慢两种机器上跑的都是同一次竞争，不是某台机器的运气。
  await page.getByRole("button", { name: "取消旁观" }).waitFor({ state: "attached" });
  await expect
    .poll(() => exitState(oldRow), {
      message: "没捕获到旧玩家行的淡出中间态：本例退化成「切旁观再切回」的正例，没测到竞争",
    })
    .toBe("exiting");
  // 此刻按钮正被 layout 动画在「玩家」与「旁观」两组之间搬运：force 点击按动画中的
  // 包围盒取坐标，CI 上连续三次都点空。用例要的是「淡出到一半时点得进去」这件事，
  // 不是像素命中，所以直接派发元素自身的 click()——disabled 时它同样不会触发。
  await page
    .getByRole("button", { name: "取消旁观" })
    .evaluate((element) => (element as HTMLElement).click());
  await expect(page.getByRole("button", { name: "加入旁观" })).toBeVisible();
  // 旧行淡出卸载后只剩一行，且它连同祖先都完全不透明。
  await expect
    .poll(() =>
      row.evaluateAll((elements) =>
        elements.map((element) => {
          for (
            let node: HTMLElement | null = element as HTMLElement;
            node;
            node = node.parentElement
          ) {
            if (getComputedStyle(node).opacity !== "1") return false;
          }
          return true;
        })
      )
    )
    .toEqual([true]);
});

test("empty description history keeps the player pane width after a direct voting jump", async ({
  page,
}) => {
  const unique = Date.now().toString(36);
  await page.setViewportSize({ width: 1440, height: 900 });
  // 直链用小写房号：测试房号大小写不敏感，客户端必须归一成服务端的规范房号后再入房。
  await page.goto("/whoisfaker/room/oblivionis");
  await page.getByPlaceholder("用户名").fill(`历史测试${unique}`);
  await page.getByRole("button", { name: "进入房间" }).click();
  await expect(page.getByText("#Oblivionis")).toBeVisible();

  const addBot = page.getByRole("button", { name: "添加一个测试人机" });
  await page.getByRole("button", { name: "等待中", exact: true }).click();
  await removeAllTestBots(page);
  for (let index = 0; index < 4; index += 1) await addBot.click();

  await page.getByRole("button", { name: "投票阶段", exact: true }).click();
  await expect(page.getByRole("heading", { name: "投票阶段", exact: true })).toBeVisible();

  const playerPane = page.locator("section > aside").first();
  const roomSection = playerPane.locator("..");
  const playerSpacer = playerPane.locator("xpath=preceding-sibling::div[1]");
  const collapsedWidths = await Promise.all([
    playerPane.evaluate((element) => element.getBoundingClientRect().width),
    playerSpacer.evaluate((element) => element.getBoundingClientRect().width),
  ]);
  expect(Math.abs(collapsedWidths[0] - collapsedWidths[1])).toBeLessThan(1);
  await page.getByRole("button", { name: "展开发言历史" }).click();
  await expect(page.getByRole("button", { name: "收起发言历史" })).toBeVisible();
  await expect
    .poll(async () => {
      const [paneWidth, sectionWidth] = await Promise.all([
        playerPane.evaluate((element) => element.getBoundingClientRect().width),
        roomSection.evaluate((element) => element.getBoundingClientRect().width),
      ]);
      return Math.abs(paneWidth - sectionWidth);
    })
    .toBeLessThan(1);
});

test("a decisive vote shows the eliminated player before game over", async ({
  isolatedContext,
  page,
  pageQuality,
}) => {
  // 本用例是本套件里最重的一条：5 个浏览器上下文跑完整的建房 → 分配身份 → 描述 → 投票 → 结算。
  // 游戏最少需要 4 名玩家，上下文数量已无法再减，只能靠并行加入与资源屏蔽提速。
  // CI 的 2 核 runner 比本地慢约 6 倍，180 秒预算实测三次全超（全部步骤都满足、
  // 纯粹是累积耗时，无死锁），因此 CI 预算放宽到 300 秒，本地保持 180 秒。
  test.setTimeout(process.env.CI ? 300_000 : 180_000);
  const unique = Date.now().toString(36);
  const hostName = `结算主持${unique}`;
  const playerNames = Array.from({ length: 4 }, (_, index) => `结算玩家${index + 1}-${unique}`);
  const playerContexts: BrowserContext[] = [];
  // 屏蔽图片/字体/音视频：本用例断言只依赖 DOM 结构与文本，CI 的 2 核 runner
  // 上 5 个页面重复加载这些静态资源是显著的纯开销。
  const trimHeavyAssets = (target: Page) => {
    // 这些 abort 是测试自己的手段，随之而来的资源加载失败不算页面缺陷；其余守卫照常生效。
    pageQuality.muteResourceNoise(target);
    void target
      .context()
      .route(/\.(png|jpe?g|gif|webp|avif|svg|woff2?|otf|ttf|mp3|mp4|webm)(\?.*)?$/, (route) =>
        isLoopbackUrl(route.request().url()) ? route.abort() : route.fallback()
      );
  };

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  trimHeavyAssets(page);
  await page.goto("/whoisfaker");
  await page.getByPlaceholder("用户名").fill(hostName);
  await page.getByRole("button", { name: "创建房间" }).click();
  await page.getByPlaceholder("输入房间名称").fill(`结算展示房${unique}`);
  await page.getByRole("button", { name: "创建", exact: true }).click();
  await expect(page).toHaveURL(/\/whoisfaker\/room\/\d{4}$/);
  const roomUrl = page.url();

  try {
    // 4 名玩家并行建房加入：各自的页面与会话完全独立，是真实多人场景，
    // 串行加载 4 个生产 bundle 在 CI 上光加入就要消耗 1 分钟以上。
    // map 保序，playerPages[i] 对应 playerNames[i]。
    const playerPages = await Promise.all(
      playerNames.map(async (playerName) => {
        const context = await isolatedContext({ reducedMotion: "reduce" });
        playerContexts.push(context);
        const playerPage = await context.newPage();
        trimHeavyAssets(playerPage);
        await playerPage.goto(roomUrl);
        await playerPage.getByPlaceholder("用户名").fill(playerName);
        await playerPage.getByRole("button", { name: "进入房间" }).click();
        await playerPage.getByRole("button", { name: "准备", exact: true }).click();
        return playerPage;
      })
    );

    await expect(page.getByRole("button", { name: "开始游戏", exact: true })).toBeEnabled();
    await page.getByRole("button", { name: "开始游戏", exact: true }).click();
    await expect(page.getByRole("heading", { name: "指定主持人" })).toBeVisible();
    await page.getByRole("button", { name: hostName, exact: true }).click();
    await expect(page.getByRole("heading", { name: "指定主持人" })).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "提交词语" })).toBeVisible();
    await expect(page.getByRole("button", { name: "确认提交" })).toBeVisible();

    const fillInput = async (placeholder: string, value: string) => {
      const input = page.getByPlaceholder(placeholder);
      await expect(input).toBeVisible();
      await expect
        .poll(async () => {
          await input.fill(value);
          return input.inputValue();
        })
        .toBe(value);
    };

    await fillInput("输入平民获得的词语", "苹果");
    await fillInput("输入卧底获得的词语", "香蕉");

    await page.getByRole("switch").click();
    const firstRoleGroup = page.getByRole("radiogroup", { name: `为 ${playerNames[0]} 分配身份` });
    await expect(firstRoleGroup).toBeVisible();
    for (const [index, playerName] of playerNames.entries()) {
      const roleGroup = page.getByRole("radiogroup", { name: `为 ${playerName} 分配身份` });
      // 分段控件的单选框藏在可见标签下面，点标签选中。
      await roleGroup.getByText(index === 0 ? "卧底" : "平民", { exact: true }).click();
    }

    await expect(page.getByPlaceholder("输入平民获得的词语")).toHaveValue("苹果");
    await expect(page.getByPlaceholder("输入卧底获得的词语")).toHaveValue("香蕉");
    await page.getByRole("button", { name: "确认提交" }).click();
    await expect(page.getByRole("heading", { name: "描述阶段" })).toBeVisible();

    // 提交不限座位顺序（服务端只查存活与去重），但其他玩家的提交会触发快照
    // 广播与输入区重渲染，单次「输入→点击」可能恰好落在重渲染窗口里丢失。
    // 因此用轮询整段重试，直到该玩家输入区消失（提交成功）为止。
    // 另外首日描述阶段会自动揭词（居中背板 + 全屏 blur，约数秒后收回），
    // click 若恰好撞进背板动画窗口会长期不满足 stable/enabled——必须给每个
    // 操作设短超时，让 poll 能进入下一轮；否则单次 click 会把整个 predicate 挂死。
    for (const [index, playerPage] of playerPages.entries()) {
      await expect(playerPage.getByRole("heading", { name: "描述阶段" })).toBeVisible();
      await expect
        .poll(
          async () => {
            try {
              const descInput = playerPage.getByPlaceholder("输入你的描述...");
              if ((await descInput.count()) === 0) return true;
              await descInput.fill(`描述${index + 1}`, { timeout: 2_500 });
              const send = playerPage.getByRole("button", { name: "发送", exact: true });
              if (!(await send.isEnabled())) return false;
              await send.click({ timeout: 2_500 });
              return (await descInput.count()) === 0;
            } catch {
              return false;
            }
          },
          { timeout: 60_000, intervals: [500] }
        )
        .toBe(true);
    }

    await page.getByRole("button", { name: "进入投票阶段" }).click();
    await expect(page.getByRole("heading", { name: "投票阶段", exact: true })).toBeVisible();

    // 投票同为互不依赖的独立操作，真实场景即同时进行；投票界面的快照更新
    // 同样可能打断单次点击，轮询到「已完成投票」出现为止。click 同样必须
    // 设短超时防止单次 action 把整个 predicate 挂死（与描述段同理）。
    await Promise.all(
      playerPages.map(async (playerPage, index) => {
        const targetName = index === 0 ? playerNames[1]! : playerNames[0]!;
        await expect
          .poll(
            async () => {
              try {
                const done = playerPage.getByText("已完成投票", { exact: true });
                if ((await done.count()) > 0) return true;
                const target = playerPage.getByRole("button", { name: targetName, exact: true });
                if ((await target.count()) === 0) return false;
                await target.click({ timeout: 2_500 });
                return (await done.count()) > 0;
              } catch {
                return false;
              }
            },
            { timeout: 60_000, intervals: [500] }
          )
          .toBe(true);
      })
    );

    await page.getByRole("button", { name: "结算投票" }).click();
    // 结算投票后先停在「投票结果」反馈阶段，由主持人点「查看结算」才推进到结算页。
    const viewSettlement = page.getByRole("button", { name: "查看结算" });
    await expect(viewSettlement).toBeVisible();
    await viewSettlement.click();
    await expect(page.getByText("好人阵营胜利", { exact: true })).toBeVisible();
    await expect(page.getByLabel("已出局")).toHaveCount(1);
  } finally {
    await Promise.all(playerContexts.map(closeIsolatedContext));
  }
});

/** 只替换第三方歌单查询。设置保存、快照和访客同步均由本地服务处理。 */
async function stubSongPlaylistLookup(page: Page) {
  await page.routeWebSocket(e2e.isGameSocket, (socket) => {
    const server = socket.connectToServer();
    socket.onMessage((message) => {
      const command: { type: string; id: string; payload: { value: string } } | undefined =
        typeof message === "string" ? JSON.parse(message) : undefined;
      if (command?.type !== "song.music.playlist.resolve") {
        server.send(message);
        return;
      }
      const id = command.payload.value;
      socket.send(
        JSON.stringify({
          type: "ack",
          id: command.id,
          requestType: command.type,
          payload: { playlist: { id, name: `合辑${id}`, songCount: 3 } },
        })
      );
    });
  });
}

test("two browser sessions can create and join a Songuessr room", async ({
  isolatedContext,
  page,
}) => {
  const unique = Date.now().toString(36);
  const roomName = `E2E 音乐房间 ${unique}`;
  const hostName = `歌房主${unique}`;
  const guestName = `歌访客${unique}`;

  await stubSongPlaylistLookup(page);
  await page.setViewportSize({ width: 1280, height: 400 });
  await page.goto("/songuessr");
  await page.getByPlaceholder("用户名").fill(hostName);
  await page.getByRole("button", { name: "创建房间" }).click();
  await page.getByPlaceholder("输入房间名称").fill(roomName);
  await page.getByRole("button", { name: "创建", exact: true }).click();

  await expect(page).toHaveURL(/\/songuessr\/room\/\d{4}$/);
  await expect(page.getByRole("heading", { name: roomName, exact: true })).toBeVisible();
  await expect(page.locator("header").first()).toBeVisible();
  await expect(page.locator("main").first()).toBeVisible();
  await expect(page.locator("aside").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "复制房间链接" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "复制", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "题目设置", exact: true }).click();
  await expect(page.getByText("自动轮流出题", { exact: true })).toBeVisible();
  await expectActionAreaScrollable(page);

  const roomId = page.url().split("/").at(-1);
  const guestContext = await isolatedContext();
  const guestPage = await guestContext.newPage();
  await guestPage.goto("/songuessr");
  await guestPage.getByPlaceholder("用户名").fill(guestName);
  await guestPage.getByRole("button", { name: new RegExp(roomName) }).click();

  await expect(guestPage).toHaveURL(new RegExp(`/songuessr/room/${roomId}$`));
  await expect(guestPage.getByRole("heading", { name: roomName, exact: true })).toBeVisible();
  await expect(guestPage.getByRole("button", { name: "复制房间链接" })).toHaveCount(0);
  await expect(guestPage.getByRole("button", { name: "复制", exact: true })).toBeVisible();
  await expect(page.getByText(guestName, { exact: true })).toBeVisible();
  await test.step("房主追加和移除两组歌单，访客同步看到只读列表", async () => {
    await page
      .getByRole("radiogroup", { name: "出题方式" })
      .getByText("自动出题", { exact: true })
      .click();
    await guestPage.getByRole("button", { name: "题目设置", exact: true }).click();
    const guestChip = (id: string) => guestPage.getByText(`合辑${id} · 3 首`, { exact: true });
    for (const [name, ids] of [
      ["出题歌单", ["11", "12"]],
      ["屏蔽歌单", ["21", "22"]],
    ] as const) {
      const input = page.getByRole("textbox", { name });
      for (const id of ids) {
        await input.fill(id);
        await input.press("Enter");
        await expect(input).toHaveValue("");
      }
      for (const id of ids) await expect(guestChip(id)).toBeVisible();
      await expect(guestPage.getByRole("textbox", { name })).toHaveCount(0);
    }
    await page.getByRole("button", { name: "移除歌单 合辑11" }).click();
    await page.getByRole("button", { name: "取消屏蔽歌单 合辑21" }).click();
    for (const id of ["11", "21"]) await expect(guestChip(id)).toHaveCount(0);
    for (const id of ["12", "22"]) await expect(guestChip(id)).toBeVisible();
  });
  await closeIsolatedContext(guestContext);
});

test("Songuessr direct room URL creates the room and leaving returns cleanly", async ({ page }) => {
  // 只替换必须访问真实网易云的二维码创建/轮询；房间与其余命令仍走隔离真实服务。
  let qrCreates = 0;
  await page.routeWebSocket(e2e.isGameSocket, (socket) => {
    const server = socket.connectToServer();
    socket.onMessage((message) => {
      if (typeof message !== "string") {
        server.send(message);
        return;
      }
      const command = JSON.parse(message) as { type: string; id: string };
      let payload: unknown;
      if (command.type === "song.auth.qr.create") {
        qrCreates += 1;
        payload = {
          key: "e2e-qr",
          qrImage: "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
        };
      } else if (command.type === "song.auth.qr.check") {
        payload = { status: "waiting", message: "隔离夹具等待扫码" };
      } else {
        server.send(message);
        return;
      }
      socket.send(
        JSON.stringify({ type: "ack", id: command.id, requestType: command.type, payload })
      );
    });
  });
  const roomId = String(1_000 + (Date.now() % 8_900));
  const userName = `直链玩家${Date.now().toString(36)}`;

  await page.goto(`/songuessr/room/${roomId}`);
  await expect(page.getByRole("heading", { name: "设置用户名" })).toBeVisible();
  await page.getByPlaceholder("用户名").fill(userName);
  await page.getByRole("button", { name: "进入房间" }).click();

  await expect(page).toHaveURL(new RegExp(`/songuessr/room/${roomId}$`));
  await expect(page.getByRole("heading", { name: `${userName}的房间`, exact: true })).toBeVisible();
  await expect(page.getByRole("slider", { name: "播放音量" })).toBeVisible();
  await page.getByRole("button", { name: /音乐账号配置/ }).click();
  const qrImage = page.getByAltText("网易云登录二维码");
  await expect(qrImage).toBeVisible();
  await expect
    .poll(() => qrImage.evaluate((image: HTMLImageElement) => image.naturalWidth))
    .toBeGreaterThan(0);
  expect(qrCreates).toBe(1);
  await expect(page.getByText(/房间不会保存账号信息/)).toBeVisible();

  await page.getByRole("button", { name: "离开房间" }).click();
  await expect(page).toHaveURL(/\/songuessr$/);
  await expect(page.getByText(/会话.*失效|会话令牌无效/)).toHaveCount(0);
});

test("private Songuessr rooms stay listed and direct links request the password", async ({
  isolatedContext,
  page,
}) => {
  const unique = Date.now().toString(36);
  const roomName = `私密音乐房 ${unique}`;
  const password = `pw-${unique}`;

  await page.goto("/songuessr");
  await page.getByPlaceholder("用户名").fill(`私密房主${unique}`);
  await page.getByRole("button", { name: "创建房间" }).click();
  const createDialog = page.getByRole("dialog");
  await createDialog.getByPlaceholder("输入房间名称").fill(roomName);
  await createDialog.locator('button[role="switch"]').first().click();
  await createDialog.getByPlaceholder("设置房间密码").fill(password);
  await createDialog.getByRole("button", { name: "创建", exact: true }).click();
  await expect(page).toHaveURL(/\/songuessr\/room\/\d{4}$/);
  await expect(page.getByRole("heading", { name: roomName, exact: true })).toBeVisible();
  const roomId = page.url().split("/").at(-1)!;

  const guestContext = await isolatedContext();
  const guestPage = await guestContext.newPage();
  await guestPage.goto("/songuessr");
  await guestPage.getByPlaceholder("用户名").fill(`私密访客${unique}`);
  await expect(guestPage.getByText(roomName, { exact: true })).toBeVisible();
  await guestPage.goto(`/songuessr/room/${roomId}`);
  await expect(guestPage.getByRole("heading", { name: "输入房间密码" })).toBeVisible();
  await guestPage.getByPlaceholder("请输入密码").fill(password);
  await guestPage.getByRole("button", { name: "加入房间" }).click();
  await expect(guestPage).toHaveURL(new RegExp(`/songuessr/room/${roomId}$`));
  await expect(guestPage.getByRole("heading", { name: roomName, exact: true })).toBeVisible();
  await closeIsolatedContext(guestContext);
});

test("Songuessr test room exposes bots and guests can switch to spectator", async ({
  isolatedContext,
  page,
}) => {
  const unique = Date.now().toString(36);
  await page.goto("/songuessr/room/Oblivionis");
  await expect(page.getByRole("heading", { name: "设置用户名" })).toBeVisible();
  await page.getByPlaceholder("用户名").fill(`测试房主${unique}`);
  await page.getByRole("button", { name: "进入房间" }).click();
  await expect(page.getByText("测试控制器", { exact: true })).toBeVisible();

  await removeAllTestBots(page);
  await page.getByRole("button", { name: "添加一个测试人机" }).click();
  await expect(page.getByLabel("测试人机", { exact: true })).toHaveCount(1);

  const guestContext = await isolatedContext();
  const guestPage = await guestContext.newPage();
  await guestPage.goto("/songuessr/room/Oblivionis");
  await guestPage.getByPlaceholder("用户名").fill(`旁观访客${unique}`);
  await guestPage.getByRole("button", { name: "进入房间" }).click();
  await guestPage.getByRole("button", { name: "加入旁观" }).click();
  await expect(guestPage.getByRole("button", { name: "取消旁观" })).toBeVisible();
  await expect(page.getByText(`旁观访客${unique}`, { exact: true }).first()).toBeVisible();
  await closeIsolatedContext(guestContext);
});

test("大厅卡片在亮暗移动桌面均不透光、人数用等宽数字且不溢出", async ({ page }) => {
  await page.routeWebSocket(e2e.isGameSocket, (socket) => {
    socket.onMessage((message) => {
      const command = JSON.parse(String(message)) as { id: string; type: string };
      // 这套夹具里没有真实服务端：按旧服务端回「不认识」，页面走无身份路径，大厅不受影响。
      if (command.type.startsWith("site.session.")) {
        socket.send(
          JSON.stringify({
            type: "error",
            id: command.id,
            error: { code: "UNKNOWN_MESSAGE_TYPE", message: "未知的消息类型" },
          })
        );
        return;
      }
      // 站点通道与猜歌共用 /api/ws：这套夹具只关心大厅列表，站点订阅照常回执。
      if (command.type === "site.subscribe") {
        socket.send(
          JSON.stringify({
            type: "ack",
            id: command.id,
            requestType: command.type,
            payload: { subscribed: true },
          })
        );
        socket.send(
          JSON.stringify({ type: "event", event: "site.agents", payload: { agents: [] } })
        );
        return;
      }
      if (command.type !== "song.lobby.subscribeRooms")
        throw new Error(`Unexpected fixture command: ${command.type}`);
      socket.send(
        JSON.stringify({ type: "ack", id: command.id, requestType: command.type, payload: {} })
      );
      socket.send(
        JSON.stringify({
          type: "event",
          event: "song.lobby.rooms",
          payload: [
            {
              roomId: "8629",
              name: "长房间名称与人数排版浏览器验收".repeat(3),
              phase: "playing",
              playerCount: 2,
              spectatorCount: 13,
              onlineCount: 15,
              visibility: "public",
              hasPassword: true,
              allowSpectators: true,
            },
            {
              roomId: "1234",
              name: "等待房",
              phase: "waiting",
              playerCount: 15,
              spectatorCount: 0,
              onlineCount: 15,
              visibility: "public",
              hasPassword: false,
              allowSpectators: false,
            },
          ],
        })
      );
    });
  });
  for (const theme of ["light", "dark"]) {
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await page.addInitScript((theme) => localStorage.setItem("bakagame-theme", theme), theme);
      await page.goto("/songuessr");
      await page.evaluate(
        (theme) => document.documentElement.classList.toggle("dark", theme === "dark"),
        theme
      );
      const card = page.getByRole("button", { name: /长房间名称与人数排版浏览器验收/ });
      await expect(card).toBeVisible();
      await expect
        .poll(() =>
          assertLobbyRendering(card).then(
            () => true,
            () => false
          )
        )
        .toBe(true);
      await card.hover();
      await expect
        .poll(() =>
          assertLobbyRendering(card).then(
            () => true,
            () => false
          )
        )
        .toBe(true);
      // 猜歌大厅只给听歌识番挂题型标签，默认的听歌识曲不标。
      await expect(card).toHaveText(
        "长房间名称与人数排版浏览器验收".repeat(3) + "房间号 8629游戏中可旁观2 人 · 13 旁观"
      );
    }
  }
  // 故意破坏实际渲染，验证同一个检查能检出透明背景与溢出；不以类名存在作为通过条件。
  const card = page.getByRole("button", { name: /长房间名称与人数排版浏览器验收/ });
  const transparency = await page.addStyleTag({
    content: "* { background-color: transparent !important; }",
  });
  await expect
    .poll(() =>
      assertLobbyRendering(card).then(
        () => "passed",
        (error: Error) => error.message
      )
    )
    .toBe("Lobby card background is translucent");
  await transparency.evaluate((element) => element.parentNode?.removeChild(element));
  await expect
    .poll(() =>
      assertLobbyRendering(card).then(
        () => true,
        () => false
      )
    )
    .toBe(true);
  // 直接改这张卡片自己的样式：不依赖它是哪种元素、带不带角色属性。
  await card.evaluate((element: HTMLElement) => {
    element.style.setProperty("background-color", "white", "important");
    element.style.setProperty("min-width", "2000px", "important");
  });
  await expect
    .poll(() =>
      assertLobbyRendering(card).then(
        () => "passed",
        (error: Error) => error.message
      )
    )
    .toBe("Lobby card overflows its viewport");
});
