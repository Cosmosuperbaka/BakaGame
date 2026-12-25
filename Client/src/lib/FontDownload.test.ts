import { createHash } from "node:crypto";
import { beforeEach, expect, it, vi } from "vitest";
import { downloadFont } from "../../scripts/font-download.mjs";

vi.mock("node:timers/promises", () => ({ setTimeout: vi.fn(() => Promise.resolve()) }));

const FONT = Buffer.from("字体内容");
const expected = { bytes: FONT.length, sha256: createHash("sha256").update(FONT).digest("hex") };
const release = { baseUrls: ["https://a.example.com/", "https://b.example.com/"] };
const fetched = vi.fn<(url: URL) => Promise<Response>>();
const get = () => downloadFont(release, "Font.ttf", expected, "缓存/Font.ttf");
const unavailable = () => Promise.resolve(new Response(null, { status: 503 }));

beforeEach(() => {
  fetched.mockReset();
  vi.stubGlobal("fetch", fetched);
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  return () => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  };
});

it("头一个源不行就换下一个", async () => {
  fetched.mockImplementationOnce(unavailable).mockResolvedValue(new Response(FONT));
  expect(await get()).toEqual(FONT);
  expect(fetched.mock.calls.map(([url]) => url.host)).toEqual(["a.example.com", "b.example.com"]);
});

it("几个源一时都不行，过一会儿从头再试一轮", async () => {
  fetched
    .mockImplementationOnce(unavailable)
    .mockImplementationOnce(unavailable)
    .mockResolvedValue(new Response(FONT));
  expect(await get()).toEqual(FONT);
  expect(fetched).toHaveBeenCalledTimes(3);
});

it("一直下不到、内容对不上都算失败，写明每一次的原因与该放到哪里", async () => {
  fetched.mockImplementation(({ host }) =>
    host === "a.example.com" ? unavailable() : Promise.resolve(new Response("别的内容"))
  );
  const message = await get().then(
    () => "",
    (error: Error) => error.message
  );
  expect(fetched).toHaveBeenCalledTimes(6);
  expect(message).toContain("HTTP 503");
  expect(message).toMatch(/长度|SHA-256/);
  expect(message).toContain("缓存/Font.ttf");
});
