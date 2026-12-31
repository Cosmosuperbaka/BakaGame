import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { NeteaseMusicProvider } from "../../src/infrastructure/music/netease/NeteaseMusicProvider";
import { fakeFetch } from "../support/Fetch";

type UrlQuery = { id: string | number; level?: string; br?: number; crypto?: string };

const providerWith = (respond: (query: UrlQuery) => Promise<unknown>) => {
  const calls = { v1: [] as UrlQuery[], bitrates: [] as number[] };
  const provider = new NeteaseMusicProvider({
    minRequestIntervalMs: 0,
    loadApi: async () => ({
      song_url_v1: async (query: UrlQuery) => {
        calls.v1.push({ id: query.id, level: query.level });
        return respond(query);
      },
      song_url: async (query: UrlQuery) => {
        calls.bitrates.push(query.br!);
        return respond(query);
      },
    }),
  });
  return { provider, calls };
};

describe("网易云按音质取播放地址", () => {
  const originalFetch = globalThis.fetch;
  beforeEach(() => {
    globalThis.fetch = fakeFetch(async () => {
      throw new Error("测试禁止网络请求");
    });
  });
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  test("按档接口不可用时，标准、较高、极高仍能独立取得对应码率", async () => {
    const { provider, calls } = providerWith(async ({ level, br }) => {
      if (level) throw new Error("平台拒绝了本次请求");
      return { body: { data: [{ url: "http://music.example.com/file.mp3", br, type: "mp3" }] } };
    });
    for (const quality of ["standard", "higher", "exhigh"] as const) {
      await expect(provider.getSongAudioVariant("8", quality)).resolves.toEqual({
        quality,
        format: "mp3",
        url: "https://music.example.com/file.mp3",
      });
    }
    expect(calls.v1).toEqual([]);
    expect(calls.bitrates).toEqual([128_000, 192_000, 320_000]);
  });

  test("最大码率不等同无损，按返回的文件识别降档，未知档位不冒充母带", async () => {
    const { provider, calls } = providerWith(async ({ id }) => ({
      body: {
        data: [
          {
            url: "https://music.example.com/file",
            ...(id === "1" ? { type: "flac" } : { br: 128_000, type: "mp3" }),
          },
        ],
      },
    }));
    await expect(provider.getSongAudioVariant("1", "lossless")).resolves.toMatchObject({
      quality: "lossless",
    });
    await expect(provider.getSongAudioVariant("2", "lossless")).resolves.toMatchObject({
      quality: "standard",
    });
    await expect(provider.getSongAudioVariant("3", "master")).resolves.toMatchObject({
      quality: "standard",
    });
    expect(calls.bitrates).toEqual([999_000, 999_000]);
    expect(calls.v1).toEqual([{ id: "3", level: "jymaster" }]);
  });

  test("码率接口的试听片段不可拿来救场，不把请求失败当成曲目缺档", async () => {
    const { provider } = providerWith(async ({ id }) =>
      id === "1"
        ? {
            body: {
              data: [
                { url: "https://music.example.com/trial.mp3", br: 128_000, freeTrialInfo: {} },
              ],
            },
          }
        : { body: { code: 401, message: "请求暂不可用" } }
    );
    await expect(provider.getSongAudioVariant("1", "standard")).rejects.toMatchObject({
      code: "SONG_UNAVAILABLE",
    });
    await expect(provider.getSongAudioVariant("2", "standard")).rejects.toMatchObject({
      code: "MUSIC_API_FAILED",
    });
  });

  test("没有额外的 xeapi 公钥时仍能通过接口包按指定音质取整曲", async () => {
    const { provider } = providerWith(async ({ crypto, level }) => {
      if (crypto !== "eapi") throw new Error("xeapi public key is missing");
      return {
        body: { data: [{ url: "https://music.example.com/full.flac", level, type: "flac" }] },
      };
    });
    await expect(provider.getSongAudioVariant("7", "master")).resolves.toEqual({
      quality: "master",
      url: "https://music.example.com/full.flac",
      format: "flac",
    });
  });

  test("统一档位换成接口的 level，回报响应里的实际档位与格式，地址转 HTTPS", async () => {
    const { provider, calls } = providerWith(async () => ({
      body: {
        data: [
          { id: 7, url: "http://m701.music.example.net/7.flac", level: "jyeffect", type: "FLAC" },
        ],
      },
    }));
    await expect(provider.getSongAudioVariant("7", "effect")).resolves.toEqual({
      url: "https://m701.music.example.net/7.flac",
      quality: "effect",
      format: "flac",
    });
    expect(calls.v1).toEqual([{ id: "7", level: "jyeffect" }]);
    expect(calls.bitrates).toHaveLength(0);
  });

  test("上游降档时报实际档位，不当作请求的那一档", async () => {
    const { provider } = providerWith(async () => ({
      body: {
        data: [
          { id: 7, url: "https://m701.music.example.net/7.mp3", level: "exhigh", type: "mp3" },
        ],
      },
    }));
    await expect(provider.getSongAudioVariant("7", "master")).resolves.toMatchObject({
      quality: "exhigh",
      format: "mp3",
    });
  });

  test("每次只查指定档，试听片段与空地址都报缺档且不走解灰", async () => {
    const { provider, calls } = providerWith(async ({ br }) =>
      br === 999_000
        ? { body: { data: [{ url: "https://m701.music.example.net/sq.flac", level: "lossless" }] } }
        : {
            body: {
              data: [
                {
                  url: "https://m701.music.example.net/trial.mp3",
                  freeTrialInfo: { start: 0, end: 30 },
                },
              ],
            },
          }
    );
    await expect(provider.getSongAudioVariant("8", "hires")).rejects.toMatchObject({
      code: "SONG_UNAVAILABLE",
    });
    await expect(provider.getSongAudioVariant("8", "lossless")).resolves.toMatchObject({
      quality: "lossless",
      url: "https://m701.music.example.net/sq.flac",
    });
    expect(calls.v1.map((call) => call.level)).toEqual(["hires"]);
    expect(calls.bitrates).toEqual([999_000]);

    const empty = providerWith(async () => ({ body: { data: [{ url: null, code: 404 }] } }));
    await expect(empty.provider.getSongAudioVariant("9", "master")).rejects.toMatchObject({
      code: "SONG_UNAVAILABLE",
    });
    expect(empty.calls.v1.map((call) => call.level)).toEqual(["jymaster"]);
    expect(empty.calls.bitrates).toHaveLength(0);
  });

  test("同一档命中短缓存；拿不到的结果不缓存，下次重新回源", async () => {
    let attempt = 0;
    const { provider, calls } = providerWith(async () => {
      attempt += 1;
      return attempt === 1
        ? { body: { data: [{ url: null }] } }
        : { body: { data: [{ url: "https://m701.music.example.net/ok.mp3", level: "standard" }] } };
    });
    await expect(provider.getSongAudioVariant("10", "standard")).rejects.toMatchObject({
      code: "SONG_UNAVAILABLE",
    });
    await expect(provider.getSongAudioVariant("10", "standard")).resolves.toMatchObject({
      quality: "standard",
    });
    await expect(provider.getSongAudioVariant("10", "standard")).resolves.toMatchObject({
      quality: "standard",
    });
    expect(calls.bitrates).toEqual([128_000, 128_000]);
  });
});
