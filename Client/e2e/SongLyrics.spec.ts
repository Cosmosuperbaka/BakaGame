import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures/Isolation";
import type { SongClipSelectorFixtureProps, SongLyricsFixtureProps } from "./fixtures/SongLyrics";
import type { SongLyricLine } from "@bakagame/shared";

declare global {
  interface Window {
    lyricsFixture: {
      selectors: { line: string; mainLine: string; subLine: string; background: string };
      render(props: SongLyricsFixtureProps): void;
      renderSelector(props: SongClipSelectorFixtureProps): void;
      time(ms: number, playing: boolean): void;
      stall(stalled: boolean): void;
      updates(): number;
      picks(): number[];
    };
  }
}

const lines: SongLyricLine[] = Array.from({ length: 8 }, (_, index) => ({
  time: 35000 + index * 4000,
  endTime: 39000 + index * 4000,
  text: `夜空に浮かぶ星たち 静寂を切り裂いていく ${index + 1}`,
  translatedLyric: "浮现在夜空中的群星点点 将这无尽的寂静一点点撕裂开来",
}));

const selectorLines: SongLyricLine[] = lines.map((line, index) => {
  const translated = index % 3 !== 1;
  return {
    ...line,
    text: `${line.text}，即使为了选取显示更长的正文也不移动`,
    translatedLyric: translated ? line.translatedLyric : "",
    romanLyric: translated
      ? ""
      : "yo zo ra ni u ka bu ho shi ta chi shi ji ma wo ki ri sa i te i ku",
    words:
      index % 2 === 0
        ? [
            {
              startTime: line.time,
              endTime: line.time + 1800,
              word: "夜空に浮かぶ",
              romanWord: translated ? "" : "yo zo ra ni u ka bu",
            },
            {
              startTime: line.time + 1800,
              endTime: line.endTime,
              word: "星たち",
              romanWord: translated ? "" : "ho shi ta chi",
            },
          ]
        : undefined,
  };
});

async function render(page: Page, props: SongLyricsFixtureProps) {
  await page.evaluate((props) => window.lyricsFixture.render(props), props);
  await expect(page.locator(".baka-lyric-host")).toHaveAttribute("data-ready", "true");
}

async function renderSelector(page: Page, props: SongClipSelectorFixtureProps) {
  await page.evaluate((props) => window.lyricsFixture.renderSelector(props), props);
  await expect(page.locator(".baka-clip-lyric-host")).toHaveAttribute("data-ready", "true");
}

async function expectOverviewFits(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(() => {
        const host = document.querySelector<HTMLElement>(".baka-lyric-host")!;
        const groups = [...host.querySelectorAll<HTMLElement>(window.lyricsFixture.selectors.line)];
        const box = host.getBoundingClientRect();
        const top = groups[0].getBoundingClientRect().top - box.top;
        const bottom = box.bottom - groups.at(-1)!.getBoundingClientRect().bottom;
        return Math.abs(top) < 1 && bottom >= -1 && bottom < 2;
      })
    )
    .toBe(true);
  const gap = await page.evaluate(() => {
    const host = document.querySelector<HTMLElement>(".baka-lyric-host")!;
    const groups = [...host.querySelectorAll<HTMLElement>(window.lyricsFixture.selectors.line)];
    return host.getBoundingClientRect().bottom - groups.at(-1)!.getBoundingClientRect().bottom;
  });
  expect(gap).toBeGreaterThanOrEqual(-1);
  expect(gap).toBeLessThan(2);
}

/** 首行逐字遮罩的时钟：内核用自由运行的 Web Animation 驱动，读它才知道遮罩实际走到哪。 */
const readFirstLineMask = (page: Page) =>
  page.evaluate(() => {
    const host = document.querySelector<HTMLElement>(".baka-lyric-host, .baka-clip-lyric-host")!;
    const line = host.querySelector<HTMLElement>(
      window.lyricsFixture.selectors.mainLine
    )!.parentElement!;
    const animation = [line, ...line.querySelectorAll<HTMLElement>("*")]
      .flatMap((element) => element.getAnimations())
      .find((item) => item.id.startsWith("fade-word"));
    return {
      time: Number(animation?.currentTime ?? -1),
      state: animation?.playState ?? "none",
      active: line.className.includes("active"),
    };
  });

/**
 * 等一个读数停下来：相隔一小段时间的两次读取相差不到半个像素。
 * 代替「睡一段固定时间等动画落位」：机器慢的时候固定时长不够，快的时候白等。
 */
async function waitUntilStill(page: Page, read: () => Promise<number>) {
  const deadline = Date.now() + 10_000;
  let previous = await read();
  for (;;) {
    await page.waitForTimeout(150);
    const next = await read();
    if (Math.abs(next - previous) < 0.5) return;
    if (Date.now() > deadline) throw new Error("读数在 10 秒内没有停下来");
    previous = next;
  }
}

