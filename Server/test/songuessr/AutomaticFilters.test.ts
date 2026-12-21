import { describe, expect, test } from "bun:test";
import { Value } from "@sinclair/typebox/value";
import { SonGuessrService } from "../../src/application/SonGuessrService";
import { collectAutomaticCandidates } from "../../src/application/songuessr/AutomaticRounds";
import { MUSIC_POOL_MAX_IN_FLIGHT } from "../../src/application/songuessr/Records";
import { AppError } from "../../src/domain/Errors";
import type { MusicProvider } from "../../src/infrastructure/music/MusicProvider";
import {
  SonGuessrPayloadSchemas,
  type SongAutoFiltersInput,
  type SongSearchResult,
  type SonGuessrPrivateState,
  type SonGuessrRoomSnapshot,
} from "../../src/shared/Index";
import {
  chosenSongId,
  connection,
  createRoom,
  execute,
  joinRoom,
  lastEvent,
  provider,
  songs,
} from "./Fixtures";

const lists = (...ids: string[]) => ids.map((id) => ({ id }));
const excludedPlaylists = [{ id: "77" }];
const playlist = (id: string, tracks: SongSearchResult[], count = tracks.length) => ({
  info: { id, name: "测试歌单", songCount: count },
  songs: tracks,
});

const setup = async (
  filters: SongAutoFiltersInput,
  overrides: Partial<MusicProvider> = {},
  solo = true
) => {
  const service = new SonGuessrService({
    musicProvider: { ...provider, ...overrides },
    random: { nextInt: () => 0 },
  });
  const host = connection(service, "filter-host");
  const guest = connection(service, "filter-guest");
  await createRoom(service, host, { solo });
  if (!solo) await joinRoom(service, guest, "猜歌玩家");
  const payload = { questionMode: "automatic" as const, autoFilters: filters };
  expect(Value.Check(SonGuessrPayloadSchemas["song.room.updateSettings"], payload)).toBe(true);
  await execute(service, host, {
    id: "filters",
    type: "song.room.updateSettings",
    roomId: "1234",
    payload,
  });
  const start = () =>
    execute(service, host, { id: "start", type: "song.game.start", roomId: "1234", payload: {} });
  return { service, host, guest, start };
};

