import { describe, expect, test } from "bun:test";
import { resolveTrackSong } from "../../src/application/songuessr/AnimeAutoPick";
import {
  resolveAlbumTrackCandidates,
  resolveAnimeLevelCandidates,
} from "../../src/application/songuessr/AnimeCandidateSearch";
import {
  groupReleaseSongs,
  isNamedRelease,
  isWorkSoundtrack,
  matchesReleaseDetails,
  sameReleaseSong,
} from "../../src/application/songuessr/AnimeReleaseMatch";
import { recordingCredits } from "../../src/infrastructure/BangumiRecordingCredits";
import {
  matchAnimeTrack,
  fillAnimeLevelFallback,
} from "../../src/application/songuessr/AnimeManualList";
import {
  buildTrackQueries,
  hasAnimeSongEvidence,
  rankEvidencedCandidates,
  type AnimeSongLookup,
} from "../../src/application/songuessr/AnimeSongEvidence";
import type { SonGuessrContext } from "../../src/application/songuessr/Context";
import { attributionNames } from "../../src/application/songuessr/SongTitleMatching";
import { withSongMatchHints } from "../../src/infrastructure/music/SongMatchHints";
import type {
  BangumiMusicTrack,
  BangumiSongCandidate,
  SongSearchResult,
} from "../../src/shared/Index";
import { anime, provider, songs } from "./Fixtures";

const main = { title: "夏の空", kind: "theme", artist: "楽団 / 歌い手" } as const;
const complete = { ...main, title: "夏の空 complete version", kind: "insert" } as const;
const film = { ...anime, name: main.title, nameCn: "夏天的天空", musicTracks: [main, complete] };
const names = attributionNames(film);
const song = (id: string, title: string, ...hints: string[]) =>
  withSongMatchHints({ id, title, album: main.title, artist: "楽団", durationMs: 220000 }, hints);
const theme = "《夏天的天空》电影主题曲";
const first = song("one", "虹 (彩虹)", "虹", theme);
const second = song("two", "夕暮れ feat.歌い手", "动画电影《夏天的天空》插曲");
const cut = song("cut", "虹 (Movie edit)", "《夏天的天空》动画电影插曲");
const english = song("en", "虹 (English ver.)", "虹", theme);
const decoys = [
  { ...song("same", main.title), artist: "同名歌手" },
  song("score", "『夏の空』のテーマ", "《夏天的天空》电影配乐"),
  song("short", "夏の空のテーマ"),
  song("inst", "虹 (Movie edit|Inst)", theme),
  song("game", "虹", "《夏天的天空》游戏主题曲"),
  song("foreign", "虹", "《夏天的天空 第二季》电影主题曲"),
  { ...song("wrong", "虹", theme), artist: "另一位歌手" },
  { ...song("cover", "虹 (Cover)", theme), originCoverType: 2 as const },
];

const context = (choose: (limit: number) => number = () => 0) =>
  ({ random: { nextInt: choose } }) as SonGuessrContext;
const fixture = (list: SongSearchResult[]) => {
  const queries: string[] = [];
  const details: string[] = [];
  const lookup: AnimeSongLookup = {
    anime: film,
    animeNames: names,
    cookie: undefined,
    provider: {
      ...provider,
      search: async (word) => {
        queries.push(word);
        return list;
      },
      getSong: async (id) => {
        details.push(id);
        return {
          ...songs.answer,
          ...list.find((candidate) => candidate.id === id)!,
          id,
          releaseYear: film.year,
        };
      },
    },
    budget: { search: 24, detail: 6 },
    recentSongIds: new Set(),
    minPopularity: 0,
    originRetryIds: new Set(),
  };
  const match = {
    ...lookup,
    results: [] as BangumiSongCandidate[],
    seenSongIds: new Set<string>(),
  };
  return { lookup, match, queries, details };
};