function expectLineCentered(page: Page, index: number) {
  return expect
    .poll(() =>
      page.evaluate((index) => {
        const viewport = document.querySelector<HTMLElement>(".baka-lyric-viewport")!;
        const center = viewport.getBoundingClientRect().top + viewport.clientHeight / 2;
        const rows = viewport.querySelectorAll<HTMLElement>(window.lyricsFixture.selectors.line);
        const line = rows[index].getBoundingClientRect();
        return Math.abs(line.top + line.height / 2 - center);
      }, index)
    )
    .toBeLessThan(6);
}

const clipScrollTop = (page: Page) => () =>
  page.getByTestId("song-clip-lyric-scroll").evaluate((element) => element.scrollTop);

test.beforeEach(async ({ page }) => {
  page.on("pageerror", (error) => {
    throw error;
  });
  page.on("console", (message) => {
    if (message.type() === "error") throw new Error(message.text());
  });
  await page.goto("/e2e/fixtures/SongLyrics.html");
  await page.waitForFunction(() => Boolean(window.lyricsFixture));
});

for (const width of [390, 820, 1280]) {
  test(`${width}px 翻译、注音、和声与长句的总览完整贴合`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    for (const variant of [
      [{ time: 35000, endTime: 39000, text: "短句" }],
      lines,
      lines.map((line) => ({
        ...line,
        translatedLyric: "",
        romanLyric: "yo zo ra ni u ka bu ho shi ta chi shi ji ma wo ki ri sa i te i ku",
      })),
      lines.map((line) => ({
        ...line,
        translatedLyric: "",
        words: [
          {
            startTime: line.time,
            endTime: line.time + 2000,
            word: "夜空に浮かぶ",
            romanWord: "yo zo ra ni u ka bu",
          },
          {
            startTime: line.time + 2000,
            endTime: line.endTime,
            word: "星たち",
            romanWord: "ho shi ta chi",
          },
        ],
      })),
      lines.flatMap((line) => [
        line,
        {
          ...line,
          time: line.time + 200,
          endTime: line.endTime - 200,
          text: "和声が遠くまで響き続ける",
          isBG: true,
        },
      ]),
      lines.map((line, index) => ({ ...line, isDuet: index % 2 === 1 })),
    ]) {
      await render(page, { lines: variant, audioPlaybackState: "completed" });
      await expectOverviewFits(page);
    }
    // 首次测量结束之后再改变字号，必须仍能响应，不得锁死旧高度。
    await page.evaluate(() => {
      document.documentElement.style.fontSize = "24px";
    });
    await expectOverviewFits(page);
  });
}

test("结束、缩小下移与快速重播均保持原节点和连续位置", async ({ page }) => {
  await render(page, { lines, audioPlaybackState: "playing" });
  const activeIndex = 6;
  const endTime = lines[activeIndex].endTime - 500;
  await page.evaluate((time) => window.lyricsFixture.time(time, true), endTime);
  // 两次坐标相同也可能是原生动画尚未开始；先确认歌词已经滚到当前句。
  await expectLineCentered(page, activeIndex);
  const result = await page.evaluate(async (endTime) => {
    const host = document.querySelector<HTMLElement>(".baka-lyric-host")!;
    const player = host.firstElementChild!;
    const groups = [...host.querySelectorAll<HTMLElement>(window.lyricsFixture.selectors.line)];
    const last = groups.at(-1)!;
    const read = () => ({
      y: last.getBoundingClientRect().y,
      height: host.clientHeight,
      scale: new DOMMatrix(getComputedStyle(player).transform).a,
    });
    const holdMidpoint = () => {
      const transforms = [player, ...groups]
        .flatMap((element) => element.getAnimations())
        .filter(
          ({ effect }) =>
            effect instanceof KeyframeEffect &&
            effect.getKeyframes().some((keyframe) => typeof keyframe.transform === "string")
        );
      // 采样真实 WAAPI 变换的中点，不依赖机器在 420ms 内画了几帧。
      for (const animation of transforms) {
        animation.pause();
        animation.currentTime = Number(animation.effect!.getComputedTiming().endTime) / 2;
      }
      return transforms;
    };
    const before = read();
    window.lyricsFixture.time(endTime, false);
    const paused = read();
    window.lyricsFixture.render({ audioPlaybackState: "completed" });
    const start = read();
    const transforms = holdMidpoint();
    const middle = read();
    for (const animation of transforms) animation.play();
    await Promise.all(transforms.map((animation) => animation.finished));
    const end = read();

    // 回到播放的变换确实进行到中点时再次结束，验证反向接续。
    window.lyricsFixture.time(34000, true);
    window.lyricsFixture.render({ audioPlaybackState: "playing" });
    holdMidpoint();
    const replayBefore = read();
    window.lyricsFixture.render({ audioPlaybackState: "completed" });
    const replayAfter = read();
    const stable = groups.every((group) => group.isConnected);
    return { before, paused, start, middle, end, stable, replayBefore, replayAfter };
  }, endTime);
  expect(result.stable).toBe(true);
  expect(result.paused.y).toBeCloseTo(result.before.y, 1);
  expect(result.start.y).toBeCloseTo(result.before.y, 1);
  expect(result.end.y).toBeGreaterThan(result.start.y + 50);
  expect(result.middle.y).toBeGreaterThan(result.start.y);
  expect(result.middle.y).toBeLessThan(result.end.y);
  expect(result.middle.scale).toBeGreaterThan(0.921);
  expect(result.middle.scale).toBeLessThan(0.999);
  expect(result.middle.height).toBe(result.start.height);
  expect(result.end.height).toBe(result.start.height);
  expect(result.replayBefore.scale).toBeGreaterThan(0.921);
  expect(result.replayBefore.scale).toBeLessThan(0.999);
  expect(result.replayAfter.y).toBeCloseTo(result.replayBefore.y, 1);
  expect(result.replayAfter.scale).toBeCloseTo(result.replayBefore.scale, 3);
  await expectOverviewFits(page);
});

