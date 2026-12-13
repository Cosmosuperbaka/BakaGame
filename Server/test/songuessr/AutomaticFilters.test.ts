import { describe, expect, test } from "bun:test";
import { Value } from "@sinclair/typebox/value";
import { SonGuessrService } from "../../src/application/SonGuessrService";
import type { MusicProvider } from "../../src/infrastructure/music/MusicProvider";
import {
  SonGuessrPayloadSchemas,
  type SongAutoFiltersInput,
  type SongSearchResult,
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

const excludedPlaylist = { id: "77" };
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

describe("自动出题屏蔽歌单", () => {
  test("多人房保留原歌单筛选，按歌曲标识屏蔽并向玩家同步设置", async () => {
    const { service, guest, start } = await setup(
      { playlist: { id: "42" }, excludedPlaylist },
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
      playlist: { id: "42" },
      excludedPlaylist,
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
      { excludedPlaylist, minPopularity: 1 },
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
        { playlist: { id: "42" }, excludedPlaylist },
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

  test("无 QQ 账号时不能使用 QQ 屏蔽歌单", async () => {
    const { start } = await setup({ excludedPlaylist: { id: "qq:42" } });
    await expect(start()).rejects.toMatchObject({ code: "MUSIC_LOGIN_REQUIRED" });
  });

  test("协议兼容原有筛选，拒绝额外的指定歌曲列表", () => {
    const schema = SonGuessrPayloadSchemas["song.room.updateSettings"];
    const autoFilters = { artists: [], minPopularity: 0 };
    expect(Value.Check(schema, { autoFilters })).toBe(true);
    expect(
      Value.Check(schema, {
        autoFilters: {
          ...autoFilters,
          excludedPlaylist,
          selectedSongs: [{ id: "answer", title: "曲目", artist: "歌手" }],
        },
      })
    ).toBe(false);
  });
});
