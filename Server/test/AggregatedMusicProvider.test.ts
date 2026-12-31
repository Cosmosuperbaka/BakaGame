import { describe, expect, test, mock } from "bun:test";
import { AppError } from "../src/domain/Errors";
import { AggregatedMusicProvider } from "../src/infrastructure/music/AggregatedMusicProvider";
import type {
  MusicProvider,
  MusicLoginSession,
  MusicQrLoginCheck,
} from "../src/infrastructure/music/MusicProvider";
import type { AggregatedSongSearchResult } from "../src/infrastructure/music/MusicDeduplicator";
import type { SongDetails, SongPlaylistInfo, SongSearchResult } from "../src/shared/SonGuessr";

// 返回类型不注解成 MusicProvider：那会让 `expect(mock.getSong)` 被判成游离方法引用，
// satisfies 同样守住接口契约，又保留推断出的属性类型。
function createMockProvider(platform: "netease" | "qq", overrides: Partial<MusicProvider> = {}) {
  return {
    search: mock(async (_keyword: string, _limit?: number): Promise<SongSearchResult[]> => []),
    getSong: mock(async (id: string): Promise<SongDetails> => ({
      id: `${platform}:${id}`,
      title: "Test Song",
      artist: "Test Artist",
      album: "Test Album",
      durationMs: 200000,
      lyrics: [],
      audioUrl: `http://example.com/${platform}/${id}.mp3`,
      encyclopedia: { tags: [] },
    })),
    getSongMetadata: mock(async (id: string): Promise<SongDetails> => ({
      id: `${platform}:${id}`,
      title: "Test Song",
      artist: "Test Artist",
      album: "Test Album",
      durationMs: 200000,
      lyrics: [],
      audioUrl: "",
      encyclopedia: { tags: [] },
    })),
    getPlaylistSongs: mock(
      async (
        playlistId: string
      ): Promise<{ info: SongPlaylistInfo; songs: SongSearchResult[] }> => ({
        info: { id: playlistId, name: "Test Playlist", songCount: 0 },
        songs: [],
      })
    ),
    searchAlbums: mock(async () => []),
    getAlbumSongs: mock(async () => []),
    ...overrides,
  } satisfies MusicProvider;
}