describe("片名发行物的歌曲识别", () => {
  test("歌名后的原声出处不代表整张唱片，单曲搜索和专辑兜底均须核对曲名与来源", async () => {
    const track = { title: 'Sky (from "夏天的天空" Soundtrack)', kind: "opening" as const };
    const subject = { ...film, musicTracks: [track] };
    const album = film.nameCn + " (Original Series Soundtrack)";
    const original = { ...song("opening", "Sky"), album };
    const different = { ...original, id: "other", title: "Elsewhere" };
    const foreign = { ...original, id: "wrong", album: 'Sky (from "另一部作品" Soundtrack)' };
    const bare = { ...original, id: "unknown", album: "Sky" };
    const reprise = { ...original, id: "reprise", title: "Sky (Reprise)" };
    const edit = { ...original, id: "tv", title: "Sky (TV Size)", durationMs: 89000 };
    const pool = [different, foreign, bare, reprise, edit, original];
    const { lookup, match } = fixture([]);
    lookup.anime = subject;
    match.anime = subject;
    lookup.provider.searchAlbums = async () => [{ id: "disc", name: album, artist: "楽団" }];
    lookup.provider.getAlbumSongs = async () => pool;
    lookup.provider.getSong = async (id) => ({
      ...songs.answer,
      ...original,
      id,
      releaseYear: film.year,
    });
    await matchAnimeTrack(context(), match, track);
    expect(match.results.map((entry) => entry.song.id)).toEqual([original.id]);
    expect((await resolveTrackSong(context(), lookup, track))?.song.id).toBe(original.id);
    lookup.provider.getSong = async () => ({ ...songs.answer, ...different });
    expect(
      await resolveTrackSong(context(), { ...lookup, budget: { search: 20, detail: 5 } }, track)
    ).toBeUndefined();
    lookup.provider.getAlbumSongs = async () => [different];
    lookup.provider.search = async () => [different, foreign, bare, reprise];
    expect(
      await resolveTrackSong(context(), { ...lookup, searches: new Map() }, track)
    ).toBeUndefined();
    expect(buildTrackQueries(track, subject).queries).toContain("Sky 夏の空");
    expect(buildTrackQueries(track, subject).queries.length).toBeLessThanOrEqual(4);
    const byTitle = (title: string) =>
      hasAnimeSongEvidence(original, { ...track, title }, { animeNames: names });
    expect(byTitle("Sky (From 夏の空)")).toBe(true);
    expect(byTitle('Sky (from the Netflix Series "夏天的天空")')).toBe(true);
    expect(
      buildTrackQueries({ ...track, title: "Sky feat. Artist (from Band)" }, subject).queries
    ).not.toContain("Sky 夏の空");
    const single = { ...original, album: track.title };
    expect(hasAnimeSongEvidence(single, track, { animeNames: names })).toBe(true);
    expect(
      hasAnimeSongEvidence(foreign, { ...track, artist: foreign.artist }, { animeNames: names })
    ).toBe(false);
    expect(
      hasAnimeSongEvidence({ ...single, title: "Elsewhere" }, track, { animeNames: names })
    ).toBe(false);
  });

  test("片头登记在同名原声里，用同盘电影片头剪辑确认完整版，拒绝八音盒、片尾和变奏", async () => {
    const opening = { ...main, kind: "opening" as const };
    const album = main.title + " オリジナル・サウンドトラック BGM集";
    const original = { ...song("full", "宝石"), album };
    const edit = { ...song("edit", "宝石 (OP映画サイズ)"), album, durationMs: 118000 };
    const ed = { ...song("ending", "星空 (ED映画サイズ)"), album };
    const variation = { ...song("variation", "宝石 バリエーションI"), album };
    const box = {
      ...song("box", "宝石 ～「夏の空」より"),
      artist: "オルゴール",
      album: "オルゴール コレクション",
    };
    const wrong = { ...original, id: "other", artist: "陌生歌手" };
    const subject = { ...film, musicTracks: [opening] };
    const pool = [box, wrong, variation, ed, edit, original];
    const { match, lookup } = fixture(pool);
    lookup.anime = subject;
    match.anime = subject;
    await matchAnimeTrack(context(), match, opening);
    expect(match.results.map((entry) => entry.song.id)).toEqual(["full"]);
    expect((await resolveTrackSong(context(), lookup, opening))?.song.id).toBe("full");
    expect(hasAnimeSongEvidence(box, opening, { animeNames: names })).toBe(false);
    expect(
      await resolveAnimeLevelCandidates(
        context(),
        { ...provider, search: async () => [box] },
        subject,
        undefined,
        { search: 2 }
      )
    ).toEqual([]);
    const credited = { ...song("theme", "宝石", theme), album };
    expect(hasAnimeSongEvidence(credited, opening, { animeNames: names })).toBe(true);
    expect(
      hasAnimeSongEvidence(
        { ...song("wrong", "星空", "《夏天的天空》电影片尾曲"), album },
        opening,
        { animeNames: names }
      )
    ).toBe(false);
    const otherSeason = { ...edit, album: album.replace(main.title, main.title + " 第二季") };
    expect(
      rankEvidencedCandidates(
        { candidates: [otherSeason, original], animeScopedIds: new Set() },
        opening,
        names
      )
    ).toEqual([]);
  });

  test("电视剪辑与已确认同名单曲的不同平台译名只占一格，时长不同时保留不同演唱", () => {
    const single = { ...song("netease:1", "Blue Sky", theme), album: "Blue Sky", artist: "別名甲" };
    const alias = { ...single, id: "qq:2", artist: "别名乙", durationMs: 221000 };
    const tv = {
      ...single,
      id: "netease:3",
      title: "Blue Sky (エンディング?テーマ TV バージョン)",
      durationMs: 90000,
    };
    expect(groupReleaseSongs([single, alias, tv], main)).toHaveLength(1);
    expect(groupReleaseSongs([single, { ...alias, durationMs: 245000 }], main)).toHaveLength(2);
    expect(groupReleaseSongs([single, { ...alias, album: "精选集" }], main)).toHaveLength(2);
    expect(groupReleaseSongs([single, { ...alias, id: "netease:2" }], main)).toHaveLength(2);
    expect(groupReleaseSongs([single, { ...tv, title: "Blue Sky (Part 2)" }], main)).toHaveLength(
      2
    );
  });

  test("同名动画可用完整电影原声盘和用途互证，保留续作、其他作品和配乐的边界", async () => {
    const title = "Blue Lake";
    const labels = [title, "蓝湖奇遇"];
    const track = { title, artist: "Soundtrack", kind: "theme" as const };
    const album = title + " (Original Motion Picture Soundtrack / Deluxe Edition)";
    const make = (id: string, role: string, artist = "演唱者") => ({
      ...song(id, id, "《蓝湖奇遇》电影" + role),
      artist,
      album,
    });
    const good = make("Sky", "插曲");
    const themeSong = make("Air", "主题曲", "同盘作曲家");
    const score = make("Chase", "配乐", "同盘作曲家");
    const mislabeled = make("Interlude", "插曲", "同盘作曲家");
    const unrelated = { ...good, id: "sequel", album: album.replace(title, title + " 2") };
    const part2 = { ...song("part2", "Next", "《蓝湖奇遇2》中文推广曲"), album: unrelated.album };
    const foreign = { ...song("foreign", "Next", "《蓝湖奇遇2》电影插曲"), album };
    const other = { ...good, id: "other", album: "Greatest Hits" };
    expect(isWorkSoundtrack(album, labels)).toBe(true);
    expect(isWorkSoundtrack(album.replace("Deluxe Edition", "Asia Special Edition"), labels)).toBe(
      true
    );
    expect(isWorkSoundtrack(unrelated.album, labels)).toBe(false);
    const list = [score, mislabeled, good, unrelated, foreign, part2, other, themeSong];
    const ids = rankEvidencedCandidates(
      { candidates: list, animeScopedIds: new Set() },
      track,
      labels
    ).map((s) => s.id);
    expect(ids.sort()).toEqual(["Air", "Sky"]);
    const unmarked = { ...song("lost", "Chorus"), album: unrelated.album };
    const subject = {
      ...film,
      name: title,
      nameCn: labels[1]!,
      musicTracks: [track, { ...track, kind: "ost" as const, title: "Other album" }],
    };
    expect(
      await resolveAnimeLevelCandidates(
        context(),
        { ...provider, search: async () => [part2, unmarked] },
        subject,
        undefined,
        { search: 2 }
      )
    ).toEqual([]);
  });

  test("带副标题的冠名短歌须有完整片名原声盘与歌手佐证，其他短配乐、伴奏与同名翻唱不能借盘名", () => {
    const title = "蓝色庭院：初夏之约";
    const track = { ...main, title };
    const album = "系列「" + title + "」Original Soundtrack";
    const opening = { ...song("good", "蓝色庭院"), album, durationMs: 53000 };
    const good = (s: SongSearchResult) => hasAnimeSongEvidence(s, track, { animeNames: [title] });
    expect(good(opening)).toBe(true);
    for (const other of [
      { ...opening, title: "蓝色庭院（伴奏）" },
      { ...opening, title: "蓝色庭" },
      { ...opening, title: "开场" },
      { ...opening, artist: "陌生歌手" },
      { ...opening, album: "系列「蓝色庭院」Original Soundtrack" },
      { ...opening, album: "系列「蓝色庭院：初夏之约 第二季」Original Soundtrack" },
      { ...opening, originCoverType: 2 as const },
    ])
      expect(good(other)).toBe(false);
  });

  test("网络动画用途和电视主题曲可作证，另有明确登记的插曲可用歌手和曲名互证", () => {
    const track = { title: main.title, kind: "theme" as const };
    const insert = { ...main, title: "晚安呀", kind: "insert" as const };
    const single = {
      ...song("single", insert.title, "《夏天的天空》网络动画插曲"),
      album: insert.title,
    };
    const other = { ...single, id: "wrong", artist: "陌生歌手" };
    const tv = song("tv", "虹", "《夏天的天空》TV主题曲");
    const ranked = rankEvidencedCandidates(
      { candidates: [other, single, tv], animeScopedIds: new Set() },
      track,
      names,
      [track, insert]
    );
    expect(ranked.map((s) => s.id).sort()).toEqual(["single", "tv"]);
  });

  test("没有用途注释时，只有两张登记唱片互相印证的电影剪辑和完整版可以配对", async () => {
    const release = { ...song("full", "青と白"), album: complete.title };
    const movie = song("movie", "青と白 (Movie edit)");
    const wrong = { ...song("fake", "青と白 (Movie edit)"), artist: "陌生人" };
    const stray = { ...release, id: "unrelated", title: "未用于影片的新曲" };
    const explicit = {
      ...song("foreign", "青と白", "《别的动画》电影主题曲"),
      album: complete.title,
    };
    const { match } = fixture([movie, wrong, stray, explicit, release]);
    await matchAnimeTrack(context(), match, main);
    expect(match.results.map((choice) => choice.song.id)).toEqual(["full"]);
    const alone = fixture([wrong, release]).match;
    await matchAnimeTrack(context(), alone, main);
    expect(alone.results).toEqual([]);
    const unlinked = fixture([movie, release]).match;
    unlinked.anime = { ...film, musicTracks: [main] };
    await matchAnimeTrack(context(), unlinked, main);
    expect(unlinked.results).toEqual([]);
  });

  test("同名片尾唱片只收有完整作品版本标注的原唱，不让翻唱凭标题片段抢先", () => {
    const ending = { ...main, kind: "ending" as const };
    const original = song("original", "Tomorrow (夏の空 Version)");
    const cover = {
      ...song("live", "Tomorrow 夏の空Version / THE FIRST TAKE"),
      originCoverType: 2 as const,
    };
    const wrong = song("unrelated", "Tomorrow (夏の空 第二期 Version)");
    const ranked = rankEvidencedCandidates(
      { candidates: [cover, wrong, original], animeScopedIds: new Set() },
      ending,
      names
    );
    expect(ranked[0]?.id).toBe(original.id);
    expect(ranked).not.toContain(wrong);
    expect(
      hasAnimeSongEvidence({ ...original, artist: "翻唱歌手" }, ending, { animeNames: names })
    ).toBe(false);
    expect(
      hasAnimeSongEvidence({ ...original, album: "另一张盘" }, ending, { animeNames: names })
    ).toBe(false);
  });

  test("电影剪辑漏掉原名时，只有另一张登记盘的同歌手原名能佐证括号译名", async () => {
    const original = { ...song("full", "風の音"), album: complete.title };
    const localized = song("movie", "風の音 (风的声音) (Movie edit)");
    const bonus = { ...original, id: "translated", title: "風の音 (风的声音)" };
    const chapter = song("chapter", "風の音 (后篇) (Movie edit)");
    const otherPart = song("no", "風の音 (第二乐章) (Movie edit)");
    const wrong = song("wrong", "風の音 (另一首) (Movie edit)");
    const unrelated = { ...original, id: "extra", title: "風の音 (不同副题)" };
    const ranked = (list: SongSearchResult[]) =>
      rankEvidencedCandidates(
        { candidates: list, animeScopedIds: new Set() },
        main,
        names,
        film.musicTracks
      );
    const pair = ranked([localized, original, chapter, otherPart]);
    expect(pair.map((s) => s.id)).toEqual(["full", "movie"]);
    expect(groupReleaseSongs(pair, main)).toHaveLength(1);
    expect(sameReleaseSong(pair[1]!, localized)).toBe(true);
    expect(ranked([wrong, unrelated])).toEqual([]);
    const native = song("native", "風の音 (Movie edit)");
    const { match } = fixture([localized, native, original, bonus]);
    await matchAnimeTrack(context(), match, main);
    expect(match.results.map((s) => s.song.id)).toEqual(["full"]);
  });

  test("多张发行物合用搜索结果，按歌曲挑完整原版，保留第五首且不把注释发给玩家", async () => {
    const more = ["青", "赤", "緑"].map((title) => song(title, title, theme));
    const { match, queries, details } = fixture([...decoys, cut, english, first, second, ...more]);
    for (const track of film.musicTracks) await matchAnimeTrack(context(), match, track);
    await fillAnimeLevelFallback(context(), match);
    expect(match.results.map((item) => item.song.id).sort()).toEqual(
      ["one", "two", "青", "赤", "緑"].sort()
    );
    expect(match.results.every(({ track }) => !track.title.startsWith(main.title))).toBe(true);
    expect(JSON.stringify(match.results)).not.toContain("电影主题曲");
    expect(queries).toContain(complete.title);
    expect(queries).not.toContain(main.title + " " + main.title);
    expect(new Set(queries).size).toBe(queries.length);
    expect(queries.length).toBeLessThanOrEqual(4);
    expect(details).toHaveLength(0);
  });

  test("手动、自动与整部作品兜底都排除同名异曲、片段配乐、其他作品和游戏署名", async () => {
    const { lookup, match, details } = fixture(decoys);
    for (const track of film.musicTracks) await matchAnimeTrack(context(), match, track);
    await fillAnimeLevelFallback(context(), match);
    expect(match.results).toEqual([]);
    expect(
      await resolveAnimeLevelCandidates(context(), lookup.provider, film, undefined, { search: 2 })
    ).toEqual([]);
    expect(await resolveTrackSong(context(), lookup, main)).toBeUndefined();
    expect(details).toEqual([]);
  });

  test("只剩标成主题曲的短配乐时，整盘兜底不能把它重新引入候选", async () => {
    const cue = { ...song("cue", "『夏の空』のテーマ", theme), durationMs: 41733 };
    const english = { ...cue, id: "main", title: "Main Theme from 夏の空" };
    const translated = { ...cue, id: "localized", title: "夏天的天空 Main Theme" };
    const { lookup, match, details } = fixture([]);
    lookup.provider.searchAlbums = async () => [{ id: "disc", name: main.title, artist: "楽団" }];
    lookup.provider.getAlbumSongs = async () => [cue, translated, english];
    for (const track of film.musicTracks) await matchAnimeTrack(context(), match, track);
    await fillAnimeLevelFallback(context(), match);
    expect(match.results).toEqual([]);
    expect(await resolveTrackSong(context(), lookup, main)).toBeUndefined();
    expect(details).toEqual([]);
    const shortVocal = {
      ...song("opening", "朝の光", "《夏天的天空》动画片头曲"),
      durationMs: 89000,
    };
    expect(hasAnimeSongEvidence(shortVocal, main, { animeNames: names })).toBe(true);
    expect(hasAnimeSongEvidence({ ...cue, durationMs: 205000 }, main, { animeNames: names })).toBe(
      true
    );
  });

  test("自动按不同歌曲抽取，同曲的跨平台版本不会挤占未出过的歌", async () => {
    const chosen = new Set<string>();
    for (const n of [0, 1]) {
      const { lookup, details } = fixture([english, cut, first, second]);
      const pick = await resolveTrackSong(
        context(() => n),
        lookup,
        main
      );
      chosen.add(pick!.song.id);
      expect(pick!.track.title).not.toBe(main.title);
      expect(details).toHaveLength(1);
    }
    expect(chosen).toEqual(new Set(["one", "two"]));
    const { lookup } = fixture([english, cut, first, second]);
    lookup.recentSongIds.add(cut.id);
    expect(
      (
        await resolveTrackSong(
          context((limit) => limit - 1),
          lookup,
          main
        )
      )?.song.id
    ).toBe("two");
  });

  test("搜索和详情之间漏掉译名须核对录音编号、歌手与时长，不能把乐章当作译名", () => {
    const hit = song("qq:entry", "風の音 (风的声音)");
    const detail = { ...hit, title: "風の音" };
    expect(matchesReleaseDetails(hit, detail)).toBe(true);
    expect(matchesReleaseDetails(detail, hit)).toBe(true);
    expect(matchesReleaseDetails(hit, { ...detail, id: "qq:other" })).toBe(false);
    expect(matchesReleaseDetails(hit, { ...detail, artist: "他人" })).toBe(false);
    expect(matchesReleaseDetails(hit, { ...detail, durationMs: undefined })).toBe(false);
    expect(matchesReleaseDetails(detail, { ...detail, durationMs: 124000 })).toBe(false);
    expect(matchesReleaseDetails(detail, { ...hit, title: "風の音 (第二章)" })).toBe(false);
  });

  test("同一录音的主名与别名在详情里对调，保留再现部并核对两边的完整曲名", async () => {
    const full = "空の向こう (Beyond) (Reprise)";
    const base = "空の向こう";
    const hit = song("qq:entry", full, base, theme);
    const detail = song("qq:entry", base, full, theme);
    expect(matchesReleaseDetails(hit, detail)).toBe(true);
    expect(matchesReleaseDetails(detail, hit)).toBe(true);
    expect(matchesReleaseDetails(hit, song("qq:entry", base, theme))).toBe(false);
    expect(matchesReleaseDetails(hit, { ...detail, id: "qq:other" })).toBe(false);
    expect(matchesReleaseDetails(hit, { ...detail, album: "不同唱片" })).toBe(false);
    expect(matchesReleaseDetails(hit, { ...detail, durationMs: 178000 })).toBe(false);
    expect(matchesReleaseDetails(hit, { ...detail, artist: "他人" })).toBe(false);
    expect(groupReleaseSongs([hit, { ...detail, id: "qq:other" }], main)).toHaveLength(2);
    const { lookup } = fixture([hit]);
    lookup.provider.getSong = async () => ({ ...songs.answer, ...detail, releaseYear: film.year });
    expect((await resolveTrackSong(context(), lookup, main))?.track.title).toBe(full);
  });

  test("详情改成配乐或同歌手的其他曲目时撤销入选，仍可换下一首", async () => {
    for (const bad of [decoys[1]!, song("substitute", "另一首")]) {
      const { lookup } = fixture([first, second]);
      const get = lookup.provider.getSong.bind(lookup.provider);
      lookup.provider.getSong = async (id) =>
        id === first.id ? { ...songs.answer, ...bad, id } : get(id);
      expect(
        (
          await resolveTrackSong(
            context((limit) => limit - 1),
            lookup,
            main
          )
        )?.song.id
      ).toBe("two");
    }
  });

  test("真正同名的片头曲仍只认本曲，不剥掉另一季的季数", () => {
    const opening: BangumiMusicTrack = { ...main, kind: "opening" };
    expect(hasAnimeSongEvidence(song("op", main.title), opening, { animeNames: names })).toBe(true);
    expect(hasAnimeSongEvidence(first, opening, { animeNames: names })).toBe(false);
    expect(buildTrackQueries(opening, film).queries).not.toContain(complete.title);
    const other = { ...complete, title: "夏の空 第二季 complete version" };
    expect(hasAnimeSongEvidence(first, other, { animeNames: names })).toBe(false);
  });

  test("跨平台归并需要同一首歌的证据，保留乐章号、再现部与不同署名", () => {
    const ost = { ...main, kind: "ost" as const, title: "夏の空 Original Soundtrack" };
    const primary = { ...first, id: "netease:1" };
    const role = { ...first, id: "qq:two", title: "虹", artist: "角色" };
    const groups = groupReleaseSongs(
      [
        primary,
        role,
        song("part", "虹 (Part 2)", "虹", theme),
        song("reprise", "虹 (Reprise)", "虹", theme),
        { ...role, id: "netease:3", artist: "第三人", durationMs: 300000 },
      ],
      ost
    );
    expect(groups.map((group) => group.map((item) => item.id))).toEqual([
      ["netease:1", "qq:two"],
      ["netease:3"],
      ["part"],
      ["reprise"],
    ]);
    expect(sameReleaseSong(primary, role)).toBe(false);
    expect(groupReleaseSongs([primary, role], main)).toHaveLength(2);
    expect(groupReleaseSongs([primary, { ...role, durationMs: undefined }], ost)).toHaveLength(2);
  });

  test("另一发行物提供完整录音时替换剪辑，曲目顺序和检索额度保持稳定", async () => {
    const { match, queries } = fixture([cut, second]);
    await matchAnimeTrack(context(), match, main);
    expect(match.results.map((item) => item.song.id)).toEqual([second.id, cut.id]);
    const single = { ...main, kind: "ending" as const, title: "虹" };
    match.provider.search = async (query) => {
      queries.push(query);
      return [first];
    };
    await matchAnimeTrack(context(), match, single);
    expect(match.results.map((item) => item.song.id)).toEqual([second.id, first.id]);
    expect(match.budget.search).toBe(24 - queries.length);
  });

  test("原声带可召回分开发行的歌曲，拒绝编号配乐与错季歌曲，保留单独登记的同曲译名", async () => {
    const ost = {
      ...main,
      title: "映画「夏の空」オリジナル・サウンドトラック",
      kind: "ost" as const,
    };
    const standalone = { ...first, album: "另一张唱片" };
    const singerAlias = {
      ...song("alias", "光と水の物語", theme),
      artist: "另一种写法",
      album: "单曲",
    };
    const op = { ...main, kind: "opening" as const, title: singerAlias.title };
    const { lookup, match } = fixture([
      singerAlias,
      standalone,
      ...decoys,
      song("cue", "2EM35_E02", theme),
    ]);
    lookup.anime = match.anime = { ...film, musicTracks: [ost, op] };
    await matchAnimeTrack(context(), match, ost);
    expect(match.results.map((item) => item.song.id).sort()).toEqual(["alias", "one"]);
    expect(isNamedRelease({ ...ost, title: "夏の空 第二季 Original Soundtrack" }, names)).toBe(
      false
    );
    expect(isNamedRelease({ ...ost, title: "夏の空 Original Soundtrack Vol. 2" }, names)).toBe(
      false
    );
    expect(
      hasAnimeSongEvidence({ ...singerAlias, artist: "假名" }, main, { animeNames: names })
    ).toBe(false);
  });

  test("专辑兜底按已核实的分轨挑选，错误的插曲标签不能让配乐回到候选", async () => {
    const track = {
      ...main,
      title: "君の名は。",
      artist: "RADWIMPS",
      ...recordingCredits(160209, 187695),
    };
    const subject = { ...anime, name: track.title, nameCn: "你的名字。", musicTracks: [track] };
    const base = { album: track.title, artist: track.artist, durationMs: 180000 };
    const score = withSongMatchHints({ ...base, id: "cue", title: "飛騨探訪" }, [
      "动画电影《你的名字》插曲",
    ]);
    const vocal = { ...base, id: "vocal", title: "夢灯籠" };
    const en = { ...base, id: "en", title: "Dream lantern (English ver.)" };
    const results = await resolveAlbumTrackCandidates(
      context(),
      {
        ...provider,
        searchAlbums: async () => [{ id: "album", name: track.title, artist: track.artist }],
        getAlbumSongs: async () => [score, en, vocal],
      },
      track,
      subject,
      undefined,
      { search: 8 }
    );
    expect(results.map((item) => item.id)).toEqual(["vocal", "en"]);
    expect(groupReleaseSongs(results, track)).toHaveLength(1);
    expect(
      await resolveAnimeLevelCandidates(
        context(),
        { ...provider, search: async () => [score] },
        subject,
        undefined,
        { search: 2 }
      )
    ).toEqual([]);
  });

  test("同一歌手的短歌名原唱优先于含该歌名的其他分轨，合法 OVA 并列署名可核对", () => {
    const target = { ...main, kind: "ending" as const, title: "すずめ (feat. 十明)" };
    const similar = { ...song("false", "すずめの涙", "《夏天的天空》电影原声"), album: main.title };
    const exact = {
      ...song("right", "すずめ feat.十明 (铃芽)", "すずめ feat.十明"),
      album: "すずめ feat.十明",
    };
    const result = rankEvidencedCandidates(
      { candidates: [similar, exact], animeScopedIds: new Set() },
      target,
      names
    );
    expect(result[0]?.id).toBe(exact.id);
    const ova = song(
      "ova",
      "すずめ",
      "《夏天的天空》OVA动画片尾曲|《剧场版 夏天的天空》电影片尾曲"
    );
    expect(hasAnimeSongEvidence(ova, target, { animeNames: names })).toBe(true);
  });
});
