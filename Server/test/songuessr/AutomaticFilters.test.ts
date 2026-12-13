import { describe, expect, test } from "bun:test";
import { SONG_SELECTION_LIMITS } from "../../src/shared/SettingBounds";
import { Value } from "@sinclair/typebox/value";
import { SonGuessrService } from "../../src/application/SonGuessrService";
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

const answer = { id: "answer", title: "错误的本地标签", artist: "本地歌手" };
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
  const host = connection(service, "pick-host");
  const guest = connection(service, "pick-guest");
  await createRoom(service, host, { solo });
  if (!solo) await joinRoom(service, guest, "猜歌玩家");
  const payload = { questionMode: "automatic" as const, autoFilters: filters };
  expect(Value.Check(SonGuessrPayloadSchemas["song.room.updateSettings"], payload)).toBe(true);
  await execute(service, host, {
    id: "pick",
    type: "song.room.updateSettings",
    roomId: "1234",
    payload,
  });
  const start = () =>
    execute(service, host, { id: "start", type: "song.game.start", roomId: "1234", payload: {} });
  return { service, host, guest, start };
};

describe("自动出题选曲与屏蔽歌单", () => {
  test("点选曲目去重，明细只在等待时给房主，答案取平台详情", async () => {
    const { service, host, guest, start } = await setup(
      { selectedSongs: [answer, answer] },
      {
        getSong: async (id, cookie, options) => {
          expect(options?.hint).toBeUndefined();
          return provider.getSong(id, cookie);
        },
      },
      false
    );
    const snapshot = () => lastEvent<SonGuessrRoomSnapshot>(guest, "song.room.snapshot");
    const state = (client: typeof host) =>
      lastEvent<SonGuessrPrivateState>(client, "song.game.privateState");
    expect(snapshot().selectedSongCount).toBe(1);
    expect(snapshot().settings.autoFilters).not.toHaveProperty("selectedSongs");
    expect(state(host).selectedSongs).toEqual([answer]);
    expect(state(guest).selectedSongs).toBeUndefined();
    await execute(service, guest, {
      id: "ready",
      type: "song.player.setReady",
      roomId: "1234",
      payload: { ready: true },
    });
    await start();
    expect(snapshot().phase).toBe("playing");
    expect(state(host).selectedSongs).toBeUndefined();
    expect(JSON.stringify(guest.sent)).not.toContain(answer.title);
    expect(service.rooms.get("1234")?.currentRound?.song.title).toBe(songs.answer.title);
  });

  test("单人按歌曲与歌单取交集，不让点选的展示标签覆盖平台信息", async () => {
    const { service, start } = await setup(
      { selectedSongs: [answer], playlist: { id: "42" } },
      {
        getPlaylistSongs: async (id) => playlist(id, [songs.wrong, songs.answer]),
        getSong: async (id, cookie, options) => {
          expect(options?.hint?.title).toBe(songs.answer.title);
          return provider.getSong(id, cookie);
        },
      }
    );
    await start();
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

  test("点选和屏蔽冲突、屏蔽歌单缺页都不能悄悄退回默认题库", async () => {
    for (const count of [1, 2]) {
      const { service, start } = await setup(
        { selectedSongs: [answer], excludedPlaylist },
        {
          getPlaylistSongs: async (id) => playlist(id, [songs.answer], count),
        }
      );
      await expect(start()).rejects.toMatchObject({
        code: count === 1 ? "AUTO_NO_MATCH" : "INVALID_PLAYLIST",
      });
      expect(chosenSongId(service, "1234")).toBeUndefined();
    }
  });

  test("无 QQ 账号时不通过点选或屏蔽使用匿名 QQ 自动出题", async () => {
    for (const filters of [
      { selectedSongs: [{ ...answer, id: "qq:track" }] },
      { excludedPlaylist: { id: "qq:42" } },
    ]) {
      const { start } = await setup(filters);
      await expect(start()).rejects.toMatchObject({ code: "MUSIC_LOGIN_REQUIRED" });
    }
  });

  test("协议兼容旧筛选，拒绝超量、非法标识和多余字段", () => {
    const accepts = (selectedSongs?: unknown[]) =>
      Value.Check(SonGuessrPayloadSchemas["song.room.updateSettings"], {
        autoFilters: { artists: [], minPopularity: 0, ...(selectedSongs ? { selectedSongs } : {}) },
      });
    expect(accepts()).toBe(true);
    expect(accepts(Array(SONG_SELECTION_LIMITS.songs + 1).fill(answer))).toBe(false);
    expect(accepts([{ ...answer, id: "strange/id" }])).toBe(false);
    expect(accepts([{ ...answer, audioUrl: "x" }])).toBe(false);
  });
});