describe("AggregatedMusicProvider", () => {
  test("猜番保留两边各自的出处，普通搜索仍然合并同一录音，不追加上游请求", async () => {
    const base = { title: "同一首歌", artist: "同一歌手", durationMs: 220000 };
    const neteaseProvider = createMockProvider("netease", {
      search: mock(async () => [{ id: "1", ...base }]),
    });
    const qqProvider = createMockProvider("qq", {
      search: mock(async () => [{ id: "qq:2", ...base }]),
    });
    const agg = new AggregatedMusicProvider({ neteaseProvider, qqProvider });
    const separate = await agg.search(base.title, 2, undefined, { separateRecordings: true });
    expect(separate.map((song) => song.id)).toEqual(["netease:1", "qq:2"]);
    expect(neteaseProvider.search).toHaveBeenCalledTimes(1);
    expect(qqProvider.search).toHaveBeenCalledTimes(1);
    expect(await agg.search(base.title, 2)).toHaveLength(1);
    expect(
      await agg.search(base.title, 1, undefined, {
        separateRecordings: true,
        platformPreference: ["qq", "netease"],
      })
    ).toMatchObject([{ id: "qq:2" }]);
  });

  test("search 并行调用双平台并进行聚合去重", async () => {
    const neteaseMock = createMockProvider("netease", {
      search: mock(async () => [
        {
          id: "netease:1001",
          title: "晴天 (2020 Remaster)",
          artist: "周杰伦",
          durationMs: 269000,
        },
      ]),
    });

    const qqMock = createMockProvider("qq", {
      search: mock(async () => [
        {
          id: "qq:0039MnYb0qxYhV",
          title: "晴天",
          artist: "周杰伦",
          durationMs: 269000,
        },
      ]),
    });

    const agg = new AggregatedMusicProvider({
      neteaseProvider: neteaseMock,
      qqProvider: qqMock,
    });

    // 两家音源都有账号：QQ 侧才会真的发检索。
    const results = (await agg.search("晴天", 10, {
      netease: "nc_cookie",
      qq: "qc_cookie",
    })) as AggregatedSongSearchResult[];
    expect(results.length).toBe(1);
    // 共有曲目归到网易云那一侧，哪怕 QQ 侧曲名更干净、徽章与播放源才一致。
    expect(results[0]?.id).toBe("netease:1001");
    expect(results[0]?.artist).toBe("周杰伦");
    expect(results[0]?.sources).toBeDefined();
    expect(results[0]?.sources?.length).toBe(2);
  });

  test("search 账号池为空时以匿名 QQ 补充：免费曲可播、会员曲不可播", async () => {
    const neteaseMock = createMockProvider("netease", {
      search: mock(async () => [
        { id: "netease:1001", title: "网易云同名曲", artist: "周杰伦", durationMs: 269000 },
      ]),
    });
    const qqMock = createMockProvider("qq", {
      search: mock(async () => [
        { id: "qq:free", title: "QQ 独占免费曲", artist: "某歌手", durationMs: 200000 },
        {
          id: "qq:vip",
          title: "QQ 独占会员曲",
          artist: "另一歌手",
          durationMs: 210000,
          requiresVip: true,
        },
      ]),
    });
    const agg = new AggregatedMusicProvider({ neteaseProvider: neteaseMock, qqProvider: qqMock });

    // 只有网易云凭据（房间没挂 QQ 账号）：QQ 走匿名补充，而不是整轮跳过。
    const results = await agg.search("独占", 10, { netease: "nc_cookie_only" });
    expect(qqMock.search).toHaveBeenCalledWith("独占", 10, undefined);
    expect(results.find((song) => song.id === "qq:free")?.playable).toBeUndefined();
    expect(results.find((song) => song.id === "qq:vip")?.playable).toBe(false);
  });

  test("search 匿名补充开关关闭时跳过 QQ，只回网易云结果", async () => {
    const neteaseMock = createMockProvider("netease", {
      search: mock(async () => [
        { id: "netease:1001", title: "晴天", artist: "周杰伦", durationMs: 269000 },
      ]),
    });
    const qqMock = createMockProvider("qq", {
      search: mock(async () => [
        { id: "qq:exclusive", title: "晴天", artist: "周杰伦", durationMs: 269000 },
      ]),
    });
    const agg = new AggregatedMusicProvider({
      neteaseProvider: neteaseMock,
      qqProvider: qqMock,
      allowAnonymousQqSearch: false,
    });

    const results = await agg.search("晴天", 10, { netease: "nc_cookie_only" });
    expect(qqMock.search).not.toHaveBeenCalled();
    expect(results.map((song) => song.id)).toEqual(["netease:1001"]);
  });

  test("search 按房间偏好决定共有曲目主实体：默认网易云，QQ-only 反转", async () => {
    const neteaseMock = createMockProvider("netease", {
      search: mock(async () => [
        { id: "netease:1001", title: "晴天", artist: "周杰伦", durationMs: 269000 },
      ]),
    });
    const qqMock = createMockProvider("qq", {
      search: mock(async () => [
        { id: "qq:1001", title: "晴天", artist: "周杰伦", durationMs: 269000 },
      ]),
    });
    const agg = new AggregatedMusicProvider({ neteaseProvider: neteaseMock, qqProvider: qqMock });
    const cookie = { qq: "qc_cookie_only" };

    // 只有 QQ 账号：默认偏好仍是网易云；传入反向偏好后共有曲目归 QQ。
    const neteaseFirst = await agg.search("晴天", 10, cookie);
    expect(neteaseFirst[0]?.id).toBe("netease:1001");

    const qqFirst = (await agg.search("晴天", 10, cookie, {
      platformPreference: ["qq", "netease"],
    })) as AggregatedSongSearchResult[];
    expect(qqFirst[0]?.id).toBe("qq:1001");
    expect(qqFirst[0]?.sources?.length).toBe(2);
  });

  test("匿名补充关闭时 QQ 歌单与歌手检索都不再发往上游", async () => {
    const neteaseMock = createMockProvider("netease", {
      searchArtists: mock(async () => [{ id: "netease:10", name: "周杰伦" }]),
      searchAlbums: mock(async () => [{ id: "netease:20", name: "范特西" }]),
    });
    const qqMock = createMockProvider("qq", {
      getPlaylistSongs: mock(async (id: string) => ({
        info: { id, name: "QQ Playlist", songCount: 0 },
        songs: [],
      })),
      searchArtists: mock(async () => [{ id: "qq:10", name: "周杰伦" }]),
    });
    const agg = new AggregatedMusicProvider({
      neteaseProvider: neteaseMock,
      qqProvider: qqMock,
      allowAnonymousQqSearch: false,
    });

    await agg.searchArtists("周杰伦", 10, { netease: "nc_cookie_only" });
    await agg.searchAlbums("范特西", 10, { netease: "nc_cookie_only" });
    expect(qqMock.searchArtists).not.toHaveBeenCalled();
    await expect(agg.getPlaylistSongs("qq:12345", { netease: "nc_cookie_only" })).rejects.toThrow(
      "QQ 音乐匿名音源已关闭"
    );
    expect(qqMock.getPlaylistSongs).not.toHaveBeenCalled();
  });

  test("search 非会员 QQ 账号池里，会员专享曲目标记不可播放", async () => {
    const neteaseMock = createMockProvider("netease", {
      search: mock(async () => [
        { id: "netease:1001", title: "晴天", artist: "周杰伦", durationMs: 269000 },
      ]),
    });
    const qqMock = createMockProvider("qq", {
      search: mock(async () => [
        {
          id: "qq:viponly",
          title: "反方向的钟",
          artist: "周杰伦",
          durationMs: 258000,
          requiresVip: true,
        },
      ]),
    });
    const agg = new AggregatedMusicProvider({ neteaseProvider: neteaseMock, qqProvider: qqMock });
    const cookie = { netease: "nc_cookie", qq: "qc_cookie" };

    const nonVip = await agg.search("周杰伦", 10, cookie, { vipPlatforms: [] });
    const blocked = nonVip.find((song) => song.id === "qq:viponly");
    expect(blocked?.playable).toBe(false);
    expect(blocked?.unplayableReason).toBe("需要 QQ 音乐会员账号");
    // 不可播的后置：能播的网易云结果排在它前面。
    expect(nonVip[0]?.id).toBe("netease:1001");

    const vip = await agg.search("周杰伦", 10, cookie, { vipPlatforms: ["qq"] });
    expect(vip.find((song) => song.id === "qq:viponly")?.playable).toBeUndefined();
  });

  test("单源搜索超时按单音源降级，不拖住另一侧", async () => {
    const neteaseMock = createMockProvider("netease", {
      search: mock(async () => [
        { id: "netease:1001", title: "晴天", artist: "周杰伦", durationMs: 269000 },
      ]),
    });
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    const qqMock = createMockProvider("qq", {
      search: mock(async () => {
        await pending;
        return [{ id: "qq:1001", title: "晴天", artist: "周杰伦", durationMs: 269000 }];
      }),
    });
    const agg = new AggregatedMusicProvider({
      neteaseProvider: neteaseMock,
      qqProvider: qqMock,
      searchTimeoutMs: { qq: 10 },
    });

    const started = Date.now();
    const results = await agg.search("晴天", 10, { netease: "nc", qq: "qc" });
    expect(results.map((song) => song.id)).toContain("netease:1001");
    expect(Date.now() - started).toBeLessThan(500);
    release();
  });

  test("search 在单边平台抛出异常时实现优雅降级不崩盘", async () => {
    const neteaseMock = createMockProvider("netease", {
      search: mock(async () => {
        throw new Error("Netease rate limited");
      }),
    });

    const qqMock = createMockProvider("qq", {
      search: mock(async () => [
        {
          id: "qq:0017K7gL4WYnw2",
          title: "反方向的钟",
          artist: "周杰伦",
          durationMs: 258000,
        },
      ]),
    });

    const agg = new AggregatedMusicProvider({
      neteaseProvider: neteaseMock,
      qqProvider: qqMock,
    });

    const results = await agg.search("反方向的钟", 5, { netease: "nc_cookie", qq: "qc_cookie" });
    expect(results.length).toBe(1);
    expect(results[0]?.title).toBe("反方向的钟");
    expect(results[0]?.artist).toBe("周杰伦");
  });

  test("getSong 路由至对应平台提供商", async () => {
    const neteaseMock = createMockProvider("netease");
    const qqMock = createMockProvider("qq");

    const agg = new AggregatedMusicProvider({
      neteaseProvider: neteaseMock,
      qqProvider: qqMock,
    });

    const song = await agg.getSong("qq:0017K7gL4WYnw2");
    expect(song.id).toBe("qq:0017K7gL4WYnw2");
    expect(qqMock.getSong).toHaveBeenCalled();
    expect(neteaseMock.getSong).not.toHaveBeenCalled();
  });

  test("getPlaylistSongs 识别 URN 前缀并分发至正确平台", async () => {
    const neteaseMock = createMockProvider("netease", {
      getPlaylistSongs: mock(async (id: string) => ({
        info: { id, name: "NCM Playlist", songCount: 1 },
        songs: [{ id: "netease:1", title: "NCM Track", artist: "Artist" }],
      })),
    });
    const qqMock = createMockProvider("qq", {
      getPlaylistSongs: mock(async (id: string) => ({
        info: { id, name: "QQ Playlist", songCount: 1 },
        songs: [{ id: "qq:2", title: "QQ Track", artist: "Artist" }],
      })),
    });

    const agg = new AggregatedMusicProvider({
      neteaseProvider: neteaseMock,
      qqProvider: qqMock,
    });

    const ncmList = await agg.getPlaylistSongs("netease:12345");
    expect(ncmList.songs[0]?.id).toBe("netease:1");
    expect(neteaseMock.getPlaylistSongs).toHaveBeenCalledWith("12345", undefined);

    const qqList = await agg.getPlaylistSongs("qq:88888");
    expect(qqList.songs[0]?.id).toBe("qq:2");
    expect(qqMock.getPlaylistSongs).toHaveBeenCalledWith("88888", undefined);
  });

  test("searchArtists 同名去重并交错保留双平台，按房间偏好选主条目", async () => {
    const neteaseMock = createMockProvider("netease", {
      searchArtists: mock(async () => [
        { id: "netease:only", name: "甲" },
        { id: "netease:shared", name: "共同" },
      ]),
    });
    const qqMock = createMockProvider("qq", {
      searchArtists: mock(async () => [
        { id: "qq:only", name: "乙" },
        { id: "qq:shared", name: "共同" },
      ]),
    });
    const agg = new AggregatedMusicProvider({ neteaseProvider: neteaseMock, qqProvider: qqMock });
    const cookie = { netease: "nc", qq: "qc" };

    const neteaseFirst = await agg.searchArtists("x", 10, cookie);
    expect(neteaseFirst.map((artist) => artist.name)).toEqual(["甲", "乙", "共同"]);
    expect(neteaseFirst.find((artist) => artist.name === "共同")?.id).toBe("netease:shared");

    const qqFirst = await agg.searchArtists("x", 10, cookie, {
      platformPreference: ["qq", "netease"],
    });
    expect(qqFirst.map((artist) => artist.name)).toEqual(["乙", "甲", "共同"]);
    expect(qqFirst.find((artist) => artist.name === "共同")?.id).toBe("qq:shared");
  });

  test("双平台聚合 Cookie 正确解构并透传给对应提供商", async () => {
    const neteaseMock = createMockProvider("netease", {
      getPlaylistSongs: mock(async (id: string, _cookie?: string) => ({
        info: { id, name: "NCM Playlist", songCount: 1 },
        songs: [{ id: "netease:1", title: "NCM Track", artist: "Artist" }],
      })),
      getSongPopularity: mock(async (_id: string, _cookie?: string) => 999),
      getSongChorus: mock(async (_id: string, _cookie?: string) => ({
        startTime: 1000,
        endTime: 5000,
      })),
      searchArtists: mock(async (_keyword: string, _limit?: number, _cookie?: string) => [
        { id: "netease:10", name: "Artist A" },
      ]),
      getArtistSongs: mock(async (_id: string, _cookie?: string) => [
        { id: "netease:1", title: "Artist Track", artist: "Artist A" },
      ]),
      searchAlbums: mock(async (_keyword: string, _limit?: number, _cookie?: string) => [
        { id: "netease:20", name: "Album A" },
      ]),
      getAlbumSongs: mock(async (_id: string, _cookie?: string) => [
        { id: "netease:1", title: "Album Track", artist: "Artist A" },
      ]),
    });
    const qqMock = createMockProvider("qq", {
      getPlaylistSongs: mock(async (id: string, _cookie?: string) => ({
        info: { id, name: "QQ Playlist", songCount: 1 },
        songs: [{ id: "qq:2", title: "QQ Track", artist: "Artist" }],
      })),
      getSongPopularity: mock(async (_id: string, _cookie?: string) => 888),
      getSongChorus: mock(async (_id: string, _cookie?: string) => ({
        startTime: 2000,
        endTime: 6000,
      })),
      searchArtists: mock(async (_keyword: string, _limit?: number, _cookie?: string) => [
        { id: "qq:20", name: "Artist B" },
      ]),
      getArtistSongs: mock(async (_id: string, _cookie?: string) => [
        { id: "qq:2", title: "Artist Track QQ", artist: "Artist B" },
      ]),
    });

    const agg = new AggregatedMusicProvider({
      neteaseProvider: neteaseMock,
      qqProvider: qqMock,
    });

    const aggregatedCookie = { netease: "nc_cookie_123", qq: "qc_cookie_456" };

    // 1. getPlaylistSongs
    await agg.getPlaylistSongs("netease:12345", aggregatedCookie);
    expect(neteaseMock.getPlaylistSongs).toHaveBeenCalledWith("12345", "nc_cookie_123");

    await agg.getPlaylistSongs("qq:88888", aggregatedCookie);
    expect(qqMock.getPlaylistSongs).toHaveBeenCalledWith("88888", "qc_cookie_456");

    // 2. getSongPopularity & getSongChorus
    const ncmPop = await agg.getSongPopularity("netease:100", aggregatedCookie);
    expect(ncmPop).toBe(999);
    expect(neteaseMock.getSongPopularity).toHaveBeenCalledWith("100", "nc_cookie_123");

    const qqPop = await agg.getSongPopularity("qq:200", aggregatedCookie);
    expect(qqPop).toBe(888);
    expect(qqMock.getSongPopularity).toHaveBeenCalledWith("200", "qc_cookie_456");

    const ncmChorus = await agg.getSongChorus("netease:100", aggregatedCookie);
    expect(ncmChorus?.startTime).toBe(1000);
    expect(neteaseMock.getSongChorus).toHaveBeenCalledWith("100", "nc_cookie_123");

    const qqChorus = await agg.getSongChorus("qq:200", aggregatedCookie);
    expect(qqChorus?.startTime).toBe(2000);
    expect(qqMock.getSongChorus).toHaveBeenCalledWith("200", "qc_cookie_456");

    // 3. searchArtists & getArtistSongs
    await agg.searchArtists("周杰伦", 10, aggregatedCookie);
    expect(neteaseMock.searchArtists).toHaveBeenCalledWith("周杰伦", 10, "nc_cookie_123");
    expect(qqMock.searchArtists).toHaveBeenCalledWith("周杰伦", 10, "qc_cookie_456");

    await agg.getArtistSongs("netease:10", aggregatedCookie);
    expect(neteaseMock.getArtistSongs).toHaveBeenCalledWith("10", "nc_cookie_123");

    await agg.getArtistSongs("qq:20", aggregatedCookie);
    expect(qqMock.getArtistSongs).toHaveBeenCalledWith("20", "qc_cookie_456");

    // 4. searchAlbums & getAlbumSongs
    await agg.searchAlbums("范特西", 5, aggregatedCookie);
    expect(neteaseMock.searchAlbums).toHaveBeenCalledWith("范特西", 5, "nc_cookie_123");

    await agg.getAlbumSongs("netease:20", aggregatedCookie);
    expect(neteaseMock.getAlbumSongs).toHaveBeenCalledWith("20", "nc_cookie_123");
  });

  test("getSongAudio 只向原平台要地址，拿不到才按给的曲目信息换到另一侧", async () => {
    const getSongAudio = mock(async () => "https://cdn.example/netease.mp3");
    const refreshSongAudio = mock(async () => "https://cdn.example/netease-fresh.mp3");
    const netease = createMockProvider("netease", { getSongAudio, refreshSongAudio });
    const hit = { id: "qq:hit", title: "晚风", artist: "小溪", durationMs: 200_000 };
    const qq = createMockProvider("qq", {
      search: mock(async () => [hit]),
      getSong: mock(async () => ({
        ...hit,
        lyrics: [],
        audioUrl: "https://cdn.example/qq.mp3",
        encyclopedia: { tags: [] },
      })),
    });
    const music = new AggregatedMusicProvider({ neteaseProvider: netease, qqProvider: qq });
    const hint = { title: "晚风", artist: "小溪", durationMs: 200_500 };

    expect(await music.getSongAudio("netease:7", undefined, { hint })).toBe(
      "https://cdn.example/netease.mp3"
    );
    expect(await music.getSongAudio("netease:7", undefined, { hint, fresh: true })).toBe(
      "https://cdn.example/netease-fresh.mp3"
    );
    expect(netease.getSong).not.toHaveBeenCalled();
    expect(qq.search).not.toHaveBeenCalled();

    getSongAudio.mockImplementation(() => Promise.reject(new Error("没有可用地址")));
    expect(await music.getSongAudio("netease:7", undefined, { hint })).toBe(
      "https://cdn.example/qq.mp3"
    );
    // 时长对不上就不是同一条录音：宁可放不出来，也不放错。
    const other = { ...hint, durationMs: 90_000 };
    await expect(music.getSongAudio("netease:7", undefined, { hint: other })).rejects.toThrow(
      "没有可用地址"
    );
  });

  test("getSong 主平台失败时按歌名+歌手跨平台 Failover", async () => {
    const neteaseMock = createMockProvider("netease", {
      getSong: mock(async () => {
        throw new Error("netease song unavailable");
      }),
      getSongMetadata: mock(async () => ({
        id: "netease:1001",
        title: "反方向的钟",
        artist: "周杰伦",
        album: "范特西",
        durationMs: 258000,
        lyrics: [],
        audioUrl: "",
        encyclopedia: { tags: [] },
      })),
    });
    const qqMock = createMockProvider("qq", {
      search: mock(async () => [
        { id: "qq:other", title: "另一首歌", artist: "周杰伦", durationMs: 258000 },
        { id: "qq:instrumental", title: "反方向的钟 (伴奏)", artist: "周杰伦", durationMs: 258000 },
        { id: "qq:homonym", title: "反方向的钟", artist: "另一位歌手" },
        { id: "qq:hit", title: "反方向的钟", artist: "周杰伦", durationMs: 258500 },
      ]),
      getSong: mock(async (id: string) => ({
        id: `qq:${id}`,
        title: "反方向的钟",
        artist: "周杰伦",
        album: "范特西",
        durationMs: 258500,
        lyrics: [],
        audioUrl: "https://cdn.example/qq-failover.mp3",
        encyclopedia: { tags: [] },
      })),
    });

    const agg = new AggregatedMusicProvider({ neteaseProvider: neteaseMock, qqProvider: qqMock });
    const song = await agg.getSong("netease:1001");
    expect(song.audioUrl).toBe("https://cdn.example/qq-failover.mp3");
    expect(song.id).toBe("qq:hit");
    expect(qqMock.search).toHaveBeenCalled();
  });

  test.each([
    { title: "同名", artist: "别人", durationMs: 201000 },
    { title: "同名", artist: "原歌手", durationMs: 263000 },
    { title: "同名的另一首", artist: "原歌手", durationMs: 200000 },
    { title: "同名", artist: "未知歌手" },
    { title: "同名 (without vocal)", artist: "原歌手", durationMs: 200000 },
  ])("音源兜底没有同一录音时不取搜索首项 %j", async (candidate) => {
    const original = new Error("primary unavailable");
    const neteaseProvider = createMockProvider("netease", {
      getSong: mock(async () => {
        throw original;
      }),
    });
    const qqProvider = createMockProvider("qq", {
      search: mock(async () => [{ id: "qq:wrong", ...candidate }]),
    });
    const agg = new AggregatedMusicProvider({ neteaseProvider, qqProvider });
    await expect(
      agg.getSong("netease:1", undefined, {
        hint: { title: "同名", artist: "原歌手", durationMs: 200000 },
      })
    ).rejects.toBe(original);
    expect(qqProvider.getSong).not.toHaveBeenCalled();
  });

  test("检索命中后备用源的详情与原歌曲冲突也不换歌", async () => {
    const original = new Error("primary unavailable");
    const neteaseProvider = createMockProvider("netease", {
      getSong: mock(async () => {
        throw original;
      }),
    });
    const hint = { title: "原曲", artist: "原歌手", durationMs: 200000 };
    const qqProvider = createMockProvider("qq", {
      search: mock(async () => [{ id: "qq:hit", ...hint }]),
    });
    const agg = new AggregatedMusicProvider({ neteaseProvider, qqProvider });
    await expect(agg.getSong("netease:1", undefined, { hint })).rejects.toBe(original);
    expect(qqProvider.getSong).toHaveBeenCalledTimes(1);
  });

  test("getSong 带曲目提示时，原平台被限流也能跨平台兜底，且不再回源取元数据", async () => {
    const rateLimited = () => {
      throw new AppError("MUSIC_API_RATE_LIMITED", "操作频繁，请稍候再试");
    };
    const neteaseMock = createMockProvider("netease", {
      getSong: mock(async () => rateLimited()),
      getSongMetadata: mock(async () => rateLimited()),
    });
    const qqMock = createMockProvider("qq", {
      search: mock(async () => [
        { id: "qq:hit", title: "反方向的钟", artist: "周杰伦", durationMs: 258500 },
      ]),
      getSong: mock(async (id: string) => ({
        id: `qq:${id}`,
        title: "反方向的钟",
        artist: "周杰伦",
        album: "范特西",
        durationMs: 258500,
        lyrics: [],
        audioUrl: "https://cdn.example/qq-hinted.mp3",
        encyclopedia: { tags: [] },
      })),
    });

    const agg = new AggregatedMusicProvider({ neteaseProvider: neteaseMock, qqProvider: qqMock });
    const song = await agg.getSong("netease:1001", undefined, {
      hint: { title: "反方向的钟", artist: "周杰伦", durationMs: 258000 },
    });
    expect(song.audioUrl).toBe("https://cdn.example/qq-hinted.mp3");
    expect(neteaseMock.getSongMetadata).not.toHaveBeenCalled();
    // 没有提示时仍要回源取元数据，撞上限流就落空：证明提示确实改变了结果。
    await expect(agg.getSong("netease:1001")).rejects.toThrow("操作频繁");
  });

  test("getSong 主平台失败且备选平台也取不到时抛原错误", async () => {
    const neteaseMock = createMockProvider("netease", {
      getSong: mock(async () => {
        throw new Error("primary down");
      }),
      getSongMetadata: mock(async () => ({
        id: "netease:1001",
        title: "无人知",
        artist: "无名",
        album: "",
        durationMs: 100000,
        lyrics: [],
        audioUrl: "",
        encyclopedia: { tags: [] },
      })),
    });
    const qqMock = createMockProvider("qq", {
      search: mock(async () => []),
    });

    const agg = new AggregatedMusicProvider({ neteaseProvider: neteaseMock, qqProvider: qqMock });
    await expect(agg.getSong("netease:1001")).rejects.toThrow("primary down");
  });

  test("refreshSongAudio 优先直连 provider 的刷新能力，并按平台路由", async () => {
    const neteaseMock = createMockProvider("netease", {
      refreshSongAudio: mock(async () => "https://cdn.example/ncm-refresh.mp3"),
    });
    const qqMock = createMockProvider("qq", {
      refreshSongAudio: mock(async () => "https://cdn.example/qq-refresh.mp3"),
    });
    const agg = new AggregatedMusicProvider({ neteaseProvider: neteaseMock, qqProvider: qqMock });

    expect(await agg.refreshSongAudio("netease:1")).toBe("https://cdn.example/ncm-refresh.mp3");
    expect(await agg.refreshSongAudio("qq:2")).toBe("https://cdn.example/qq-refresh.mp3");
  });

  test("searchAmllTtmlLyrics 先问网易、为空再问 QQ", async () => {
    const neteaseMock = createMockProvider("netease", {
      searchAmllTtmlLyrics: mock(async () => undefined),
    });
    const qqMock = createMockProvider("qq", {
      searchAmllTtmlLyrics: mock(async () => "<tt>qq 歌词</tt>"),
    });
    const agg = new AggregatedMusicProvider({ neteaseProvider: neteaseMock, qqProvider: qqMock });
    expect(await agg.searchAmllTtmlLyrics("歌名", "歌手")).toBe("<tt>qq 歌词</tt>");
  });

  test("扫码登录按平台路由到对应 provider", async () => {
    const neteaseMock = createMockProvider("netease", {
      createQrLogin: mock(async () => ({ key: "ncm", qrUrl: "ncm://qr", qrImage: "ncm-img" })),
      checkQrLogin: mock(async (): Promise<MusicQrLoginCheck> => ({
        status: "waiting",
        message: "ncm",
      })),
      getLoginStatus: mock(async (): Promise<MusicLoginSession> => ({
        cookie: "ncm_cookie",
        account: { platform: "netease", userId: "1", nickname: "NCM", vipStatus: "nonVip" },
      })),
    });
    const qqMock = createMockProvider("qq", {
      createQrLogin: mock(async () => ({ key: "qq", qrUrl: "qq://qr", qrImage: "qq-img" })),
      checkQrLogin: mock(async (): Promise<MusicQrLoginCheck> => ({
        status: "authorized",
        message: "qq",
      })),
      getLoginStatus: mock(async (): Promise<MusicLoginSession> => ({
        cookie: "qq_cookie",
        account: { platform: "qq", userId: "2", nickname: "QQ", vipStatus: "vip" },
      })),
    });
    const agg = new AggregatedMusicProvider({ neteaseProvider: neteaseMock, qqProvider: qqMock });

    expect((await agg.createQrLogin("qq", "qq")).key).toBe("qq");
    expect((await agg.createQrLogin("netease")).key).toBe("ncm");
    expect((await agg.checkQrLogin("k", "qq")).status).toBe("authorized");
    expect((await agg.getLoginStatus("c", "qq")).account.nickname).toBe("QQ");
    expect((await agg.getLoginStatus("c", "netease")).account.nickname).toBe("NCM");
  });
});