describe("自动出题多歌单", () => {
  test("解析回执给出与设置一致的编号，不能保存的歌单不加入草稿", async () => {
    const { service, host } = await setup(
      {},
      {
        getPlaylistSongs: async (id) => ({
          info: {
            id: `netease:${id}`,
            name: id === "42" ? "星空" : "长".repeat(200),
            songCount: 1,
          },
          songs: [songs.answer],
        }),
      }
    );
    const resolve = (value: string) =>
      execute(service, host, {
        id: `lookup-${value}`,
        type: "song.music.playlist.resolve",
        roomId: "1234",
        payload: { value },
      });
    await expect(resolve("00042")).resolves.toEqual({
      playlist: { id: "42", name: "星空", songCount: 1 },
    });
    await expect(resolve("43")).rejects.toMatchObject({ code: "INVALID_PLAYLIST" });
  });

  test("链接、编号和平台前缀按同一歌单去重，曲目取并集，每首只查一次热度", async () => {
    const reads: string[] = [];
    const lookups: string[] = [];
    const shared = { ...songs.wrong, id: "shared", title: "重复收录" };
    const { service, host, start } = await setup(
      {
        playlists: [
          { id: "https://music.example.com/playlist?id=42", name: "  第一张  " },
          ...lists("42", "netease:042", "43"),
        ],
        minPopularity: 50,
      },
      {
        getPlaylistSongs: async (id) => {
          reads.push(id);
          const tracks = id === "42" ? [songs.wrong, shared] : [shared, songs.answer];
          return playlist(
            id,
            tracks.map((song) => ({ ...song, popularity: undefined }))
          );
        },
        getSongPopularity: async (id) => {
          lookups.push(id);
          return id === "answer" ? 100 : 1;
        },
      }
    );
    expect(
      lastEvent<SonGuessrRoomSnapshot>(host, "song.room.snapshot").settings.autoFilters.playlists
    ).toEqual([{ id: "42", name: "第一张" }, { id: "43" }]);
    await start();
    expect(reads).toEqual(["42", "43"]);
    expect(lookups.sort()).toEqual(["answer", "shared", "wrong"]);
    expect(chosenSongId(service, "1234")).toBe("answer");
  });

  test("两组按平台区分同号，混合来源只在有曲目的各平台查一次歌手，交集后再屏蔽", async () => {
    const netease = { ...songs.wrong, id: "netease:1" };
    const qq = { ...songs.answer, id: "qq:2" };
    const artists: string[] = [];
    const { service, host } = await setup(
      {
        playlists: lists("42", "qq:42", "qq:43"),
        excludedPlaylists: lists("77", "qq:77"),
        artists: [{ id: "netease:7", name: "测试歌手" }],
      },
      {
        getLoginStatus: async (cookie, platform) => ({
          cookie,
          account: { platform, nickname: "号主", vipStatus: "nonVip" },
        }),
        getPlaylistSongs: async (id) => {
          if (id === "77") return playlist(id, []);
          if (id === "qq:77") return playlist(id, [{ ...netease, id: "qq:alternate" }]);
          return playlist(id, id === "42" ? [netease] : [qq, { ...qq, id: "qq:3" }]);
        },
        searchArtists: async (name, _limit, _cookie, options) => {
          expect(options?.platformPreference).toEqual(["qq", "netease"]);
          return [{ id: "qq:7", name }];
        },
        getArtistSongs: async (id) => {
          artists.push(id);
          return id === "qq:7" ? [qq] : [netease];
        },
      }
    );
    await execute(service, host, {
      id: "add-qq",
      type: "song.auth.useCookie",
      roomId: "1234",
      payload: { cookie: "qm_keyst=qq-cookie", platform: "qq" },
    });
    const room = service.rooms.get("1234")!;
    const result = await collectAutomaticCandidates(service.ctx, room, undefined);
    expect(artists.sort()).toEqual(["netease:7", "qq:7"]);
    expect(result.map((song) => song.id)).toEqual(["qq:2"]);
  });

  test("来源与屏蔽重叠只读一次，所有屏蔽先于热度检查生效", async () => {
    const reads: string[] = [];
    const lookups: string[] = [];
    const other = { ...songs.wrong, id: "other", title: "另一首" };
    const { service, start } = await setup(
      {
        playlists: lists("1", "2"),
        excludedPlaylists: lists("netease:1", "3", "03"),
        minPopularity: 1,
      },
      {
        getPlaylistSongs: async (id) => {
          reads.push(id);
          const tracks =
            id === "1" ? [other] : id === "3" ? [songs.wrong] : [songs.wrong, songs.answer];
          return playlist(
            id,
            tracks.map((song) => ({ ...song, popularity: undefined }))
          );
        },
        getSongPopularity: async (id) => {
          lookups.push(id);
          return 10;
        },
      }
    );
    await start();
    expect(reads).toEqual(["1", "2", "3"]);
    expect(lookups).toEqual(["answer"]);
    expect(chosenSongId(service, "1234")).toBe("answer");
  });

  test("限制同一轮在途读取，后续批次中的歌单也参与抽题", async () => {
    let active = 0;
    let peak = 0;
    const { start, service } = await setup(
      { playlists: lists("1", "2", "3", "4", "5"), excludedPlaylists: lists("6", "7") },
      {
        getPlaylistSongs: async (id) => {
          peak = Math.max(peak, ++active);
          await Promise.resolve();
          active--;
          return playlist(id, id === "5" ? [songs.answer] : [songs.wrong]);
        },
      }
    );
    await start();
    expect(peak).toBe(MUSIC_POOL_MAX_IN_FLIGHT);
    expect(chosenSongId(service, "1234")).toBe("answer");
  });

  test("只按歌手出题时仍排除全部屏蔽歌单，不读取默认榜", async () => {
    const reads: string[] = [];
    const alsoBlocked = { ...songs.wrong, id: "extra", title: "另一首" };
    const { service, start } = await setup(
      {
        artists: [{ id: "7", name: "歌手" }],
        excludedPlaylists: lists("77", "78"),
      },
      {
        getArtistSongs: async () => [songs.wrong, alsoBlocked, songs.answer],
        getPlaylistSongs: async (id) => {
          reads.push(id);
          return playlist(id, [id === "77" ? songs.wrong : alsoBlocked]);
        },
      }
    );
    await start();
    expect(reads).toEqual(["77", "78"]);
    expect(chosenSongId(service, "1234")).toBe("answer");
  });

  test("保存重启并重连后，两组歌单按原顺序同步，回合冻结独立副本", async () => {
    const filters = { playlists: lists("11", "12"), excludedPlaylists: lists("21", "22") };
    const { service, host, start } = await setup(filters, {
      getPlaylistSongs: async (id) => playlist(id, id === "12" ? [songs.answer] : [songs.wrong]),
    });
    const { sessionToken } = lastEvent<SonGuessrPrivateState>(host, "song.game.privateState");
    await start();
    const room = service.rooms.get("1234")!;
    for (const key of ["playlists", "excludedPlaylists"] as const) {
      const frozen = room.currentRound!.settings.autoFilters[key];
      expect(frozen).toEqual(filters[key]);
      expect(frozen[0]).not.toBe(room.settings.autoFilters[key][0]);
    }
    const restarted = new SonGuessrService({ musicProvider: provider });
    expect(restarted.restoreSnapshots(service.exportSnapshots(), Date.now())).toBe(1);
    const client = connection(restarted, "reconnect");
    await execute(restarted, client, {
      id: "reconnect",
      type: "song.room.reconnect",
      payload: { roomId: "1234", sessionToken },
    });
    const snapshot = lastEvent<SonGuessrRoomSnapshot>(client, "song.room.snapshot");
    expect(snapshot.settings.autoFilters).toMatchObject(filters);
    expect(chosenSongId(restarted, "1234")).toBe("answer");
  });

  test("旧单歌单快照不能丢掉筛选条件后继续恢复", async () => {
    const { service, start } = await setup(
      { playlists: lists("11") },
      { getPlaylistSongs: async (id) => playlist(id, [songs.answer]) }
    );
    await start();
    for (const key of ["playlist", "excludedPlaylist"]) {
      for (const inRound of [false, true]) {
        const [saved] = service.exportSnapshots();
        const target = inRound ? (saved.currentRound as typeof saved) : saved;
        target.settings = {
          ...(target.settings as object),
          autoFilters: { [key]: { id: "11" }, artists: [], minPopularity: 0 },
        };
        const restarted = new SonGuessrService({ musicProvider: provider });
        expect(restarted.restoreSnapshots([saved], Date.now())).toBe(0);
      }
    }
  });
});

