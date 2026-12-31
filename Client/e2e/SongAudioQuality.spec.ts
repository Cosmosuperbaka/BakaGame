import type { SonGuessrRoomSnapshot, SongAudioQualityRequest } from "@bakagame/shared";
import { expect, isLoopbackUrl, test } from "./fixtures/Isolation";

test.use({ reducedMotion: "no-preference" });

/** 单声道静音 PCM。给浏览器一段足以实际 seek、换源、继续播放的音频，不访问音乐平台。 */
function silentWav() {
  const samples = 8_000 * 30;
  const wav = Buffer.alloc(44 + samples, 128);
  wav.write("RIFF");
  wav.writeUInt32LE(36 + samples, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(8_000, 24);
  wav.writeUInt32LE(8_000, 28);
  wav.writeUInt16LE(1, 32);
  wav.writeUInt16LE(8, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(samples, 40);
  return wav;
}

test("猜歌开局保留音质偏好，缺档只影响本曲，局内换档续播", async ({ page }) => {
  const requests: { quality: SongAudioQualityRequest; roundNumber: number }[] = [];
  // 首题模拟移动端忽略自动预载，仍用浏览器原生媒体管线完成取流、定位与播放。
  await page.addInitScript(() => {
    const src = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, "src")!;
    Object.defineProperty(HTMLMediaElement.prototype, "src", {
      ...src,
      set(this: HTMLMediaElement, value: string) {
        if (value.includes("/audio/fixture/track-")) {
          this.preload = value.includes("/track-1?") ? "none" : "auto";
        }
        src.set!.call(this, value);
      },
    });
    const load = HTMLMediaElement.prototype.load;
    HTMLMediaElement.prototype.load = function () {
      // Chromium 主动 load() 会覆盖 preload=none。
      if (this.src.includes("/audio/fixture/track-1?")) return;
      load.call(this);
    };
  });
  const ticket = (round: number) => `/api/songuessr/audio/fixture/track-${round}`;
  const wav = silentWav();
  let sharedRefreshes = 0;
  await page.route(
    (url) => isLoopbackUrl(url) && url.pathname.startsWith("/api/songuessr/audio/fixture/"),
    (route) => {
      const url = new URL(route.request().url());
      if (
        (url.pathname === ticket(3) && !url.search) ||
        (url.pathname === ticket(6) && sharedRefreshes < 3)
      ) {
        return route.fulfill({
          status: 200,
          contentType: "audio/wav",
          body: Buffer.from("invalid"),
        });
      }
      const range = route
        .request()
        .headers()
        .range?.match(/^bytes=(\d+)-(\d*)$/);
      const start = Number(range?.[1] ?? 0);
      const end = range?.[2] ? Math.min(Number(range[2]), wav.length - 1) : wav.length - 1;
      return route.fulfill({
        status: range ? 206 : 200,
        contentType: "audio/wav",
        headers: {
          "Accept-Ranges": "bytes",
          ...(range ? { "Content-Range": `bytes ${start}-${end}/${wav.length}` } : {}),
        },
        body: wav.subarray(start, end + 1),
      });
    }
  );
  // 用真实服务创建房间。只替换开始播放后的题目和取址回执，避免依赖真实账号。
  let startRound: ((roundNumber: number) => void) | undefined;
  await page.routeWebSocket(
    (url) => isLoopbackUrl(url) && url.pathname === "/api/ws",
    (socket) => {
      const server = socket.connectToServer();
      server.onMessage((message) => {
        if (typeof message === "string") {
          const event = JSON.parse(message);
          if (event.event === "song.room.snapshot" && event.payload.mode === "full") {
            const snapshot: SonGuessrRoomSnapshot = event.payload.state;
            startRound = (roundNumber) => {
              const state: SonGuessrRoomSnapshot = {
                ...snapshot,
                phase: "playing",
                roundNumber,
                currentRound: {
                  roundNumber,
                  submitterPlayerId: snapshot.hostPlayerId,
                  audioUrl: ticket(roundNumber),
                  lyricClip: {
                    startTime: roundNumber === 1 ? 5_000 : 0,
                    endTime: 25_000,
                    lines: [],
                  },
                },
              };
              socket.send(
                JSON.stringify({
                  ...event,
                  payload: { mode: "full", revision: event.payload.revision + roundNumber, state },
                })
              );
            };
          }
        }
        socket.send(message);
      });
      socket.onMessage((message) => {
        if (typeof message !== "string") return server.send(message);
        const command = JSON.parse(message);
        const ack = (payload: object) =>
          socket.send(
            JSON.stringify({ type: "ack", id: command.id, requestType: command.type, payload })
          );
        if (command.type === "song.game.audioFailed") {
          sharedRefreshes += 1;
          return ack({ refreshed: true });
        }
        if (command.type === "song.game.audioReady") return ack({});
        if (command.type !== "song.game.audioQuality") return server.send(message);
        const { quality, roundNumber } = command.payload;
        requests.push({ quality, roundNumber });
        if (roundNumber === 6) return ack({ unavailable: true });
        if (roundNumber === 4 && quality === "master") {
          return socket.send(
            JSON.stringify({
              type: "error",
              id: command.id,
              error: { code: "MUSIC_API_FAILED", message: "平台暂时无法提供该音质" },
            })
          );
        }
        const actual =
          quality === "spatial"
            ? "surround"
            : roundNumber === 1 && quality === "master"
              ? "hires"
              : quality;
        ack({ quality: actual, audioUrl: `${ticket(roundNumber)}?q=${actual}` });
      });
    }
  );

  await page.goto("/songuessr");
  await page.getByPlaceholder("用户名").fill("音质听众");
  await page.getByRole("button", { name: "创建房间" }).click();
  await page.getByPlaceholder("输入房间名称").fill("音质回归");
  await page.getByRole("button", { name: "创建", exact: true }).click();
  const selector = page.getByRole("button", { name: /^播放音质/ });
  const choose = async (label: string) => {
    await selector.click();
    await page.getByRole("button", { name: /^查看全部音质/ }).click();
    await page
      .locator("label")
      .filter({ has: page.getByRole("radio", { name: label, exact: true }) })
      .click();
    await expect(selector).toHaveText(label);
  };
  await choose("母带");
  expect(requests).toHaveLength(0);
  expect(startRound).toBeDefined();
  startRound!(1);
  const player = page.locator('audio[src*="/audio/fixture/"]');
  await expect(player).toHaveAttribute("src", /track-1\?q=hires$/);
  await expect(selector).toHaveText("母带");
  await expect(selector).toHaveAccessibleDescription("本曲播放Hi-Res");
  const play = page.getByRole("button", { name: "播放片段", exact: true });
  await expect(play).toBeVisible();
  await expect.poll(() => player.evaluate((el: HTMLAudioElement) => el.readyState)).toBe(0);
  await play.click();
  await expect
    .poll(() =>
      player.evaluate(
        (el: HTMLAudioElement) => !el.paused && !el.muted && el.volume > 0 && el.currentTime > 5.1
      )
    )
    .toBe(true);
  startRound!(2);
  await expect(player).toHaveAttribute("src", /track-2\?q=master$/);
  await expect(selector).toHaveText("母带");
  await expect
    .poll(() => player.evaluate((el: HTMLAudioElement) => el.readyState))
    .toBeGreaterThan(2);
  await player.evaluate((el: HTMLAudioElement) => {
    el.currentTime = 8;
  });
  const position = () =>
    player.evaluate((el: HTMLAudioElement) => (el.seeking ? 0 : el.currentTime));
  await expect.poll(position).toBeGreaterThanOrEqual(7.9);
  // 一次拖动跨过 Hi-Res 到无损，松手前没有中间档取址请求。
  await selector.click();
  const slider = page.getByRole("slider", { name: "音质档位" });
  await expect(slider).toBeVisible();
  const rail = await slider.evaluate((el) =>
    el.parentElement!.parentElement!.getBoundingClientRect().toJSON()
  );
  const center = rail.y + rail.height / 2;
  await page.mouse.move(rail.right - 8, center);
  await page.mouse.down();
  await page.mouse.move(rail.x + (rail.width * 2) / 3, center, { steps: 12 });
  await expect(slider).toHaveAttribute("aria-valuetext", /无损/);
  expect(requests).toHaveLength(2);
  await page.mouse.up();
  await expect(selector).toHaveText("无损");
  await page.keyboard.press("Escape");
  await expect(player).toHaveAttribute("src", /track-2\?q=lossless$/);
  await expect.poll(position).toBeGreaterThanOrEqual(7.9);

  // 从当前档进入空间音频。重新打开弹窗时折叠区跳过入场，持续的粒子运动仍应启动。
  const panel = page.getByRole("dialog", { name: "播放音质", exact: true });
  const spatial = panel.getByRole("button", { name: "空间音频", exact: true });
  await selector.click();
  await spatial.click();
  await expect(selector).toHaveText("空间音频");
  await expect(player).toHaveAttribute("src", /track-2\?q=surround$/);
  await expect.poll(position).toBeGreaterThanOrEqual(7.9);
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await selector.click();
  await expect(spatial).toHaveAttribute("aria-pressed", "true");
  const hasLoop = () =>
    panel.evaluate((element) =>
      element
        .getAnimations({ subtree: true })
        .some(
          (animation) =>
            animation.playState === "running" &&
            animation.effect?.getTiming().iterations === Infinity
        )
    );
  await expect.poll(hasLoop).toBe(true);
  await spatial.click();
  await expect(selector).toHaveText("无损");
  await expect(player).toHaveAttribute("src", /track-2\?q=lossless$/);
  await expect.poll(hasLoop).toBe(false);
  await page.keyboard.press("Escape");
  await choose("自动");
  await expect(player).toHaveAttribute("src", /track-2$/);
  expect(requests).toEqual([
    { quality: "master", roundNumber: 1 },
    { quality: "master", roundNumber: 2 },
    { quality: "lossless", roundNumber: 2 },
    { quality: "spatial", roundNumber: 2 },
    { quality: "lossless", roundNumber: 2 },
  ]);

  // 同一个默认票据在这台浏览器上解码失败，备用文件可播。没有必要刷新全房的地址。
  startRound!(3);
  await expect(player).toHaveAttribute("src", /track-3\?q=standard$/);
  await expect
    .poll(() => player.evaluate((el: HTMLAudioElement) => !el.paused && el.currentTime > 0))
    .toBe(true);
  await expect(selector).toHaveText("自动");
  await expect(selector).toHaveAccessibleDescription("本曲播放标准");
  expect(requests.at(-1)).toEqual({ quality: "standard", roundNumber: 3 });
  expect(sharedRefreshes).toBe(0);
  startRound!(4);
  await expect(player).toHaveAttribute("src", /track-4$/);
  await expect
    .poll(() => player.evaluate((el: HTMLAudioElement) => el.readyState))
    .toBeGreaterThan(2);
  expect(requests).toHaveLength(6);

  // 已在播放的文件不能因为新档被拒而重载、退回默认或丢失进度。
  await choose("无损");
  await expect(player).toHaveAttribute("src", /track-4\?q=lossless$/);
  await expect
    .poll(() => player.evaluate((el: HTMLAudioElement) => el.readyState))
    .toBeGreaterThan(2);
  await player.evaluate((el: HTMLAudioElement) => {
    el.currentTime = 8;
    el.addEventListener("loadstart", () => el.setAttribute("data-reloaded", "true"), {
      once: true,
    });
  });
  await expect.poll(position).toBeGreaterThanOrEqual(7.9);
  await choose("母带");
  await expect(selector).toHaveAccessibleDescription("平台请求失败，本曲播放无损");
  await expect(player).toHaveAttribute("src", /track-4\?q=lossless$/);
  await expect(player).not.toHaveAttribute("data-reloaded", "true");
  await expect.poll(position).toBeGreaterThanOrEqual(7.9);
  startRound!(5);
  await expect(player).toHaveAttribute("src", /track-5\?q=master$/);
  await expect(selector).toHaveText("母带");

  // 把自动重试全部耗尽，再让一次手动重试拿到更新过的同一张票据。
  await choose("自动");
  startRound!(6);
  const retry = page.getByRole("button", { name: "加载失败，重试" });
  await expect.poll(() => sharedRefreshes).toBe(2);
  await expect(retry).toBeVisible();
  await retry.click();
  await expect.poll(() => sharedRefreshes).toBe(3);
  await expect
    .poll(() => player.evaluate((el: HTMLAudioElement) => !el.paused && el.currentTime > 0))
    .toBe(true);
  await expect(retry).toHaveCount(0);
});