test("首次可见布局稳定，快照复制不重建，逐字更新必须生效", async ({ page }) => {
  const result = await page.evaluate(async (lines) => {
    const frames: number[] = [];
    window.lyricsFixture.render({ lines, audioPlaybackState: "idle", audioStatus: "loading" });
    const host = document.querySelector<HTMLElement>(".baka-lyric-host")!;
    const deadline = performance.now() + 900;
    while (performance.now() < deadline) {
      await new Promise(requestAnimationFrame);
      if (host.dataset.ready)
        frames.push(
          host.querySelector(window.lyricsFixture.selectors.line)!.getBoundingClientRect().y
        );
    }
    const original = host.querySelector(window.lyricsFixture.selectors.line);
    window.lyricsFixture.render({ lines: structuredClone(lines), audioStatus: "ready" });
    return { frames, same: original === host.querySelector(window.lyricsFixture.selectors.line) };
  }, lines);
  expect(result.same).toBe(true);
  expect(result.frames.length).toBeGreaterThan(5);
  expect(Math.max(...result.frames) - Math.min(...result.frames)).toBeLessThan(1);
  await render(page, {
    lines: [{ ...lines[0], words: [{ startTime: 35000, endTime: 39000, word: "変更前" }] }],
  });
  await render(page, {
    lines: [{ ...lines[0], words: [{ startTime: 35000, endTime: 39000, word: "変更後" }] }],
  });
  await expect(page.locator(".baka-lyric-player")).toContainText("変更後");
  await expect(page.locator(".baka-lyric-player")).not.toContainText("変更前");
});

test("减弱动效直接落位且纯音乐后能载入歌词", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.evaluate(() => window.lyricsFixture.render({ lines: [] }));
  await expect(page.getByText("当前歌曲为纯音乐或无歌词")).toBeVisible();
  await render(page, { lines, audioPlaybackState: "playing" });
  await render(page, { audioPlaybackState: "completed" });
  await expectOverviewFits(page);
  expect(
    await page.locator(".baka-lyric-player").evaluate((element) => element.getAnimations().length)
  ).toBe(0);
});

const longLines: SongLyricLine[] = Array.from({ length: 40 }, (_, index) => ({
  time: 35000 + index * 4000,
  endTime: 39000 + index * 4000,
  text: `夜空に浮かぶ星たち 静寂を切り裂いていく ${index + 1}`,
  translatedLyric: "浮现在夜空中的群星点点",
}));

for (const viewport of [
  { width: 1280, height: 800 },
  { width: 390, height: 844 },
]) {
  test(`${viewport.width}px 超长片段的高度受视口约束，播放居中，总览可滚动`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await render(page, { lines: longLines, audioPlaybackState: "playing" });
    const windowBox = page.getByTestId("baka-song-lyric-viewport");
    const box = await windowBox.boundingBox();
    expect(box!.height).toBeLessThanOrEqual(viewport.height * 0.6);

    await page.evaluate(() => window.lyricsFixture.time(35000 + 20 * 4000 + 500, true));
    await expectLineCentered(page, 20);
    expect((await windowBox.boundingBox())!.height).toBe(box!.height);

    await page.evaluate(() => window.lyricsFixture.render({ audioPlaybackState: "completed" }));
    await expect(windowBox).toHaveAttribute("data-scrollable", "true");
    expect((await windowBox.boundingBox())!.height).toBe(box!.height);
    await expect(windowBox).toHaveAttribute("data-at-start", "true");

    // 总览从首行看起，滚轮能走到末行，键盘也能滚。
    await windowBox.hover();
    await page.mouse.wheel(0, 100_000);
    await expect(windowBox).toHaveAttribute("data-at-end", "true");
    const last = await page.evaluate(() => {
      const view = document.querySelector<HTMLElement>(".baka-lyric-viewport")!;
      const rows = view.querySelectorAll<HTMLElement>(window.lyricsFixture.selectors.line);
      return {
        bottom: rows[rows.length - 1]!.getBoundingClientRect().bottom,
        limit: view.getBoundingClientRect().bottom,
      };
    });
    expect(last.bottom).toBeLessThanOrEqual(last.limit);
    await windowBox.focus();
    await page.keyboard.press("Home");
    await expect(windowBox).toHaveAttribute("data-at-start", "true");

    // 滚动过再重播：窗口回到顶部、关闭滚动，节点不重建。
    await page.mouse.wheel(0, 300);
    await expect(windowBox).toHaveAttribute("data-at-start", "false");
    await page.evaluate(() => window.lyricsFixture.render({ audioPlaybackState: "playing" }));
    await expect(windowBox).not.toHaveAttribute("data-scrollable", "true");
    expect(await windowBox.evaluate((element) => element.scrollTop)).toBe(0);
    expect((await windowBox.boundingBox())!.height).toBe(box!.height);
  });
}