describe("自动出题屏蔽歌单", () => {
  test("多人房保留原歌单筛选，按歌曲标识屏蔽并向玩家同步设置", async () => {
    const { service, guest, start } = await setup(
      { playlists: [{ id: "42" }], excludedPlaylists },
      {
        getPlaylistSongs: async (id) =>
          id === "77"
            ? playlist(id, [{ ...songs.wrong, title: "另一个版本" }])
            : playlist(id, [songs.wrong, songs.answer]),
      },
      false
    );
    const snapshot = () => lastEvent<SonGuessrRoomSnapshot>(guest, "song.room.snapshot");
    expect(snapshot().settings.autoFilters).toMatchObject({
      playlists: [{ id: "42" }],
      excludedPlaylists,
    });
    await execute(service, guest, {
      id: "ready",
      type: "song.player.setReady",
      roomId: "1234",
      payload: { ready: true },
    });
    await start();
    expect(snapshot().phase).toBe("playing");
    expect(chosenSongId(service, "1234")).toBe("answer");
  });

  test("只设置屏蔽时从默认榜排除同作品和关联音源，排除后才查询热度", async () => {
    const lookedUp: string[] = [];
    const { service, start } = await setup(
      { excludedPlaylists, minPopularity: 1 },
      {
        getPlaylistSongs: async (id) =>
          id === "77"
            ? playlist(id, [
                { ...songs.wrong, id: "qq:other" },
                { id: "alt", title: "另一曲", artist: "其他歌手" },
              ])
            : playlist(
                id,
                [songs.wrong, { ...songs.answer, id: "fork", sources: ["alt"] }, songs.answer].map(
                  (song) => ({ ...song, popularity: undefined })
                )
              ),
        getSongPopularity: async (id) => {
          lookedUp.push(id);
          return 10;
        },
      }
    );
    await start();
    expect(lookedUp).toEqual(["answer"]);
    expect(chosenSongId(service, "1234")).toBe("answer");
  });

  test("屏蔽全部歌曲或屏蔽歌单缺页都不能悄悄退回默认题库", async () => {
    for (const count of [1, 2]) {
      const { service, start } = await setup(
        { playlists: [{ id: "42" }], excludedPlaylists },
        {
          getPlaylistSongs: async (id) => playlist(id, [songs.answer], id === "77" ? count : 1),
        }
      );
      await expect(start()).rejects.toMatchObject({
        code: count === 1 ? "AUTO_NO_MATCH" : "INVALID_PLAYLIST",
      });
      expect(chosenSongId(service, "1234")).toBeUndefined();
    }
  });

  test("第二张屏蔽歌单缺页或读取失败时不能用第一张的结果继续出题", async () => {
    for (const incomplete of [true, false]) {
      const { service, start } = await setup(
        { excludedPlaylists: lists("77", "78") },
        {
          getPlaylistSongs: async (id) => {
            if (id === "77") return playlist(id, [songs.wrong]);
            if (id !== "78") return playlist(id, [songs.answer]);
            if (!incomplete) throw new AppError("MUSIC_API_UNAVAILABLE", "读取失败");
            return playlist(id, [songs.wrong], 2);
          },
        }
      );
      await expect(start()).rejects.toMatchObject({
        code: incomplete ? "INVALID_PLAYLIST" : "MUSIC_API_UNAVAILABLE",
      });
      expect(chosenSongId(service, "1234")).toBeUndefined();
    }
  });

  test("任一组后面的 QQ 歌单也要求房间有 QQ 账号", async () => {
    for (const key of ["playlists", "excludedPlaylists"]) {
      const { start } = await setup({ [key]: lists("1", "qq:42") });
      await expect(start()).rejects.toMatchObject({ code: "MUSIC_LOGIN_REQUIRED" });
    }
  });

  test("协议接受局部筛选，拒绝额外的指定歌曲列表", () => {
    const schema = SonGuessrPayloadSchemas["song.room.updateSettings"];
    const autoFilters = { artists: [], minPopularity: 0 };
    expect(Value.Check(schema, { autoFilters })).toBe(true);
    expect(
      Value.Check(schema, {
        autoFilters: {
          ...autoFilters,
          excludedPlaylists,
          selectedSongs: [{ id: "answer", title: "曲目", artist: "歌手" }],
        },
      })
    ).toBe(false);
  });
});
