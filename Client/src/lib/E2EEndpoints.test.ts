import { afterEach, expect, it, vi } from "vitest";
import { resolveE2EEndpoints } from "../../e2e/Endpoints";

afterEach(() => {
  vi.unstubAllEnvs();
});

it.each([
  [undefined, 5173, 4850, 5177],
  ["25170", 25170, 25171, 25172],
] as const)(
  "起始端口 %s 贯通浏览器项目、服务命令、就绪探针与页面请求",
  async (raw, client, server, lyrics) => {
    vi.stubEnv("BAKAGAME_E2E_BASE_PORT", raw);
    vi.resetModules();
    const { default: config } = await import("../../e2e/All.config");
    const { getLoopback } = await import("../../e2e/fixtures/LoopbackGuard");
    const origin = `http://127.0.0.1:${client}`;
    expect(config.use?.baseURL).toBe(origin);
    expect(config.projects?.find((project) => project.name === "lyrics")?.use?.baseURL).toBe(
      `http://127.0.0.1:${lyrics}`
    );
    expect(config.webServer).toMatchObject([
      {
        command: `bun --no-env-file run ./scripts/IsolatedServer.ts ${server} ${client}`,
        url: `http://127.0.0.1:${server}/health`,
        reuseExistingServer: false,
      },
      { command: "node scripts/e2e-preview.mjs", url: origin, reuseExistingServer: false },
      {
        command: expect.stringContaining(`--host 127.0.0.1 --port ${lyrics} --strictPort`),
        url: `http://127.0.0.1:${lyrics}/src/index.css`,
        reuseExistingServer: false,
      },
    ]);
    const get = vi.fn().mockResolvedValue({ status: () => 200 });
    await getLoopback({ get }, "/cee");
    expect(get).toHaveBeenCalledWith(`${origin}/cee`, { maxRedirects: 0 });
    await expect(getLoopback({ get }, "https://example.com/")).rejects.toThrow("Forbidden");
    expect(get).toHaveBeenCalledTimes(1);
  }
);

it("端口边界为三个连续的非特权端口留足空间，不接受地址或命令片段", () => {
  expect(resolveE2EEndpoints("1024").clientPort).toBe(1024);
  expect(resolveE2EEndpoints("65533").lyricsPort).toBe(65535);
  for (const raw of [
    "",
    "0",
    "1023",
    "65534",
    "65535",
    "100000",
    "01024",
    "+1024",
    " 1024",
    "1024\n",
    "1e4",
    "0x2000",
    "1234.5",
    "127.0.0.1:25170",
    "https://example.com",
    "25170 --host 0.0.0.0",
  ]) {
    expect(() => resolveE2EEndpoints(raw), raw).toThrow("BAKAGAME_E2E_BASE_PORT");
  }
});

it("只拦截本轮后端的游戏连接，只重试本轮预览的带哈希静态资源", () => {
  const endpoints = resolveE2EEndpoints("25170");
  expect(endpoints.isGameSocket(new URL("ws://127.0.0.1:25171/api/ws?room=1"))).toBe(true);
  for (const url of [
    "ws://127.0.0.1:4850/api/ws",
    "ws://127.0.0.1:25171/api/ws/other",
    "ws://example.com:25171/api/ws",
    "http://127.0.0.1:25171/api/ws",
  ]) {
    expect(endpoints.isGameSocket(new URL(url)), url).toBe(false);
  }
  const asset = "/assets/chunk-aBcDe123.js";
  expect(endpoints.isPreviewAsset(endpoints.clientUrl + asset)).toBe(true);
  for (const url of [
    "http://127.0.0.1:5173" + asset,
    endpoints.serverUrl + asset,
    endpoints.clientUrl + asset + "?query",
    endpoints.clientUrl + "/assets/chunk.js",
    endpoints.clientUrl + "/api/ws",
  ]) {
    expect(endpoints.isPreviewAsset(url), url).toBe(false);
  }
});