test("放得下的片段窗口贴合内容，没有淡出边", async ({ page }) => {
  await render(page, { lines: lines.slice(0, 3), audioPlaybackState: "playing" });
  const windowBox = page.getByTestId("baka-song-lyric-viewport");
  await expect(windowBox).not.toHaveAttribute("data-overflowing", "true");
  const fit = await page.evaluate(() => {
    const view = document.querySelector<HTMLElement>(".baka-lyric-viewport")!;
    const host = view.querySelector<HTMLElement>(".baka-lyric-host")!;
    return { view: view.clientHeight, host: host.clientHeight, inset: host.offsetTop };
  });
  expect(fit.view).toBe(fit.host + fit.inset * 2);
});

test("音频未就绪时歌词先排好版不露面，揭开时外壳高度不变", async ({ page }) => {
  const clip = lines.slice(0, 3);
  await render(page, { lines: clip, audioStatus: "loading", concealed: true });
  const shell = page.getByTestId("baka-song-lyric-container");
  const viewport = page.getByTestId("baka-song-lyric-viewport");
  const pending = page.getByTestId("baka-song-lyric-pending");
  await expect(pending).toBeVisible();
  await expect(viewport).toHaveCSS("opacity", "0");
  const height = () => shell.evaluate((element) => element.getBoundingClientRect().height);
  const concealedHeight = await height();
  // 占位不撑框：遮着时框高就是排好版的歌词高度。
  const fit = await page.evaluate(() => {
    const view = document.querySelector<HTMLElement>(".baka-lyric-viewport")!;
    const host = view.querySelector<HTMLElement>(".baka-lyric-host")!;
    return { view: view.clientHeight, host: host.clientHeight, inset: host.offsetTop };
  });
  expect(fit.host).toBeGreaterThan(0);
  expect(fit.view).toBe(fit.host + fit.inset * 2);

  await render(page, { lines: clip, audioStatus: "ready", concealed: false });
  await expect(pending).toHaveCount(0);
  await expect(viewport).toHaveCSS("opacity", "1");
  expect(await height()).toBe(concealedHeight);
});

test("和声活动切换不改变外壳高度，也不接管页面滚动", async ({ page }) => {
  const source = lines.flatMap((line) => [
    line,
    {
      ...line,
      time: line.time + 200,
      endTime: line.endTime - 200,
      text: "伴唱",
      isBG: true,
    },
  ]);
  await render(page, { lines: source, audioPlaybackState: "playing" });
  const result = await page.evaluate(async () => {
    const host = document.querySelector<HTMLElement>(".baka-lyric-host")!;
    const heights = [host.clientHeight];
    for (const time of [35500, 39500, 55500, 62000]) {
      window.lyricsFixture.time(time, true);
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
      heights.push(host.clientHeight);
    }
    const background = [
      ...host.querySelectorAll<HTMLElement>(window.lyricsFixture.selectors.background),
    ];
    return {
      heights,
      pointerEvents: background.map((element) => getComputedStyle(element).pointerEvents),
    };
  });
  expect(new Set(result.heights).size).toBe(1);
  expect(result.pointerEvents.length).toBeGreaterThan(0);
  expect(result.pointerEvents.every((value) => value === "none")).toBe(true);
});

