import { describe, expect, test } from "bun:test";
import {
  hasAnimeSongEvidence,
  rankEvidencedCandidates,
} from "../../src/application/songuessr/AnimeSongEvidence";
import { resolveAnimeLevelCandidates } from "../../src/application/songuessr/AnimeCandidateSearch";
import { artistOverlap } from "../../src/application/songuessr/SongTitleMatching";
import { normalizeSong } from "../../src/infrastructure/music/netease/NeteaseResponse";
import { normalizeSearchSong } from "../../src/infrastructure/music/qq/QQResponse";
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