describe("浏览器拿到地址却不能起播时的同录音检索", () => {
  const hint = { title: "Test Song", artist: "Test Artist", durationMs: 200000 };
  test("只向另一平台发送它自己的凭据，不重新请求原平台", async () => {
    const netease = createMockProvider("netease");
    const qq = createMockProvider("qq", {
      search: mock(async () => [{ id: "qq:accepted", ...hint }]),
    });
    const agg = new AggregatedMusicProvider({ neteaseProvider: netease, qqProvider: qq });
    await expect(
      agg.findAlternateAudio("netease:100", hint, {
        netease: "origin",
        qq: "target",
      })
    ).resolves.toBe("http://example.com/qq/accepted.mp3");
    expect(qq.search).toHaveBeenCalledWith("Test Song Test Artist", 5, "target");
    expect(qq.getSong).toHaveBeenCalledWith("accepted", "target");
    expect(netease.getSongMetadata).not.toHaveBeenCalled();
    expect(netease.search).not.toHaveBeenCalled();
  });

  test("不允许匿名补充检索时不请求，候选实际为现场版时不可替换", async () => {
    const netease = createMockProvider("netease");
    const qq = createMockProvider("qq", {
      search: mock(async () => [{ id: "qq:live", ...hint }]),
      getSong: mock(async () => ({
        ...(await netease.getSong("100")),
        title: "Test Song (Live)",
      })),
    });
    const agg = new AggregatedMusicProvider({
      neteaseProvider: netease,
      qqProvider: qq,
      allowAnonymousQqSearch: false,
    });
    await expect(agg.findAlternateAudio("netease:100", hint)).resolves.toBeUndefined();
    expect(qq.search).not.toHaveBeenCalled();
    await expect(
      agg.findAlternateAudio("netease:100", hint, { qq: "target" })
    ).resolves.toBeUndefined();
    expect(qq.getSong).toHaveBeenCalledTimes(1);
  });
});

