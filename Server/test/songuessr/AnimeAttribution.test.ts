import { describe, expect, test } from "bun:test";
import {
  animeAttribution,
  buildTrackQueries,
  fallbackKindOfSong,
  hasAnimeSongEvidence,
  rankEvidencedCandidates,
} from "../../src/application/songuessr/AnimeSongEvidence";
import {
  resolveAnimeLevelCandidates,
  resolveAlbumTrackCandidates,
} from "../../src/application/songuessr/AnimeCandidateSearch";
import {
  albumNameScore,
  artistOverlap,
  attributionNames,
} from "../../src/application/songuessr/SongTitleMatching";
import { normalizeSong } from "../../src/infrastructure/music/netease/NeteaseResponse";
import { normalizeSearchSong } from "../../src/infrastructure/music/qq/QQResponse";
import { recordingCredits } from "../../src/infrastructure/BangumiRecordingCredits";
import { extractBangumiMusicTracks } from "../../src/infrastructure/BangumiMusicParsing";
import type { BangumiMusicTrack, SongSearchResult } from "../../src/shared/Index";
import { fakeBangumiProvider } from "../support/Providers";
import { anime, provider, songs, startAnimeSolo } from "./Fixtures";

const track: BangumiMusicTrack = { title: "羁绊", kind: "opening", artist: "ClariS" };
const names = ["魔法少女まどか☆マギカ", "魔法少女小圆"];
const netease = normalizeSong({
  id: 12,
  name: "コネクト",
  ar: [{ name: "ClariS" }],
  al: { name: "コネクト" },
  tns: ["羁绊"],
  alia: ["TV动画《魔法少女小圆》片头曲"],
})!;
const qq = normalizeSearchSong({
  mid: "correct",
  title: "コネクト (连系)",
  name: "コネクト",
  subtitle: "《魔法少女小圆》TV动画片头曲",
  singer: [{ name: "ClariS" }],
});
const ranked = (candidates: SongSearchResult[], target = track, animeNames = names) =>
  rankEvidencedCandidates({ candidates, animeScopedIds: new Set() }, target, animeNames).map(
    (candidate) => candidate.id
  );