test("暂停保留弹簧收敛但降低更新频率，重播恢复逐帧", async ({ page }) => {
  await render(page, { lines, audioPlaybackState: "playing" });
  await page.evaluate(() => window.lyricsFixture.time(38900, true));
  // 同一段时间里同时数「内核更新了几次」与「浏览器给了几帧」：更新次数只和帧数、实际经过的时长比，
  // 不和另一次采样比，机器被别的任务拖慢时结论不变。
  const sample = () =>
    page.evaluate(async () => {
      const before = window.lyricsFixture.updates();
      const startedAt = performance.now();
      let frames = 0;
      let counting = true;
      const count = () => {
        if (!counting) return;
        frames++;
        requestAnimationFrame(count);
      };
      requestAnimationFrame(count);
      await new Promise((resolve) => setTimeout(resolve, 700));
      counting = false;
      return {
        updates: window.lyricsFixture.updates() - before,
        frames,
        elapsedMs: performance.now() - startedAt,
      };
    });
  const playing = await sample();
  // 正常跨入下一句后立即暂停：必须继续推进尚未落定的原生布局，不能一刀停 update。
  const motion = await page.evaluate(async () => {
    const last = document
      .querySelector<HTMLElement>(".baka-lyric-host")!
      .querySelectorAll<HTMLElement>(window.lyricsFixture.selectors.line)
      .item(1);
    const y = () => last.getBoundingClientRect().y;
    window.lyricsFixture.time(39050, true);
    await new Promise(requestAnimationFrame);
    window.lyricsFixture.time(39050, false);
    window.lyricsFixture.render({ audioPlaybackState: "paused" });
    const start = y();
    await new Promise((resolve) => setTimeout(resolve, 200));
    const middle = y();
    // 弹簧收敛要多久取决于机器跑得多快：一直读到相邻两次相同为止，不猜一个时长。
    let end = middle;
    let settled = false;
    for (let attempt = 0; attempt < 40 && !settled; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 250));
      const next = y();
      settled = Math.abs(next - end) < 1;
      end = next;
    }
    return { start, middle, end, settled };
  });
  const paused = await sample();
  expect(Math.abs(motion.middle - motion.start)).toBeGreaterThan(1);
  expect(motion.settled).toBe(true);
  // 播放时逐帧更新。
  expect(playing.updates).toBeGreaterThan(10);
  expect(playing.updates).toBeGreaterThanOrEqual(Math.floor(playing.frames * 0.8));
  // 暂停时仍在更新，但最多每秒 30 次；多留一次的边界余量。
  expect(paused.updates).toBeGreaterThan(0);
  expect(paused.updates).toBeLessThanOrEqual(Math.ceil((paused.elapsedMs * 30) / 1000) + 1);
  await page.evaluate(() => {
    window.lyricsFixture.render({ audioPlaybackState: "playing" });
    window.lyricsFixture.time(35500, true);
  });
  const replay = await sample();
  expect(replay.updates).toBeGreaterThan(10);
  expect(replay.updates).toBeGreaterThanOrEqual(Math.floor(replay.frames * 0.8));
  await render(page, { audioPlaybackState: "completed" });
  await expectOverviewFits(page);
  await page.setViewportSize({ width: 390, height: 900 });
  await expectOverviewFits(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expectOverviewFits(page);
  await test.info().attach("update-counts", {
    body: JSON.stringify({ playing, paused, replay, sampleMs: 700, motion }),
    contentType: "application/json",
  });
});

const timedLines: SongLyricLine[] = lines.map((line) => ({
  ...line,
  translatedLyric: "",
  words: [
    { startTime: line.time, endTime: line.time + 2000, word: "夜空に浮かぶ" },
    { startTime: line.time + 2000, endTime: line.endTime, word: "星たち" },
  ],
}));

test("总览和非活动选取行只显示原件，不把暗层副本叠到文字上", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await render(page, { lines: timedLines, audioPlaybackState: "idle" });
  const player = page.locator(".baka-lyric-host");
  // 0.7 为有逐字时间的主行创建独立的暗层副本；它不应被总览的提亮规则命中。
  const dim = player.locator('[class*="lyricMainLineDim"]').first();
  await expect(dim).toBeAttached();
  await page.evaluate(() => window.lyricsFixture.render({ audioPlaybackState: "completed" }));
  await expect(player.locator('[class*="lyricMainLineBright"]').first()).toHaveCSS("opacity", "1");
  await expect(dim).toHaveCSS("opacity", "0");

  await renderSelector(page, { lines: timedLines, range: [35000, 43000], anchorIndex: null });
  await page.evaluate(() => window.lyricsFixture.time(35500, false));
  const next = page.getByRole("button", { name: /^0:39\.0 / });
  await expect(next).not.toHaveAttribute("data-active");
  await expect(next.locator('[class*="lyricMainLineBright"]')).toHaveCSS("opacity", "1");
  await expect(next.locator('[class*="lyricMainLineDim"]')).toHaveCSS("opacity", "0");
});