describe("AggregatedMusicProvider：跨平台兜底得到的歌曲标识", () => {
  test("QQ 歌曲失败转网易云兜底后，返回带前缀的标识且可继续刷新播放地址", async () => {
    // 真实的网易云 provider 返回裸数字标识；聚合层必须自己补平台前缀。
    const refreshed: string[] = [];
    const qqMock = createMockProvider("qq", {
      getSong: mock(async () => {
        throw new Error("qq song unavailable");
      }),
    });
    const neteaseMock = createMockProvider("netease", {
      search: mock(async () => [
        { id: "5001", title: "反方向的钟", artist: "周杰伦", durationMs: 258000 },
      ]),
      getSong: mock(async (id: string) => ({
        id,
        title: "反方向的钟",
        artist: "周杰伦",
        durationMs: 258000,
        lyrics: [],
        audioUrl: "https://cdn.example/netease-failover.mp3",
        encyclopedia: { tags: [] },
      })),
      refreshSongAudio: mock(async (id: string) => {
        refreshed.push(id);
        return "https://cdn.example/netease-refreshed.mp3";
      }),
    });

    const agg = new AggregatedMusicProvider({ neteaseProvider: neteaseMock, qqProvider: qqMock });
    const song = await agg.getSong("qq:0039abc", undefined, {
      hint: { title: "反方向的钟", artist: "周杰伦", durationMs: 258000 },
    });

    expect(song.id).toBe("netease:5001");
    expect(song.audioUrl).toBe("https://cdn.example/netease-failover.mp3");
    await expect(agg.refreshSongAudio(song.id)).resolves.toBe(
      "https://cdn.example/netease-refreshed.mp3"
    );
    expect(refreshed).toEqual(["5001"]);
  });

  test("网易云歌曲失败转 QQ 兜底后，标识同样带 qq 前缀", async () => {
    const neteaseMock = createMockProvider("netease", {
      getSong: mock(async () => {
        throw new Error("netease song unavailable");
      }),
    });
    const qqMock = createMockProvider("qq", {
      search: mock(async () => [
        { id: "qq:hit", title: "反方向的钟", artist: "周杰伦", durationMs: 258000 },
      ]),
      getSong: mock(async (id: string) => ({
        id,
        title: "反方向的钟",
        artist: "周杰伦",
        durationMs: 258000,
        lyrics: [],
        audioUrl: "https://cdn.example/qq.mp3",
        encyclopedia: { tags: [] },
      })),
    });

    const agg = new AggregatedMusicProvider({ neteaseProvider: neteaseMock, qqProvider: qqMock });
    const song = await agg.getSong("netease:1001", undefined, {
      hint: { title: "反方向的钟", artist: "周杰伦", durationMs: 258000 },
    });
    expect(song.id).toBe("qq:hit");
  });
});