describe("猜番按歌曲出处核对作品", () => {
  test("片头缺少歌手与用途时，两个独立完整译名可以互证，不能覆盖冲突的用途或翻唱", () => {
    const work = ["夜空に輝く星", "夜空中闪亮的星", "Stars in the Night"];
    const opening: BangumiMusicTrack = { title: work[0]!, kind: "opening" };
    const make = (alia: string[], originCoverType = 0) =>
      normalizeSong({
        id: 999,
        name: work[0],
        ar: [{ name: "艺人" }],
        al: { name: "精选辑" },
        alia,
        originCoverType,
      })!;
    const good = make([work[1]!, work[2]!]);
    expect(ranked([good], opening, work)).toEqual([good.id]);
    expect(ranked([make([work[0]! + "。"])], opening, work)).toEqual([]);
    expect(ranked([make([work[1]!, "《夜空中闪亮的星》片尾曲"])], opening, work)).toEqual([]);
    expect(ranked([make([work[1]!], 2)], opening, work)).toEqual([]);
    expect(ranked([make(["夜空中闪亮的星 第二期"])], opening, work)).toEqual([]);
  });

  test("片头只记作品译名且缺少歌手时，用同一条作品与用途核对原名，不凭同名录音入选", () => {
    const work = ["青の物語", "蓝色的故事"];
    const opening: BangumiMusicTrack = { title: work[1]!, kind: "opening" };
    const song = (mid: string, subtitle: string, title = work[0]!) =>
      normalizeSearchSong({
        mid,
        title,
        name: title,
        subtitle,
        singer: [{ name: "歌手" }],
      })!;
    const op = song("right", "《蓝色的故事》TV动画片头曲|《蓝色的故事 第二季》TV动画片尾曲");
    const same = song("unrelated", "", opening.title);
    const reversed = song("cross", "《蓝色的故事》片尾曲|《蓝色的故事 第二季》片头曲");
    const game = song("game", "《蓝色的故事》游戏片头曲");
    const wrong = song("wrong", "《蓝色的故事》TV动画片头曲", "青の物語 第二季");
    const incidental = song("other", "《蓝色的故事》TV动画片头曲", "其他片头");
    expect(ranked([same, reversed, game, wrong, incidental, op], opening, work)).toEqual([op.id]);
    expect(ranked([same], opening, work)).toEqual([]);
    expect(ranked([op], { ...opening, kind: "ending" }, work)).toEqual([]);
    expect(ranked([{ ...op, originCoverType: 2 }], opening, work)).toEqual([]);
    expect(ranked([op], { ...opening, title: "故事" }, work)).toEqual([]);
    const alias = normalizeSearchSong({
      mid: "alias",
      title: "青の物語 (蓝色的故事)",
      name: work[0],
      subtitle: "《蓝色的故事》片头曲",
      singer: [{ name: "歌手" }],
    })!;
    expect(ranked([alias], opening, work)).toEqual([alias.id]);
  });

  test("片尾与番名重合时，不能借同名原声、同歌手邻轨或仅限范围的检索结果代替原曲", async () => {
    const name = "Bluebird";
    const target = { title: name, artist: "The Originals", kind: "ending" as const };
    const subject = { ...anime, name, nameCn: name, musicTracks: [target] };
    const original = { id: "original", title: name, album: name, artist: target.artist };
    const other = { ...original, id: "other", artist: "Someone" };
    const score = { ...other, id: "score", album: name + " (Original Series Soundtrack)" };
    const credits = {
      ...other,
      id: "credits",
      title: name + " (Credits)",
      album: "Author's Bluebird Original Soundtrack",
    };
    const nearby = { ...original, id: "other-song", title: "Bluebird Song (House ver.)" };
    const pool = [other, score, credits, nearby];
    expect(
      rankEvidencedCandidates(
        {
          candidates: pool,
          animeScopedIds: new Set([other.id]),
          onlyScopedIds: new Set([other.id]),
        },
        target,
        [name]
      )
    ).toEqual([]);
    const found = await resolveAnimeLevelCandidates(
      { random: { nextInt: () => 0 } },
      { ...provider, search: async () => pool },
      subject,
      undefined,
      { search: 2 }
    );
    expect(found).toEqual([]);
    expect(ranked([...pool, original], target, [name])).toEqual([original.id]);
    const localized = { ...original, id: "translation", title: name + " (青鸟)" };
    expect(ranked([localized], target, [name, "青鸟"])).toEqual([localized.id]);
    const role = normalizeSearchSong({
      mid: "credit",
      title: name,
      subtitle: "《Bluebird》TV动画片尾曲",
      singer: [{ name: "艺名" }],
    });
    expect(ranked([role], target, [name])).toEqual([role.id]);
  });

  test("合唱署名可用独立列出的成员拆分，保留原声带标为人声的同名歌", () => {
    const name = "青の空";
    const single = { title: name, artist: "青空楽団と月の花 / 月の花", kind: "ending" as const };
    const hit = {
      id: "vocal",
      title: name + " ヴォーカル",
      artist: "青空楽団 / 花",
      album: name + " サウンドトラック",
    };
    expect(artistOverlap(hit, single)).toBe(true);
    expect(artistOverlap(hit, { ...single, artist: "青空楽団と月の花 / 未知乐团" })).toBe(false);
    expect(artistOverlap({ ...hit, artist: "青空 / 花" }, single)).toBe(false);
    expect(ranked([hit], single, [name])).toEqual([hit.id]);
  });

  test("同张唱片按动画分配已核实的曲目，不增加抽签权重或跨番借歌", () => {
    const release = [{ type: 3, id: 60263, name: "Nino", relation: "片头曲" }];
    const song = { id: "a", title: "パズル", artist: "ROUND TABLE", album: "Nino" };
    const other = { ...song, id: "b", title: "Groovin' Magic" };
    const first = extractBangumiMusicTracks([], release, [], 995);
    const second = extractBangumiMusicTracks([], release, [], 768);
    expect(first).toHaveLength(1);
    expect(second).toHaveLength(1);
    expect(ranked([other, song], first[0])).toEqual(["a"]);
    expect(ranked([song, other], second[0])).toEqual(["b"]);
    expect(ranked([{ ...song, artist: "另一位歌手" }], first[0])).toEqual([]);
    expect(extractBangumiMusicTracks([], release, [], 111)[0]).not.toHaveProperty("recordings");
    expect(recordingCredits(995, 1)).toEqual({});
    const { queries } = buildTrackQueries(first[0]!, anime);
    expect(queries[0]).toBe("パズル ROUND TABLE");
    expect(queries).toContain("Nino");
    expect(queries.length).toBeLessThanOrEqual(4);
  });

  test("曲目表核实了非主打曲后，平台丢失动画署名也不会回退到主打曲", () => {
    const entry = { ...track, title: "虹", artist: "コブクロ", ...recordingCredits(1443, 8905) };
    const lead = { id: "lead", title: "虹", album: "虹", artist: "Kobukuro" };
    const opening = { ...lead, id: "opening", title: "Summer rain" };
    expect(ranked([lead], entry)).toEqual([]);
    expect(ranked([lead, opening], entry)).toEqual(["opening"]);
    expect(ranked([{ ...opening, album: "TVアニメ「他の作品」原声带" }], entry)).toEqual([]);
    expect(ranked([{ ...opening, title: "Summer rain (Instrumental)" }], entry)).toEqual([]);
  });

  test("外传片尾收录在正篇原声时不能混入男声版、配乐或另一季原声", () => {
    const work = ["進撃の巨人 LOST GIRLS", "进击的巨人 LOST GIRLS"];
    const album = "「進撃の巨人」Season 3 オリジナルサウンドトラック";
    const ending = { title: album, kind: "ending" as const, ...recordingCredits(221781, 283383) };
    const cut = normalizeSong({
      id: 301,
      name: "Call your name <Gv>",
      ar: [{ name: "澤野弘之" }, { name: "R!N/Gemie" }],
      al: { name: "「進撃の巨人」Season3 オリジナル・サウンドトラック" },
      dt: 259720,
      alia: ["OAD《进击的巨人 LOST GIRLS：阿尼外传》片尾曲"],
    })!;
    const qqCut = normalizeSearchSong({
      mid: "301",
      title: "Call your name (Gv)",
      subtitle: "《进击的巨人 LOST GIRLS：阿尼外传》OAD动画片尾曲",
      singer: [{ name: "澤野弘之" }, { name: "R!N/Gemie" }],
      interval: 259,
      album: { name: album },
    })!;
    expect(ranked([cut, qqCut], ending, work).sort()).toEqual([cut.id, qqCut.id].sort());
    for (const other of [
      { ...cut, title: "Call your name" },
      { ...cut, title: "Call your name <Gv> (Instrumental)" },
      { ...cut, artist: "澤野弘之" },
      { ...cut, album: album.replace("3", "2") },
      { ...cut, durationMs: 198000 },
      { ...cut, originCoverType: 2 as const },
    ])
      expect(ranked([other], ending, work)).toEqual([]);
    expect(recordingCredits(221781, 1)).toEqual({});
  });

  test("跨片合盘须同时核对分轨、艺人、盘名和时长，并在详情层再次检查", async () => {
    const entry = {
      title: "MADE IN ABYSS ORIGINAL SOUNDTRACK 2",
      kind: "ost" as const,
      ...recordingCredits(240798, 294206),
    };
    const other = { ...entry, ...recordingCredits(240799, 294206) };
    const cut = {
      id: "cut",
      title: "Echos",
      artist: "Kevin Penkin",
      durationMs: 224000,
      album:
        "劇場版「メイドインアビス 深き魂の黎明」オリジナルサウンドトラック\n音楽：Kevin Penkin",
    };
    const alt = { ...cut, id: "wrong", title: "reBirth ft. Takeshi Saito", durationMs: 278000 };
    expect(ranked([cut, alt], entry)).toEqual(["cut"]);
    const escapedAlbum = cut.album.replaceAll("\n", "\\n");
    expect(ranked([{ ...cut, album: escapedAlbum }], entry)).toEqual(["cut"]);
    expect(ranked([cut, alt], other)).toEqual(["wrong"]);
    for (const variant of [
      { title: "Echos Remix" },
      { artist: "他人" },
      { durationMs: 210000 },
      { durationMs: undefined },
      { album: cut.album.replace("音楽：Kevin Penkin", "Vol. 3") },
      { album: "劇場版「メイドインアビス 別の作品」オリジナルサウンドトラック" },
    ])
      expect(ranked([{ ...cut, ...variant }], entry), JSON.stringify(variant)).toEqual([]);
    const subject = { ...anime, musicTracks: [entry] };
    const { chosenId } = await startAnimeSolo({
      musicProvider: {
        ...provider,
        search: async () => [{ ...cut, id: "changed" }, cut],
        getSong: async (id) => ({ ...songs.answer, ...(id === "changed" ? alt : cut), id }),
      },
      bangumiProvider: fakeBangumiProvider({
        getSubject: async () => subject,
        searchSubjects: async () => [subject],
      }),
      roomId: "8836",
      connectionId: "album-credits",
    });
    expect(chosenId).toBe("cut");
  });

  test("翻唱盘写了动画用途也不能抢在未写用途的原版前面", () => {
    const original = {
      id: "original",
      title: "Single",
      artist: "原版歌手",
      album: "Singles Collection",
    };
    const cover = normalizeSong({
      id: 82,
      name: "Single",
      ar: [{ name: "翻唱者" }],
      al: { name: "カバー楽曲集" },
      alia: ["TV动画《动画原作》片头曲"],
    })!;
    expect(ranked([cover, original], { title: "Single", kind: "opening" }, ["动画原作"])[0]).toBe(
      original.id
    );
  });

  test("双 A 面同时收录片头和片尾时，优先符合当前用途的那首", () => {
    const single = (title: string, role: string) =>
      normalizeSearchSong({
        mid: role,
        title,
        album: { name: "One / Two" },
        singer: [{ name: "组合" }],
        subtitle: "《同一作品》TV动画" + role,
      })!;
    const op = single("One", "片头曲");
    const ed = single("Two", "片尾曲");
    const work = { title: "One / Two", artist: "组合", kind: "opening" as const };
    expect(ranked([ed, op], work, ["同一作品"])[0]).toBe(op.id);
    expect(ranked([op, ed], { ...work, kind: "ending" }, ["同一作品"])[0]).toBe(ed.id);
  });

  test("跨作品的演奏会和艺人专辑不能用整盘归属代替分轨出处", async () => {
    const album = "WORKS II Orchestra Nights";
    const artist = "演奏者";
    const score = { album, artist, id: "one", title: "もののけ姫 (同~もののけ姫)" };
    const second = { ...score, id: "two", title: "另一首歌" };
    const wrong = { ...score, id: "three", title: "新もののけ姫的故事" };
    for (const kind of ["arrange", "artistAlbum"] as const) {
      const release = { title: album, artist, kind };
      expect(ranked([second, wrong, score], release, ["もののけ姫"])).toEqual([score.id]);
      expect(ranked([score], release, ["紅の豚"])).toEqual([]);
      const subject = { ...anime, name: "もののけ姫", nameCn: "幽灵公主", musicTracks: [release] };
      const result = await resolveAlbumTrackCandidates(
        { random: { nextInt: () => 0 } },
        {
          ...provider,
          searchAlbums: async () => [{ id: "album", name: album, artist }],
          getAlbumSongs: async () => [wrong, second, score],
        },
        release,
        subject,
        undefined,
        { search: 10 }
      );
      expect(result.map((song) => song.id)).toEqual([score.id]);
    }
  });

  test("电影标记可在书名号里外或片名中间，但必须保留完整系列和副标题", () => {
    const movie = ["游戏王剧场版 光之金字塔", "遊☆戯☆王デュエルモンスターズ 光のピラミッド"];
    const hit = (subtitle: string) =>
      normalizeSearchSong({ mid: "movie", title: "Fire", subtitle, singer: [{ name: "BLAZE" }] })!;
    expect(animeAttribution(hit("《游戏王 光之金字塔》剧场版主题曲"), movie)).toBe(true);
    expect(animeAttribution(hit("剧场版《游戏王 光之金字塔》主题曲"), movie)).toBe(true);
    expect(
      animeAttribution(
        hit("TVSPアニメ「遊☆戯☆王デュエルモンスターズ THE MOVIE-光のピラミッド」EDテーマ"),
        movie
      )
    ).toBe(true);
    for (const text of [
      "《游戏王》剧场版主题曲",
      "《游戏王 GX 光之金字塔》剧场版主题曲",
      "《游戏王 光之金字塔》TV动画主题曲",
      "《游戏王 光之金字塔 2》剧场版主题曲",
    ]) {
      expect(animeAttribution(hit(text), movie)).toBe(false);
    }
    expect(animeAttribution(hit("《游戏王 光之金字塔》剧场版主题曲"), ["游戏王"])).toBe(false);
  });

  test("番剧兜底优先明确署名的主题曲，保留同番原声作后备，排除另一部电影", async () => {
    const theme = normalizeSong({
      id: 81,
      name: "往け",
      ar: [{ name: "LiSA" }],
      alia: ["剧场版《刀剑神域 -进击篇- 无星之夜的咏叹调》主题曲"],
    })!;
    const name = "剧场版 刀剑神域 进击篇 无星之夜的咏叹调";
    const backup = {
      id: "backup",
      title: "别的曲目",
      artist: "作曲者",
      album: name + " Original Soundtrack",
    };
    const wrong = { ...backup, id: "foreign", album: "「新" + name + "」Original Soundtrack" };
    const subject = {
      ...anime,
      name,
      nameCn: name,
      musicTracks: [{ title: "未收录", kind: "theme" as const }],
    };
    const candidates = await resolveAnimeLevelCandidates(
      { random: { nextInt: () => 0 } },
      { ...provider, search: async () => [theme, backup, wrong] },
      subject,
      undefined,
      { search: 1 }
    );
    expect(candidates.map((x) => x.id)).toEqual([theme.id, backup.id]);
  });

  test("同盘另一首歌被标为本番片头时，不能再把同名主打曲当后备", () => {
    const title = { id: "title", title: "虹", artist: "コブクロ", album: "虹", durationMs: 305000 };
    const opening = normalizeSong({
      id: 451,
      name: "Summer rain",
      ar: [{ name: "コブクロ" }],
      al: { name: "虹" },
      alia: ["TV动画《四叶游戏》片头曲"],
      dt: 314000,
    })!;
    const disc = { title: "虹", artist: "コブクロ", kind: "opening" as const };
    expect(ranked([title, opening], disc, ["四叶游戏"])).toEqual([opening.id]);
    expect(ranked([title, { ...opening, playable: false }], disc, ["四叶游戏"])).toEqual([
      opening.id,
    ]);
  });

  test("精选辑里的出处只能用同曲同歌手同时长的原盘录音互证", () => {
    const work = { title: "虹", artist: "Kobukuro", kind: "opening" as const };
    const lead = {
      id: "lead",
      title: "虹",
      artist: work.artist,
      album: work.title,
      durationMs: 305000,
    };
    const cut = { ...lead, id: "cut", title: "Summer rain", durationMs: 314000 };
    const credited = normalizeSearchSong({
      mid: "best",
      title: "Summer Rain",
      singer: [{ name: work.artist }],
      album: { name: "All Singles Best" },
      interval: 314,
      subtitle: "《四叶游戏》TV动画片头曲",
    })!;
    const select = (song: SongSearchResult) => ranked([lead, song, credited], work, ["四叶游戏"]);
    expect(select(cut)).toContain(credited.id);
    expect(select(cut)).toContain(cut.id);
    expect(select(cut)).not.toContain(lead.id);
    expect(select({ ...cut, artist: "别的歌手" })).toEqual([lead.id]);
    expect(select({ ...cut, durationMs: 90000 })).toEqual([lead.id]);
    expect(select({ ...cut, title: "另一首歌" })).toEqual([lead.id]);
    expect(select({ ...cut, album: "其他专辑" })).toEqual([lead.id]);
  });

  test("专辑名充当片头曲条目时，只放行同盘、同歌手且本番明确标注的片头曲", () => {
    const source = { title: "VLP", kind: "opening" as const, artist: "LEO今井" };
    const single = (credit: string, album = "VLP", artist = "LEO今井") =>
      normalizeSong({
        id: 301,
        name: "Bite",
        ar: [{ name: artist }],
        al: { name: album },
        alia: [credit],
      })!;
    const yes = single("TV动画《MEGALO BOX》片头曲");
    expect(ranked([yes], source, ["MEGALO BOX"])).toEqual([yes.id]);
    for (const other of [
      single("TV动画《MEGALO BOX》片尾曲"),
      single("TV动画《MEGALO BOX》片尾曲 | TV动画《其他番》片头曲"),
      single("TV动画《其他番》片头曲"),
      single("TV动画《MEGALO BOX》片头曲", "别的专辑"),
      single("TV动画《MEGALO BOX》片头曲", "VLP", "别的艺人"),
      single(""),
    ])
      expect(ranked([other], source, ["MEGALO BOX"])).toEqual([]);
  });

  test("署名同名专辑须由歌手、本番和片头片尾互证，不能借同一歌手的其他歌", () => {
    const album = { title: "Nino", kind: "opening" as const, artist: "ROUND TABLE featuring Nino" };
    const single = normalizeSearchSong({
      mid: "op",
      title: "パズル",
      singer: [{ name: "ROUND TABLE" }],
      album: { name: "Singles" },
      subtitle: "《欢迎加入NHK》TV动画第1-12集片头曲",
    })!;
    const names = ["欢迎加入NHK！"];
    expect(ranked([single], album, names)).toEqual([single.id]);
    expect(ranked([single], { ...album, title: "别的单曲" }, names)).toEqual([]);
    expect(ranked([{ ...single, artist: "别的歌手" }], album, names)).toEqual([]);
    expect(ranked([single], { ...album, kind: "ending" }, names)).toEqual([]);
  });

  test("原声带可对齐完整番名的中外文盘名，不跨系列、季度或卷号", () => {
    const ost = { title: "吊带袜天使 OST", kind: "ost" as const, artist: "制作人" };
    const shows = ["吊带袜天使", "Panty & Stocking with Garterbelt"];
    const song = {
      id: "ost",
      title: "Fly Away",
      artist: "TeddyLoid",
      album: "Panty & Stocking with Garterbelt The Original Soundtrack",
    };
    expect(ranked([song], ost, shows)).toEqual(["ost"]);
    expect(ranked([{ ...song, album: "新吊带袜天使 原声带" }], ost, shows)).toEqual([]);
    expect(ranked([{ ...song, album: song.album + " 2" }], ost, shows)).toEqual([]);
    expect(ranked([song], { ...ost, title: "吊带袜天使 OST Vol.2" }, shows)).toEqual([]);
    expect(ranked([song], { ...ost, title: "Fly", kind: "opening" }, shows)).toEqual([]);
    const second = { ...ost, title: "吊带袜天使 原声OST2" };
    expect(ranked([{ ...song, album: song.album + " Vol. 2" }], second, shows)).toEqual(["ost"]);
    expect(ranked([{ ...song, album: song.album + " Vol. 3" }], second, shows)).toEqual([]);
    expect(ranked([song], second, shows)).toEqual([]);
  });

  test("番名外的季度也参与署名比对，集数不是季度", () => {
    const candidate = {
      id: "a",
      title: "配乐",
      artist: "歌手",
      album: "TVアニメ『作品』第2期 特典CD",
    };
    expect(animeAttribution(candidate, ["作品"])).toBe(false);
    expect(animeAttribution(candidate, ["作品 第2期"])).toBe(true);
    expect(animeAttribution(candidate, ["作品 第三季"])).toBe(false);
    expect(animeAttribution({ ...candidate, album: "TVアニメ「作品 X」" }, ["作品 第十季"])).toBe(
      false
    );
    expect(animeAttribution({ ...candidate, album: "《作品》第二季片尾曲" }, ["作品Ⅱ"])).toBe(true);
    expect(animeAttribution({ ...candidate, album: "《作品》TV动画第2集片尾曲" }, ["作品"])).toBe(
      true
    );
  });

  test("发行条目写成片尾合辑时仍需对上同季作品的片尾署名", () => {
    const entry = {
      title: "『作品Ⅱ ～副标题～』Ending Theme Collection",
      artist: "歌手",
      kind: "ending" as const,
    };
    const credited = (label: string) =>
      normalizeSong({
        id: 32,
        name: "歌名",
        ar: [{ name: "歌手" }],
        alia: [label],
      })!;
    const song = credited("TV动画《作品II ～副标题～》片尾曲");
    const aliases = ["作品 第二季 ～副标题～"];
    expect(ranked([song], entry, aliases)).toEqual([song.id]);
    expect(ranked([song], entry, ["作品 第一季 ～副标题～"])).toEqual([]);
    expect(ranked([credited("TV动画《作品II ～副标题～》片头曲")], entry, aliases)).toEqual([]);
    expect(ranked([song], entry, ["作品 第二季 ～另一部～"])).toEqual([]);
  });

  test("游戏和同名动画共用合盘时，不能借游戏的用途和缺失的卷号", async () => {
    const name = "Example World";
    const album = name + " Vocal Collection";
    const game = normalizeSong({
      id: 42,
      name: "游戏曲",
      ar: [{ name: "歌手" }],
      al: { name: album },
      alia: ["游戏《Example World》OP2 / ゲーム「Example World」OP2テーマ"],
    })!;
    const bare = { id: "other", title: "同盘其他歌", album, artist: "歌手" };
    const animation = normalizeSearchSong({
      mid: "ok",
      title: "片尾",
      album: { name: album },
      subtitle: "《Example World》TV动画片尾曲",
      singer: [{ name: "歌手" }],
    });
    expect(animeAttribution(game, [name])).toBe(false);
    expect(animeAttribution(animation, [name])).toBe(true);
    expect(
      albumNameScore(name + " Original Soundtracks", name + " Private Song Vol.7", [name])
    ).toBe(0);
    const pool = await resolveAnimeLevelCandidates(
      { random: { nextInt: () => 0 } },
      { ...provider, search: async () => [bare, game, animation] },
      { ...anime, name, nameCn: name, musicTracks: [] },
      undefined,
      { search: 1 }
    );
    expect(pool.map((s) => s.id)).toEqual([animation.id]);
  });

  test("游戏原声不能凭同名和盘名进入动画，用途明确的跨媒介歌曲仍可入选", async () => {
    const name = "凤凰传说";
    const target = { title: name, artist: "歌手", kind: "ending" as const };
    const subject = { ...anime, name, nameCn: name, musicTracks: [target] };
    const albums = [
      name + " 冒险篇 Family Computer サウンドトラックス",
      name + " 游戏原声带",
      name + " ゲームオリジナルサウンドトラック",
      "Game Boy 「凤凰传说」OST",
      name + " Original Video Game Soundtrack",
    ];
    const games = albums.map((album, index) => ({
      id: String(index),
      title: name,
      artist: target.artist,
      album,
    }));
    for (const game of games) {
      expect(animeAttribution(game, [name])).toBe(false);
      expect(hasAnimeSongEvidence(game, target, { animeNames: [name] })).toBe(false);
    }
    const both = normalizeSearchSong({
      mid: "anime-game",
      title: name,
      album: { name: albums[0] },
      subtitle: "《凤凰传说》TV动画片尾曲",
      singer: [{ name: target.artist }],
    });
    expect(animeAttribution(both, [name])).toBe(true);
    const pool = await resolveAnimeLevelCandidates(
      { random: { nextInt: () => 0 } },
      { ...provider, search: async () => [...games, both] },
      subject,
      undefined,
      { search: 2 }
    );
    expect(pool.map((song) => song.id)).toEqual([both.id]);
    // 专辑接口有时只在搜索结果上提供盘名。
    const disc = { title: albums[0]!, artist: target.artist, kind: "ost" as const };
    const gameTrack = { id: "game", title: name, artist: target.artist };
    const songs = await resolveAlbumTrackCandidates(
      { random: { nextInt: () => 0 } },
      {
        ...provider,
        searchAlbums: async () => [{ id: "album", name: disc.title, artist: target.artist }],
        getAlbumSongs: async () => [gameTrack, both],
      },
      disc,
      subject,
      undefined,
      { search: 5 }
    );
    expect(songs.map((song) => song.id)).toEqual([both.id]);
    expect(
      animeAttribution({ ...gameTrack, album: "游戏人生 Original Soundtrack" }, ["游戏人生"])
    ).toBe(true);
    expect(
      animeAttribution({ ...gameTrack, album: "クロスゲーム オリジナルサウンドトラック" }, [
        "クロスゲーム",
      ])
    ).toBe(true);
    expect(animeAttribution({ ...gameTrack, album: "四叶游戏 原声带" }, ["四叶游戏"])).toBe(true);
    expect(animeAttribution({ ...gameTrack, album: "四叶游戏 游戏原声带" }, ["四叶游戏"])).toBe(
      false
    );
  });

  test("收录本作标题的角色专辑必须精确对盘和歌手，不能借给明确的单曲", () => {
    const disc = {
      title: "Letters and Doll ~Looking back on the memories of Violet Evergarden~",
      kind: "theme" as const,
      artist: "石川由依",
    };
    const shows = ["Violet Evergarden the Movie"];
    const song = { id: "disc", album: disc.title, artist: disc.artist, title: "Colored Memories" };
    expect(ranked([song], disc, shows)).toEqual(["disc"]);
    expect(ranked([{ ...song, artist: "別人" }], disc, shows)).toEqual([]);
    expect(ranked([song], disc, ["另一部电影"])).toEqual([]);
    expect(ranked([song], { ...disc, kind: "opening" }, shows)).toEqual([]);
  });

  test("一首歌标了两部作品时，不把甲的片尾标注借给乙的片头", () => {
    const hit = normalizeSong({
      id: 303,
      name: "Track",
      ar: [{ name: "Singer" }],
      alia: ["TV动画《甲作品》片尾曲 / TV动画《乙作品》片头曲"],
    })!;
    expect(ranked([hit], { title: "甲作品 OP", kind: "opening" }, ["甲作品"])).toEqual([]);
    expect(ranked([hit], { title: "乙作品 OP", kind: "opening" }, ["乙作品"])).toEqual([hit.id]);
  });

  test("同一首配乐只归属完整番名，候选缺盘名时也要复核歌曲详情", async () => {
    const song = {
      ...songs.answer,
      title: "男子高校生と愉快な仲間",
      artist: "Audio Highs",
      album: "「男子高校生の日常」オリジナルサウンドトラック",
    };
    const names = ["日常", "男子高校生の日常"];
    for (const name of names) {
      const subject = {
        ...anime,
        name,
        nameCn: name,
        musicTracks: [{ title: "未收录", kind: "theme" as const }],
      };
      const run = startAnimeSolo({
        musicProvider: {
          ...provider,
          search: async () => [{ ...song, title: "未收录", album: undefined }],
          getSong: async () => song,
        },
        bangumiProvider: fakeBangumiProvider({
          getSubject: async () => subject,
          searchSubjects: async () => [subject],
        }),
        connectionId: "album-final",
        roomId: "8881",
      });
      if (name === "日常") await expect(run).rejects.toMatchObject({ code: "BANGUMI_NO_MUSIC" });
      else expect((await run).chosenId).toEqual(song.id);
    }
  });

  test("只有番名加用途的译名须同时对上番名和片头片尾，普通曲名不能借用用途", () => {
    const role = { title: "东之伊甸 ED", kind: "ending" as const };
    const ending = normalizeSong({
      id: 201,
      name: "futuristic imagination",
      ar: [{ name: "School Food Punishment" }],
      alia: ["TV动画《东之伊甸》片尾曲"],
    })!;
    const opening = normalizeSong({
      id: 202,
      name: "other",
      ar: [{ name: "其他歌手" }],
      alia: ["TV动画《东之伊甸》片头曲"],
    })!;
    const other = normalizeSong({
      id: 203,
      name: "another",
      ar: [{ name: "其他歌手" }],
      alia: ["TV动画《其他作品》ED"],
    })!;
    expect(ranked([opening, other, ending], role, ["东之伊甸"])).toEqual([ending.id]);
    expect(ranked([ending], { ...role, title: "另一首歌" }, ["东之伊甸"])).toEqual([]);
  });

  test("汉字译名一字增减只有歌手和完整出处同时命中才能召回", () => {
    const local = { title: "神的恶作剧", artist: "中島愛", kind: "ending" as const };
    const original = normalizeSong({
      id: 221,
      name: "神様のいたずら",
      ar: [{ name: "中島愛" }],
      tns: ["神明的恶作剧"],
      alia: ["TVアニメ「たまゆら」ED"],
    })!;
    expect(ranked([original], local, ["たまゆら"])).toEqual([original.id]);
    expect(ranked([original], local, ["其他作品"])).toEqual([]);
    expect(ranked([{ ...original, artist: "同名翻唱者" }], local, ["たまゆら"])).toEqual([]);
    expect(ranked([original], { ...local, title: "神明的恶作剧集" }, ["たまゆら"])).toEqual([]);
  });
  test("合辑可从单曲搜索的盘名命中，不能串卷、串季度或选中广播剧", () => {
    const collection = {
      title: "动画 ED集",
      originalTitle: "「そらのおとしもの」 エンディングテーマ・コレクション",
      kind: "ending" as const,
    };
    const single = {
      id: "single",
      title: "岬めぐり",
      artist: "美名",
      album: "TVアニメーション“そらのおとしもの” エンディングテーマ・コレクション",
    };
    const sequel = {
      ...single,
      id: "other",
      album: "TVアニメーション“そらのおとしものf” エンディングテーマ・コレクション",
    };
    expect(ranked([sequel, single], collection, ["そらのおとしもの"])).toEqual([single.id]);
    const disc = {
      title: "作品标题 スーツ CD 8 特别篇",
      artist: "ドラマ",
      kind: "insert" as const,
    };
    const entry = {
      id: "vocal",
      title: "Quiet Night",
      album: "作品标题 スーツ CD Vol.8 特别篇",
      artist: "歌手",
    };
    const drama = { ...entry, id: "talk", title: "SUIT MINI DRAMA「秘策」 (口白)" };
    expect(ranked([drama, entry], disc, ["作品标题"])).toEqual([entry.id]);
    expect(albumNameScore(entry.album, disc.title, ["作品标题"])).toBeGreaterThan(0);
    expect(albumNameScore(entry.album.replace("Vol.8", "Vol.6"), disc.title, ["作品标题"])).toBe(0);
  });

  test("两部动画共用同一音乐编号时仅认同曲同歌手，不能借走对方整张盘", async () => {
    const entry = { ...track, originalTitle: "コネクト", sharedWith: ["另一部动画"] };
    const shared = normalizeSong({
      id: 50,
      name: "コネクト",
      ar: [{ name: "ClariS" }],
      alia: ["TV动画《另一部动画》片尾曲"],
    })!;
    expect(ranked([shared], entry)).toEqual([shared.id]);
    expect(ranked([shared], { ...track, title: "コネクト" })).toEqual([]);
    expect(ranked([{ ...shared, artist: "不相关的艺人" }], entry)).toEqual([]);
    expect(
      ranked([{ ...shared, title: "同一张盘的其他歌", album: entry.originalTitle }], entry)
    ).toEqual([]);
    const subject = { ...anime, musicTracks: [entry] };
    const { chosenId } = await startAnimeSolo({
      musicProvider: {
        ...provider,
        search: async () => [shared],
        getSong: async () => ({ ...songs.answer, ...shared }),
      },
      bangumiProvider: fakeBangumiProvider({
        getSubject: async () => subject,
        searchSubjects: async () => [subject],
      }),
      connectionId: "shared-music",
      roomId: "8914",
    });
    expect(chosenId).toBe(shared.id);
  });

  test("长篇动画启用电影主题歌时，首播年不能让同名旧歌顶掉已核对的共用录音", async () => {
    const entry = { ...track, sharedWith: ["另一部电影"] };
    const subject = { ...anime, year: 2003, musicTracks: [entry] };
    const shared = normalizeSong({
      id: 51,
      name: track.title,
      ar: [{ name: track.artist }],
      alia: ["电影《另一部电影》主题曲"],
    })!;
    const old = normalizeSong({
      id: 52,
      name: track.title,
      ar: [{ name: "另一位歌手" }],
      alia: ["TV动画《答案番剧》片头曲"],
    })!;
    const details = { ...songs.answer, ...shared, releaseYear: 2018 };
    const { chosenId } = await startAnimeSolo({
      musicProvider: {
        ...provider,
        search: async () => [shared, old],
        getSong: async (id) =>
          id === shared.id ? details : { ...songs.answer, ...old, releaseYear: 2001 },
      },
      bangumiProvider: fakeBangumiProvider({
        getSubject: async () => subject,
        searchSubjects: async () => [subject],
      }),
      connectionId: "shared-long-series",
      roomId: "8915",
    });
    expect(chosenId).toBe(shared.id);
    const recent = new Set([shared.id]);
    expect(fallbackKindOfSong(details, subject, recent, entry)).toBe("recent");
    expect(fallbackKindOfSong({ ...details, originCoverType: 2 }, subject, recent, entry)).toBe(
      "cover"
    );
    expect(fallbackKindOfSong(details, subject, recent)).toBe("year");
    expect(fallbackKindOfSong(details, subject, recent, track)).toBe("year");
    expect(fallbackKindOfSong({ ...details, artist: "其他歌手" }, subject, recent, entry)).toBe(
      "year"
    );
  });

  test("原唱剪辑仍优先于注明作品名的器乐改编，完整原唱最先选", () => {
    const full = { id: "full", title: track.title, artist: track.artist!, durationMs: 240000 };
    const clip = { ...full, id: "short", album: "DJ Mix", durationMs: 87000 };
    const band = normalizeSong({
      id: 22,
      name: track.title,
      ar: [{ name: "吹奏楽団" }],
      alia: ["TV动画《魔法少女小圆》片头曲"],
    })!;
    expect(ranked([band, clip, full])).toEqual([full.id, clip.id, band.id]);
  });

  test("同一关联保留原名和译名，双 A 面分曲检索，别名只核对不额外请求", () => {
    const entry = { ...track, title: "主题曲 / 另一曲", originalTitle: "Theme / Another" };
    const subject = { ...anime, aliases: ["作品的另一译名"], musicTracks: [entry] };
    const { queries, scopeQueries } = buildTrackQueries(entry, subject);
    expect(queries).toContain("Theme ClariS");
    expect(queries).toContain("Another ClariS");
    expect(queries).toContain("Theme");
    expect(queries.length).toBeLessThanOrEqual(4);
    expect(queries.some((query) => query.includes("作品的另一译名"))).toBe(false);
    expect(scopeQueries.every((query) => queries.includes(query))).toBe(true);
    const single = normalizeSearchSong({
      mid: "double",
      title: "Theme (主题曲)",
      name: "Theme",
      singer: [{ name: "ClariS" }],
      subtitle: "《作品的另一译名》TV动画片头曲",
    });
    expect(ranked([single], entry, attributionNames(subject))).toEqual([single.id]);
    expect(ranked([{ id: "second", title: "另一曲", artist: "ClariS" }], entry)).toEqual([
      "second",
    ]);
  });

  test("跨文字的歌手别名来自平台，歌手名不作曲名", () => {
    const target = { ...track, title: "虹", artist: "コブクロ" };
    const qqSinger = normalizeSearchSong({
      mid: "singer",
      title: "虹",
      singer: [{ name: "Kobukuro", title: "Kobukuro (コブクロ)" }],
    });
    const neteaseSinger = normalizeSong({
      id: 91,
      name: "虹",
      ar: [{ name: "コブクロ", alias: ["KOBUKURO"], tns: ["可苦可乐"] }],
    })!;
    expect(ranked([qqSinger], target)).toEqual([qqSinger.id]);
    expect(ranked([neteaseSinger], { ...target, artist: "Kobukuro" })).toEqual([neteaseSinger.id]);
    expect(ranked([neteaseSinger], { ...target, title: "可苦可乐" })).toEqual([]);
    expect(JSON.stringify(qqSinger)).not.toContain("コブクロ");
    expect(JSON.stringify(neteaseSinger)).not.toContain("可苦可乐");
  });

  test("相同连接词的不同写法仍要核对完整作品名", () => {
    const single = normalizeSong({
      id: 92,
      name: "おひさま",
      ar: [{ name: "雨先案内人" }],
      alia: ["TV动画《男子高校生的日常》ED"],
    })!;
    const target = { title: "おひさま／イエーイ!!", artist: "雨先案内人", kind: "ending" as const };
    expect(ranked([single], target, ["男子高校生の日常", "男子高中生的日常"])).toEqual([single.id]);
    expect(ranked([single], target, ["日常"])).toEqual([]);
  });

  test("可以从只有译名的关联找到未标译名的原版，原版优先于剪辑", async () => {
    const entry = { ...track, originalTitle: "コネクト" };
    const subject = { ...anime, musicTracks: [entry] };
    const full = {
      ...songs.answer,
      id: "original",
      title: entry.originalTitle,
      artist: "ClariS",
      durationMs: 260000,
    };
    const short = { ...full, id: "edit", durationMs: 91000, title: "コネクト -TV Edit-" };
    const { chosenId } = await startAnimeSolo({
      musicProvider: {
        ...provider,
        search: async (query) => (query === "コネクト ClariS" ? [short, full] : []),
        getSong: async (id) => (id === short.id ? short : full),
      },
      bangumiProvider: fakeBangumiProvider({
        getSubject: async () => subject,
        searchSubjects: async () => [subject],
      }),
      connectionId: "original-title",
      roomId: "8913",
    });
    expect(chosenId).toBe(full.id);
  });
  test("网易云的译名与作品标注让日文原版胜过中文同名曲，不下发检索注释", async () => {
    const wrong = { ...songs.answer, title: "羁绊", artist: "别的歌手", album: "羁绊" };
    const subject = { ...anime, name: names[0], nameCn: names[1], musicTracks: [track] };
    const { chosenId } = await startAnimeSolo({
      musicProvider: {
        ...provider,
        search: async () => [wrong, netease],
        getSong: async (id) => (id === wrong.id ? wrong : { ...songs.answer, ...netease }),
      },
      bangumiProvider: fakeBangumiProvider({
        getSubject: async () => subject,
        searchSubjects: async () => [subject],
      }),
      connectionId: "credited-song",
      roomId: "8911",
    });
    expect(chosenId).toBe(netease.id);
    expect(JSON.stringify(netease)).not.toContain("片头曲");
    expect(JSON.stringify(qq)).not.toContain("片头曲");
  });

  test("QQ 的原始曲名与副标题可核对同曲，书名号内保留完整作品边界", () => {
    expect(ranked([qq], { ...track, title: "コネクト" })).toEqual([qq.id]);
    const other = normalizeSearchSong({
      mid: "other",
      title: "羁绊",
      name: "羁绊",
      singer: [{ name: "ClariS" }],
      subtitle: "《魔法少女小圆外传》动画片头曲",
    });
    expect(ranked([other])).toEqual([]);
    const shared = normalizeSong({
      id: 23,
      name: "羁绊",
      ar: [{ name: "ClariS" }],
      alia: ["TV动画《其他作品》片头曲", "TV动画《魔法少女小圆》片头曲"],
    })!;
    expect(ranked([shared])).toEqual([shared.id]);
  });

  test("同名歌手冲突和另一部番的显式出处不能通过番剧级兜底重新入选", async () => {
    const other = normalizeSong({
      id: 17,
      name: "羁绊",
      ar: [{ name: "ClariS" }],
      alia: ["TVアニメ「別の作品」ED1"],
    })!;
    const collision = { id: "b", title: "羁绊", album: "羁绊", artist: "其他歌手" };
    expect(ranked([collision, other])).toEqual([]);
    const subject = { ...anime, name: names[0], nameCn: names[1], musicTracks: [track] };
    const matches = await resolveAnimeLevelCandidates(
      { random: { nextInt: () => 0 } },
      { ...provider, search: async () => [collision, other, qq] },
      subject,
      undefined,
      { search: 2 }
    );
    expect(matches.map((song) => song.id)).toEqual([qq.id]);
  });

  test("译名须有独立证据，不能把注释里的番名直接当歌名", () => {
    const dubious = normalizeSong({
      id: 56,
      name: "异名",
      tns: ["羁绊"],
      ar: [{ name: "另一人" }],
    })!;
    expect(hasAnimeSongEvidence(dubious, track)).toBe(false);
    expect(hasAnimeSongEvidence(netease, { ...track, title: "魔法少女小圆" })).toBe(false);
  });

  test("方括号艺名、声优和组合名可命中，占位署名不作歌手证据", () => {
    for (const [credit, artist] of [
      ["ヒャダイン[前山田健一]", "前山田健一"],
      ["結束バンド(Vo.喜多郁代/長谷川育美)", "結束バンド"],
      ["結束バンド(Vo.喜多郁代/長谷川育美)", "長谷川育美"],
      ["いきものがかり", "生物股长"],
    ]) {
      expect(artistOverlap({ ...netease, artist }, { ...track, artist: credit })).toBe(true);
    }
    expect(
      artistOverlap({ ...netease, artist: "群星" }, { ...track, artist: "群星" })
    ).toBeUndefined();
  });

  test("同一歌手在同张单曲碟里的其他歌曲、剪辑和伴奏都不能排在正歌前面", () => {
    const original = { ...netease, id: "full", title: "羁绊", album: "羁绊" };
    const alternate = ["收录曲", "羁绊 (TV Edit)", "羁绊 (Off Vocal)", "羁绊 (Remix)"].map(
      (title) => ({ id: title, title, album: "羁绊", artist: "ClariS" })
    );
    const result = ranked([...alternate, original]);
    expect(result[0]).toBe(original.id);
    expect(result).not.toContain("收录曲");
    expect(result).not.toContain("羁绊 (Off Vocal)");
  });

  test("未注明本番的其他歌手同名曲、伴奏缩写和无关翻唱不得混入", () => {
    const same = { title: "約束", artist: "歌手甲", kind: "ending" as const };
    const other = { id: "unrelated", title: same.title, artist: "歌手乙", album: same.title };
    const pool = [
      { ...other, title: "約束 - From THE FIRST TAKE", album: "約束 - From THE FIRST TAKE" },
      { ...other, artist: "歌手甲", title: "約束 (without vocal)" },
      { ...other, artist: "歌手甲", title: "約束 (Inst.)" },
      { ...other, originCoverType: 2 },
    ];
    expect(ranked(pool, same)).toEqual([]);
    expect(ranked([{ ...other, artist: "歌手甲", title: "約束 (Live)" }], same)).toEqual([
      other.id,
    ]);
  });

  test("详情里才出现的其他动画署名会撤销候选资格", async () => {
    const subject = { ...anime, name: names[0], nameCn: names[1], musicTracks: [track] };
    const wrong = {
      ...songs.answer,
      id: "another",
      title: "羁绊",
      artist: "ClariS",
      album: "羁绊",
    };
    const unrelated = normalizeSong({
      id: wrong.id,
      name: "羁绊",
      ar: [{ name: "ClariS" }],
      alia: ["TV动画《另一部作品》OP"],
    })!;
    const correct = { ...wrong, id: "ok", album: "其他盘" };
    const { chosenId } = await startAnimeSolo({
      musicProvider: {
        ...provider,
        search: async () => [wrong, correct],
        getSong: async (id) => (id === wrong.id ? { ...wrong, ...unrelated } : correct),
      },
      bangumiProvider: fakeBangumiProvider({
        getSubject: async () => subject,
        searchSubjects: async () => [subject],
      }),
      connectionId: "detail-credit",
      roomId: "8912",
    });
    expect(chosenId).toBe(correct.id);
  });
});