test("媒体还没真正起播时首句遮罩不前进，起播后对齐媒体时间", async ({ page }) => {
  await render(page, { lines: timedLines, audioPlaybackState: "idle" });
  // 片段起点正好落在首句：play 事件已发出，seek 或缓冲还没结束，媒体时钟停在起点。
  await page.evaluate(() => {
    window.lyricsFixture.stall(true);
    window.lyricsFixture.time(35000, true);
    window.lyricsFixture.render({ audioPlaybackState: "playing" });
  });
  const before = await readFirstLineMask(page);
  await page.waitForTimeout(1200);
  const stalled = await readFirstLineMask(page);
  expect(stalled.state).not.toBe("running");
  expect(stalled.time - before.time).toBeLessThan(50);

  await page.evaluate(() => {
    window.lyricsFixture.stall(false);
    window.lyricsFixture.time(35000, true);
  });
  const resumed = await readFirstLineMask(page);
  expect(resumed.state).toBe("running");
  // 内核把行首提前 600ms，遮罩时钟从行首起算：媒体在 35000 时应读到约 600，而不是已跑过的时长。
  expect(resumed.time).toBeLessThan(800);
});

test("片段起点早于首句超过 3 秒时，前奏里首句不提前演完", async ({ page }) => {
  await render(page, { lines: timedLines, clipStartTime: 25000, audioPlaybackState: "idle" });
  await page.evaluate(() => {
    window.lyricsFixture.time(25000, true);
    window.lyricsFixture.render({ audioPlaybackState: "playing" });
  });
  await page.waitForTimeout(600);
  const prelude = await readFirstLineMask(page);
  expect(prelude.active).toBe(false);
  expect(prelude.state).not.toBe("running");

  // 到了行首才开始走，而且从开头走。
  await page.evaluate(() => window.lyricsFixture.time(34700, true));
  const singing = await readFirstLineMask(page);
  expect(singing.active).toBe(true);
  expect(singing.time).toBeLessThan(600);
});

test("截取选择器在媒体起播前同样不推进遮罩", async ({ page }) => {
  await renderSelector(page, { lines: timedLines, range: [35000, 43000], anchorIndex: null });
  await page.evaluate(() => {
    window.lyricsFixture.stall(true);
    window.lyricsFixture.time(35000, true);
    window.lyricsFixture.renderSelector({ playing: true });
  });
  const before = await readFirstLineMask(page);
  await page.waitForTimeout(1200);
  const stalled = await readFirstLineMask(page);
  expect(stalled.state).not.toBe("running");
  expect(stalled.time - before.time).toBeLessThan(50);
  await page.evaluate(() => {
    window.lyricsFixture.stall(false);
    window.lyricsFixture.time(35000, true);
  });
  const resumed = await readFirstLineMask(page);
  expect(resumed.state).toBe("running");
  expect(resumed.time).toBeLessThan(800);
});

test("截取选择器只推进逐字遮罩，不移动行盒、重建节点或改变滚动位置", async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 900 });
  await renderSelector(page, {
    lines: selectorLines,
    range: [35000, 59000],
    anchorIndex: 0,
  });
  const result = await page.evaluate(async (source) => {
    const settle = async () => {
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
    };
    const host = document.querySelector<HTMLElement>(".baka-clip-lyric-host")!;
    const scroller = host.parentElement!;
    const rows = [...host.querySelectorAll<HTMLElement>("[data-line-index]")];
    scroller.scrollTop = Math.min(96, scroller.scrollHeight - scroller.clientHeight);
    window.lyricsFixture.renderSelector({ lines: structuredClone(source) });
    const read = () => ({
      rects: rows.map((row) => {
        const { x, y, width, height } = row.getBoundingClientRect();
        return { x, y, width, height };
      }),
      sameNodes: rows.every(
        (row, index) => row === host.querySelectorAll("[data-line-index]")[index]
      ),
      scrollTop: scroller.scrollTop,
      scrollable: scroller.scrollHeight > scroller.clientHeight,
      overflow: [host, scroller].some((element) => element.scrollWidth > element.clientWidth + 1),
    });
    const readMask = () => {
      const elements = [rows[0]!, ...rows[0]!.querySelectorAll<HTMLElement>("*")];
      const animations = elements.flatMap((element) =>
        element
          .getAnimations()
          .filter((animation) => animation.id.startsWith("fade-word"))
          .map((animation) => ({ element, animation }))
      );
      return {
        count: animations.length,
        times: animations.map(({ animation }) => Number(animation.currentTime)),
        states: animations.map(({ animation }) => animation.playState),
        positions: animations.map(({ element }) => getComputedStyle(element).maskPosition),
      };
    };

    window.lyricsFixture.time(35500, false);
    await settle();
    const before = read();
    const maskBefore = readMask();
    window.lyricsFixture.time(37500, false);
    await settle();
    const maskAfter = readMask();
    const afterSeek = read();
    window.lyricsFixture.time(41000, true);
    await settle();
    window.lyricsFixture.time(59000, true);
    await settle();
    const afterPlaying = read();
    window.lyricsFixture.time(35500, false);
    await settle();
    const afterPause = read();
    const plainMasks = rows
      .filter((row) => row.dataset.wordTimed === "false")
      .flatMap((row) => [row, ...row.querySelectorAll<HTMLElement>("*")])
      .flatMap((element) => {
        const style = getComputedStyle(element);
        return [style.maskImage, style.webkitMaskImage];
      });
    return { before, afterSeek, afterPlaying, afterPause, maskBefore, maskAfter, plainMasks };
  }, selectorLines);

  expect(result.before.scrollable).toBe(true);
  expect(result.before.scrollTop).toBeGreaterThan(0);
  expect(result.maskBefore.count).toBeGreaterThan(0);
  expect(result.maskBefore.states).toEqual(result.maskBefore.states.map(() => "paused"));
  expect(result.maskAfter.states).toEqual(result.maskAfter.states.map(() => "paused"));
  expect(new Set(result.maskBefore.times).size).toBe(1);
  expect(new Set(result.maskAfter.times).size).toBe(1);
  expect(result.maskAfter.times[0]! - result.maskBefore.times[0]!).toBe(2000);
  expect(result.maskAfter.positions).not.toEqual(result.maskBefore.positions);
  expect(result.plainMasks.length).toBeGreaterThan(0);
  expect(result.plainMasks.every((value) => value === "none")).toBe(true);
  for (const snapshot of [result.afterSeek, result.afterPlaying, result.afterPause]) {
    expect(snapshot.sameNodes).toBe(true);
    expect(snapshot.scrollTop).toBe(result.before.scrollTop);
    expect(snapshot.overflow).toBe(false);
    snapshot.rects.forEach((rect, index) => {
      const before = result.before.rects[index]!;
      expect(rect.x).toBeCloseTo(before.x, 5);
      expect(rect.y).toBeCloseTo(before.y, 5);
      expect(rect.width).toBeCloseTo(before.width, 5);
      expect(rect.height).toBeCloseTo(before.height, 5);
    });
  }
  await render(page, { lines, audioPlaybackState: "idle" });
  await expect(page.locator(".baka-clip-lyric-host")).toHaveCount(0);
});