describe("AggregatedMusicProvider：QQ 没有专辑接口", () => {
  test("专辑检索只发网易云，不产出点不开的 QQ 专辑", async () => {
    const neteaseMock = createMockProvider("netease", {
      searchAlbums: mock(async () => [{ id: "netease:20", name: "范特西", artist: "周杰伦" }]),
    });
    const qqMock = createMockProvider("qq", {
      searchAlbums: mock(async () => [{ id: "qq:0039abc", name: "范特西", artist: "周杰伦" }]),
    });
    const agg = new AggregatedMusicProvider({ neteaseProvider: neteaseMock, qqProvider: qqMock });

    const albums = await agg.searchAlbums("范特西", 10, { netease: "nc", qq: "qc" });
    expect(albums.map((album) => album.id)).toEqual(["netease:20"]);
    expect(qqMock.searchAlbums).not.toHaveBeenCalled();
  });

  test("QQ 专辑曲目如实报不可用，由调用方按候选不可用处理，不去检索专辑标识", async () => {
    const qqMock = createMockProvider("qq", {
      search: mock(async () => [{ id: "qq:wrong", title: "不该被检索", artist: "x" }]),
    });
    const agg = new AggregatedMusicProvider({
      neteaseProvider: createMockProvider("netease"),
      qqProvider: qqMock,
    });

    await expect(agg.getAlbumSongs("qq:0039abc", { qq: "qc" })).rejects.toMatchObject({
      code: "SONG_NOT_FOUND",
    });
    expect(qqMock.getAlbumSongs).not.toHaveBeenCalled();
    expect(qqMock.search).not.toHaveBeenCalled();
  });
});

