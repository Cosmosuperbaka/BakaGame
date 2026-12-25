import { describe, expect, mock, test } from "bun:test";

import { ReplaySongs, type ReplaySongsOptions } from "../src/application/ReplaySongs";
import { MUSIC_RATE_LIMIT_PER_CONNECTION } from "../src/application/songuessr/Records";
import { AppError } from "../src/domain/Errors";
import { EventLogger } from "../src/infrastructure/EventLogger";
import { musicIpScope } from "../src/infrastructure/music/MusicIpScope";
import type { SongDetails, SongReplayRound } from "../src/shared/Index";

const CLIP = { startTime: 12_500, endTime: 27_500 };
const CHORUS = { startTime: 60_000, endTime: 88_000 };
const PICTURE = "https://img.example/song.jpg";
const POSTER = "https://img.example/anime.jpg";
const song = { id: "netease:7", title: "晚风", artist: "小溪", clip: CLIP, chorus: CHORUS };

const open = (
  source: Partial<ReplaySongsOptions["source"]> = {},
  options: Partial<ReplaySongsOptions> = {}
) => {
  const logs: string[] = [];
  const calls = {
    getSongAudio: mock(source.getSongAudio ?? (async () => "https://audio.example/a.mp3")),
    getSongChorus: mock(source.getSongChorus ?? (async () => CHORUS)),
    getSongMetadata: mock(
      source.getSongMetadata ?? (async () => ({ pictureUrl: PICTURE }) as SongDetails)
    ),
  };
  const songs = new ReplaySongs({
    source: calls,
    animeCover: async () => POSTER,
    cookiesOf: async (userId) => ({ qq: `cookie-of-${userId}` }),
    logger: new EventLogger(() => {}, undefined, undefined, undefined, {
      sinks: [{ write: (record) => void logs.push(JSON.stringify(record)) }],
    }),
    ...options,
  });
  return { songs, logs, ...calls };
};

describe("回放里的歌", () => {
  test("用本人的账号按编号取地址，当时放的两段照记录给", async () => {
    let scope: string | undefined;
    const { songs, getSongAudio, getSongChorus } = open({
      getSongAudio: async () => {
        scope = musicIpScope.getStore();
        return "https://audio.example/a.mp3";
      },
    });
    expect(await songs.open("me", song, false)).toEqual({
      url: "https://audio.example/a.mp3",
      clip: CLIP,
      chorus: CHORUS,
    });
    expect(getSongAudio).toHaveBeenCalledWith(
      song.id,
      { qq: "cookie-of-me" },
      expect.objectContaining({ fresh: false, hint: song })
    );
    expect(getSongChorus).not.toHaveBeenCalled();
    expect(scope).toBe("player:me");
  });

  test("旧记录没存片段：副歌现查，查不到也照样放", async () => {
    const old = { ...song, clip: null, chorus: null };
    expect(await open().songs.open("me", old, false)).toMatchObject({ clip: null, chorus: CHORUS });
    const without = open({ getSongChorus: () => Promise.reject(new Error("上游没有")) });
    expect(await without.songs.open("me", old, true)).toMatchObject({ clip: null, chorus: null });
    expect(without.getSongAudio.mock.calls[0]).toContainEqual(
      expect.objectContaining({ fresh: true })
    );
  });

  test("取不到歌只说放不出来，原因留在日志里，账号不进日志", async () => {
    const { songs, logs } = open({
      getSongAudio: () => Promise.reject(new AppError("MUSIC_API_FAILED", "上游说了什么")),
    });
    await expect(songs.open("me", song, false)).rejects.toMatchObject({ code: "SONG_UNAVAILABLE" });
    expect(logs.join()).toContain(song.id);
    expect(logs.join()).not.toContain("cookie-of-me");
  });

  test("额度按人算：一个人刷满了不影响别人", async () => {
    const { songs, getSongAudio } = open();
    for (let count = 0; count < MUSIC_RATE_LIMIT_PER_CONNECTION; count += 1)
      await songs.open("me", song, false);
    await expect(songs.open("me", song, false)).rejects.toMatchObject({ code: "RATE_LIMITED" });
    expect(getSongAudio).toHaveBeenCalledTimes(MUSIC_RATE_LIMIT_PER_CONNECTION);
    expect(await songs.open("other", song, false)).toMatchObject({ clip: CLIP });
  });
});

describe("回放里的封面", () => {
  const ids = { song: song.id, anime: "42" };
  const round = (saved: { pictureUrl?: string; imageUrl?: string } = {}) =>
    ({
      song: { title: "晚风", artist: "小溪", tags: [], pictureUrl: saved.pictureUrl },
      anime: { name: "番", nameCn: "番", tags: [], imageUrl: saved.imageUrl },
    }) as unknown as SongReplayRound;
  const imagesOf = ({ song, anime }: SongReplayRound) => [song?.pictureUrl, anime?.imageUrl];

  test("早先没存的歌曲封面用看的人的账号现查，存了的不查；动画封面不看记录，一律现取", async () => {
    const { songs, getSongMetadata } = open();
    expect(imagesOf(await songs.withCovers("me", round(), ids))).toEqual([PICTURE, POSTER]);
    expect(getSongMetadata).toHaveBeenCalledWith(song.id, { qq: "cookie-of-me" });
    const pictureUrl = "https://img.example/saved.jpg";
    const saved = round({ pictureUrl, imageUrl: "https://old.example/moved.jpg" });
    expect(imagesOf(await songs.withCovers("me", saved, ids))).toEqual([pictureUrl, POSTER]);
    expect(getSongMetadata).toHaveBeenCalledTimes(1);
  });

  test("查不到、查得慢都只是没有图，不耽误另一张", async () => {
    const failed = open({ getSongMetadata: () => Promise.reject(new Error("上游断了")) });
    expect(imagesOf(await failed.songs.withCovers("me", round(), ids))).toEqual([
      undefined,
      POSTER,
    ]);
    expect(failed.logs.join()).toContain("回放取封面失败");
    const slow = open({ getSongMetadata: () => new Promise(() => {}) }, { coverWaitMs: 5 });
    expect(imagesOf(await slow.songs.withCovers("me", round(), ids))).toEqual([undefined, POSTER]);
  });

  test("翻看旧回放不占听歌的额度，刷满了只是不再查", async () => {
    const { songs, getSongMetadata } = open();
    for (let time = 0; time <= MUSIC_RATE_LIMIT_PER_CONNECTION; time += 1)
      await songs.withCovers("me", round(), ids);
    expect(getSongMetadata).toHaveBeenCalledTimes(MUSIC_RATE_LIMIT_PER_CONNECTION);
    expect(await songs.open("me", song, false)).toMatchObject({ clip: CLIP });
  });
});