for (const width of [390, 820, 1280]) {
  test(`${width}px 截取选择器的长句、副行与和声不重叠且始终静止`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ reducedMotion: width === 820 ? "reduce" : "no-preference" });
    const harmony = selectorLines.flatMap((line) => [
      { ...line, isBG: false },
      {
        ...line,
        time: line.time + 200,
        endTime: line.endTime - 200,
        text: "和声が遠くまで響き続ける",
        translatedLyric: "",
        romanLyric: "",
        isBG: true,
      },
    ]);
    const consecutiveHarmony = harmony.flatMap((line) => [
      line,
      ...(line.isBG
        ? [
            {
              ...line,
              time: line.time + 200,
              endTime: line.endTime - 200,
              text: "第二和声も同じ行順で選べる",
            },
          ]
        : []),
    ]);
    for (const variant of [
      selectorLines,
      selectorLines.map((line) => ({ ...line, words: undefined })),
      harmony,
      consecutiveHarmony,
    ]) {
      await renderSelector(page, { lines: variant, range: [35000, 67000], anchorIndex: null });
      const result = await page.evaluate(async () => {
        const host = document.querySelector<HTMLElement>(".baka-clip-lyric-host")!;
        const rows = [...host.querySelectorAll<HTMLElement>("[data-line-index]")];
        const read = () =>
          rows.map((row) => {
            const { x, y, width, height } = row.getBoundingClientRect();
            return { x, y, width, height };
          });
        window.lyricsFixture.time(45000, false);
        await new Promise(requestAnimationFrame);
        await new Promise(requestAnimationFrame);
        const before = read();
        window.lyricsFixture.time(61000, true);
        await new Promise(requestAnimationFrame);
        await new Promise(requestAnimationFrame);
        const after = read();
        const separated = rows.every((row, index) => {
          if (index === 0) return true;
          return (
            row.getBoundingClientRect().top >= rows[index - 1]!.getBoundingClientRect().bottom - 1
          );
        });
        const sublinesFit = rows.every((row) => {
          const visible = [
            row.querySelector<HTMLElement>(window.lyricsFixture.selectors.mainLine),
            ...row.querySelectorAll<HTMLElement>(window.lyricsFixture.selectors.subLine),
          ].filter((element): element is HTMLElement => Boolean(element?.textContent));
          const textBoxes = visible.map((element) => {
            const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
            const rects: DOMRect[] = [];
            while (walker.nextNode()) {
              if (!walker.currentNode.textContent?.trim()) continue;
              const range = document.createRange();
              range.selectNodeContents(walker.currentNode);
              rects.push(...range.getClientRects());
            }
            return {
              top: Math.min(...rects.map((rect) => rect.top)),
              bottom: Math.max(...rects.map((rect) => rect.bottom)),
            };
          });
          return textBoxes.every(
            (box, index) => index === 0 || box.top >= textBoxes[index - 1]!.bottom - 1
          );
        });
        return {
          before,
          after,
          separated,
          sublinesFit,
          labels: rows.map(
            (row) => [Number(row.dataset.lineIndex), row.getAttribute("aria-label")] as const
          ),
          overflow: [host, host.parentElement!].some(
            (element) => element.scrollWidth > element.clientWidth + 1
          ),
        };
      });
      expect(result.separated).toBe(true);
      expect(result.sublinesFit).toBe(true);
      expect(result.labels.map(([index]) => index)).toEqual(variant.map((_, index) => index));
      for (const [index, label] of result.labels) {
        expect(label?.endsWith(variant[index]!.text)).toBe(true);
      }
      expect(result.overflow).toBe(false);
      expect(result.after).toEqual(result.before);
    }
  });
}