describe("AggregatedMusicProvider · 跨平台兜底失败留痕", () => {
  test("兜底也失败时仍抛原错误，吞掉的兜底错误以信息级记日志", async () => {
    const infos: Array<{ message: string; context?: Record<string, unknown> }> = [];
    const logger = {
      debug: () => {},
      info: (message: string, context?: Record<string, unknown>) =>
        infos.push({ message, context }),
      warn: () => {},
      error: () => {},
    };
    const original = new Error("netease song unavailable");
    const neteaseMock = createMockProvider("netease", {
      getSong: mock(async () => {
        throw original;
      }),
    });
    const qqMock = createMockProvider("qq", {
      search: mock(async () => {
        throw new AppError("MUSIC_API_RATE_LIMITED", "QQ 限流");
      }),
    });
    const agg = new AggregatedMusicProvider({
      neteaseProvider: neteaseMock,
      qqProvider: qqMock,
      logger: logger as never,
    });

    await expect(
      agg.getSong("netease:1001", undefined, { hint: { title: "反方向的钟", artist: "周杰伦" } })
    ).rejects.toBe(original);
    const swallowed = infos.find((entry) => entry.message.includes("Failover"));
    expect(swallowed?.context).toMatchObject({ songId: "netease:1001", targetPlatform: "qq" });
    expect(JSON.stringify(swallowed?.context)).toContain("QQ 限流");
  });
});

