import { describe, expect, test } from "bun:test";
import { anime, provider, songs, startAnimeSolo } from "./Fixtures";
import { type BangumiDataProvider } from "../../src/infrastructure/BangumiDataProvider";
import { type MusicProvider } from "../../src/infrastructure/music/MusicProvider";
import { fakeBangumiProvider } from "../support/Providers";
import { albumNameScore } from "../../src/application/songuessr/SongTitleMatching";
import { hasAnimeSongEvidence } from "../../src/application/songuessr/AnimeSongEvidence";

describe("SonGuessr 番剧级兜底归属证据", () => {
  const soloRound = async (musicProvider: MusicProvider, bangumiProvider: BangumiDataProvider) => {
    const { chosenId } = await startAnimeSolo({
      musicProvider,
      bangumiProvider,
      connectionId: "anime-level-solo",
      roomId: "8890",
    });
    return chosenId;
  };
  /** 曲目名在网易云根本不存在，逼着走到番剧级兜底。 */
  const unreachableTrack = fakeBangumiProvider({
    getSubject: async () => ({
      ...anime,
      musicTracks: [{ title: "无此曲XYZ", artist: "未知歌手", kind: "theme" }],
    }),
    searchSubjects: async () => [anime],
  });
  const sameNameSong = (album: string) => ({
    ...songs.answer,
    id: "same-name",
    title: "Rebirth",
    artist: "AMAST&MEDEM",
    album,
    audioUrl: "https://audio/same-name.mp3",
  });

  test.each(["TVアニメ『男子高校生の日常』OST", "男子高中生的日常 原声带", "非日常的冒险 原声带"])(
    "短番名不能命中另一部作品的专辑 %s",
    async (album) => {
      const subject = {
        ...anime,
        name: "日常",
        nameCn: "日常",
        musicTracks: [{ title: "无此曲XYZ", kind: "theme" as const }],
      };
      const song = sameNameSong(album);
      const catalog = fakeBangumiProvider({
        getSubject: async () => subject,
        searchSubjects: async () => [subject],
      });
      await expect(
        soloRound({ ...provider, search: async () => [song], getSong: async () => song }, catalog)
      ).rejects.toThrow(expect.objectContaining({ code: "BANGUMI_NO_MUSIC" }));
      expect(albumNameScore(album, "日常 原声带", ["日常"])).toBe(0);
      expect(
        hasAnimeSongEvidence(song, { title: song.title, kind: "opening" }, { animeNames: ["日常"] })
      ).toBe(false);
    }
  );

  test.each(["TVアニメ『日常』OST", "日常原声带", "TVアニメ日常 オリジナルサウンドトラック"])(
    "独立的短番名和相邻发行词仍能命中 %s",
    (album) => {
      const song = sameNameSong(album);
      expect(
        hasAnimeSongEvidence(song, { title: song.title, kind: "opening" }, { animeNames: ["日常"] })
      ).toBe(true);
    }
  );

  test("专辑名只是番剧名、没有任何发行上下文时不认归属", async () => {
    // 动画《Rebirth》(2020) 的主题歌是《Reバース GO!》，按番剧名检索却召回了同名的
    // 《Rebirth》(AMAST&MEDEM)—— 它的专辑名就叫《Rebirth》，撞的是番剧名本身。
    // 《爱丽丝梦游仙境》(1983) 同理被 2013 年的粤语同名歌顶掉。
    const song = sameNameSong("答案番剧");
    const musicProvider: MusicProvider = {
      ...provider,
      search: async () => [song],
      getSong: async () => song,
    };
    await expect(soloRound(musicProvider, unreachableTrack)).rejects.toThrow(
      expect.objectContaining({ code: "BANGUMI_NO_MUSIC" })
    );
  });

  test("专辑名带动画发行上下文时照旧认归属", async () => {
    const song = sameNameSong("答案番剧 オリジナルサウンドトラック");
    const musicProvider: MusicProvider = {
      ...provider,
      search: async () => [song],
      getSong: async () => song,
    };
    const chosenId = await soloRound(musicProvider, unreachableTrack);
    expect(chosenId).toBe("same-name");
  });

  test("番剧级兜底不再放宽年代：同名却差了一代的歌不得出题", async () => {
    // 《あした天気になあれ》(1984) 被 2026 年的 CeVIO 合成音同名曲顶掉：
    // 「标题命中该番另一条目」+「年份错配兜底」两道放宽叠在一起才放过它。
    // 兜底路径已经放宽了「哪首歌」，不能再放宽「年代」。
    const song = { ...sameNameSong("答案番剧 オリジナルサウンドトラック"), releaseYear: 1980 };
    const musicProvider: MusicProvider = {
      ...provider,
      search: async () => [song],
      getSong: async () => song,
    };
    await expect(soloRound(musicProvider, unreachableTrack)).rejects.toThrow(
      expect.objectContaining({ code: "BANGUMI_NO_MUSIC" })
    );
  });
});