for (const width of [390, 820]) {
  test(`${width}px 初始选段落在可视区，字体与折行落定后也不跑掉`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    const wrapped = longLines.map((line) => ({
      ...line,
      text: `${line.text}，即使为了选取显示更长的正文也不移动`,
    }));
    await renderSelector(page, { lines: wrapped, range: [115000, 127000], anchorIndex: null });
    await page.evaluate(() => document.fonts.ready);
    await waitUntilStill(page, clipScrollTop(page));
    await expect(page.locator('[data-line-index="20"]')).toBeInViewport();
    await expect(page.getByRole("button", { name: "回到选段" })).toBeHidden();
  });
}

test("窗口变窄导致折行时，没碰过列表的玩家仍看得到选段；滚过列表后不再被拉回", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 844 });
  const wrapped = longLines.map((line) => ({
    ...line,
    text: `${line.text}，即使为了选取显示更长的正文也不移动`,
  }));
  await renderSelector(page, { lines: wrapped, range: [115000, 127000], anchorIndex: null });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('[data-line-index="20"]')).toBeInViewport();

  const scroller = page.getByTestId("song-clip-lyric-scroll");
  await scroller.hover();
  await page.mouse.wheel(0, 900);
  const back = page.getByRole("button", { name: "回到选段" });
  await expect(back).toBeVisible();
  await page.setViewportSize({ width: 340, height: 844 });
  await waitUntilStill(page, clipScrollTop(page));
  // 浏览器自身的滚动锚定可以微调，但不能把玩家拉回选段。
  await expect(back).toBeVisible();
});

test.describe("截取选择器滚动", () => {
  test.use({ hasTouch: true });

  test("鼠标悬在歌词行上滚轮能滚，触屏上下拖也能滚", async ({ page }) => {
    await page.setViewportSize({ width: 820, height: 900 });
    await renderSelector(page, { lines: longLines, range: [35000, 43000], anchorIndex: null });
    const scroller = page.getByTestId("song-clip-lyric-scroll");
    const top = () => scroller.evaluate((element) => element.scrollTop);
    await page.locator('[data-line-index="2"]').hover();
    await page.mouse.wheel(0, 400);
    await expect.poll(top).toBeGreaterThan(300);
    // 选段滚出视野后给出回去的入口，按下才滚回来。
    await page.mouse.wheel(0, 1200);
    const back = page.getByRole("button", { name: "回到选段" });
    await expect(back).toBeVisible();
    await back.click();
    await expect(page.locator('[data-line-index="0"]')).toBeInViewport();
    await expect(back).toBeHidden();
    await page.locator('[data-line-index="2"]').hover();
    await page.mouse.wheel(0, 400);
    await expect.poll(top).toBeGreaterThan(300);

    const before = await top();
    const box = (await scroller.boundingBox())!;
    const cdp = await page.context().newCDPSession(page);
    const x = box.x + box.width / 2;
    let y = box.y + box.height - 40;
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    for (let step = 0; step < 14; step++) {
      y -= 20;
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y }] });
      await page.waitForTimeout(16);
    }
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await expect.poll(top).toBeGreaterThan(before + 120);
  });
});

test("截取选择器的点击、回车与空格提交原始索引并同步选中状态", async ({ page }) => {
  await renderSelector(page, {
    lines: selectorLines,
    range: [35000, 43000],
    anchorIndex: 0,
  });
  await page.getByRole("button", { name: `0:39.0 ${selectorLines[1]!.text}` }).click();
  const enter = page.getByRole("button", { name: `0:43.0 ${selectorLines[2]!.text}` });
  await enter.focus();
  await page.keyboard.press("Enter");
  const space = page.getByRole("button", { name: `0:47.0 ${selectorLines[3]!.text}` });
  await space.focus();
  await page.keyboard.press("Space");
  expect(await page.evaluate(() => window.lyricsFixture.picks())).toEqual([1, 2, 3]);

  await renderSelector(page, { range: [51000, 59000], anchorIndex: 2 });
  await expect(page.locator('[data-line-index="2"]')).toHaveAttribute("data-anchor", "true");
  for (const index of [4, 5])
    await expect(page.locator(`[data-line-index="${index}"]`)).toHaveAttribute(
      "data-selected",
      "true"
    );
  for (const index of [3, 6])
    await expect(page.locator(`[data-line-index="${index}"]`)).not.toHaveAttribute("data-selected");
});