describe("AggregatedMusicProvider · 翻唱原曲 ID", () => {
  test("翻唱指向的原曲 ID 与自身 ID 一起补成 URN，回指原版能直接取歌", async () => {
    // 网易云详情里的 originSongSimpleData.songId 是裸标识；只补自身 ID 时，拿它回指原版
    // 会因为不是 URN 抛 INVALID_SONG_URN，判对时也比不上 URN 形态的答案 ID。
    const cover = (id: string): SongDetails => ({
      id,
      title: "君の知らない物語",
      artist: "翻唱歌手",
      lyrics: [],
      audioUrl: "https://audio.invalid/cover.mp3",
      encyclopedia: { tags: [] },
      originCoverType: 2,
      originSongId: "26608973",
    });
    const neteaseMock = createMockProvider("netease", {
      getSong: mock(async (id: string) => cover(id)),
      getSongMetadata: mock(async (id: string) => cover(id)),
      search: mock(async () => [{ ...cover("2001"), originSongId: "26608973" }]),
    });
    const agg = new AggregatedMusicProvider({
      neteaseProvider: neteaseMock,
      qqProvider: createMockProvider("qq"),
    });

    expect(await agg.getSong("netease:2001")).toMatchObject({
      id: "netease:2001",
      originSongId: "netease:26608973",
    });
    expect(await agg.getSongMetadata("netease:2001")).toMatchObject({
      originSongId: "netease:26608973",
    });
    const [found] = await agg.search("君の知らない物語", 5);
    expect(found?.originSongId).toBe("netease:26608973");
    // 回指原版走的是同一个 getSong，URN 形态才能被解析。
    await agg.getSong(found!.originSongId!);
    expect(neteaseMock.getSong).toHaveBeenLastCalledWith("26608973", undefined);
  });
});
