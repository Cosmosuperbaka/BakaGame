/** 番剧歌曲归属证据评分与非人声音轨否决的纯函数。 */
import {
  artistCreditNames,
  canSubstituteRecording,
  normalizedArtists,
} from "../../infrastructure/music/RecordingMatch";
import { songMatchHints } from "../../infrastructure/music/SongMatchHints";
import { durationMatches } from "../../infrastructure/music/MusicDeduplicator";
import type { CatalogMusicTrack } from "../../infrastructure/BangumiDataProvider";
import { isReleaseYearOffTarget } from "./Records";
import {
  filmRoleCuts,
  fromWorkTitle,
  isInstrumentalArrangement,
  isMainTitleSong,
  isNamedRelease,
  isWorkSoundtrack,
  namedReleaseQueries,
  pairedReleaseSongs,
  soundtrackSingle,
} from "./AnimeReleaseMatch";
import { MusicCookieInput, MusicProvider } from "../../infrastructure/music/MusicProvider";
import {
  BangumiSubjectDetails,
  SongDetails,
  type BangumiMusicTrack,
  type SongSearchResult,
} from "../../shared/Index";
import {
  ANIME_SCOPED_BONUS,
  ANIME_RELEASE_CONTEXT_PATTERN,
  COVER_MARKER_PATTERN,
  DRAMA_TRACK_PATTERN,
  MAX_ARTIST_QUERY_LENGTH,
  NON_ORIGINAL_MARKERS,
  NO_VOCAL_VERSION_PATTERN,
  RADIO_TALK_TRACK_PATTERN,
  TRACK_NUMBER_TITLE_PATTERN,
  albumAnchorsWork,
  artistOverlap,
  attributionNames,
  trackTitles,
  hasEmbeddedAnimeName,
  isSongAlbumMatch,
  normalizeSongText,
  normalizeSongTitle,
  stripAlbumCredit,
  songTitleSimilarity,
} from "./SongTitleMatching";

export const ALTERNATE_VERSION_PATTERN =
  /\b(?:re)?mix(?:ed)?\b|\b(?:a\s*cappella|bossa nova|nightcore|sped up|edit)\b|リミックス|双声道|雙聲道|\bthe first take\b|\b(?:tv(?:[-\s]*anime)?|game|anime|short|movie)[-\s]*(?:(?:size|edit|ver(?:sion)?)\b|サイズ)/iu;

/** 合辑中的配乐、串烧可能仍有歌声。没有曲名互证时排在普通分轨之后。 */
export const isSecondaryAlbumTrack = (title: string): boolean =>
  ALTERNATE_VERSION_PATTERN.test(title) ||
  /ノンストップメドレー|\bnon[-\s]*stop\s+medley\b|^theme\s+of\s|\bbgm\b|劇伴/iu.test(title);

/**
 * 该曲名是否属于**根本没有歌声**的音轨（台词轨 / 电台谈话 / 伴奏 / 纯音乐 / 卡拉 OK）。
 *
 * 与 `isUnplayableAlbumTrack` 的区别：后者只在专辑路径做「选哪首」的粗筛，
 * 且包含的现场 / 不插电 / demo / 器乐改编等标记只是**版本不同**，仍有人声、
 * 仍可出题（所以 `evidenceScore` 只降权不剔除）。这里只认
 * 「放出来玩家无从猜起」的硬缺陷，必须在**所有路径**的验证阶段一律否决。
 */
export const isNonVocalTrack = (title: string): boolean =>
  DRAMA_TRACK_PATTERN.test(title) ||
  RADIO_TALK_TRACK_PATTERN.test(title) ||
  NO_VOCAL_VERSION_PATTERN.test(title) ||
  TRACK_NUMBER_TITLE_PATTERN.test(title);

// 书名号也可包住歌名。必须与动画、片头片尾等出处词相邻才能认作作品名。
const CREDIT_PREFIX =
  /(?:アニメ(?:ーション)?|动画|動畫|动漫|動漫|剧场版|劇場版|映画|(?:动画)?电影|電影)\s*$/iu;
const CREDIT_SUFFIX =
  /^\s*(?:(?:(?:tv|ova|oad|ona|web|网络|網絡|網路)\s*)?(?:アニメ|动画|動畫|动漫|動漫)|剧场版|劇場版|电影|電影|映画|(?:(?:tv|中文|华语|華語)\s*)?(?:片[头頭]曲|片尾曲|插曲|主[题題][歌曲]|推[广廣]曲)|(?:op|ed)\d*\b|より|(?:the\s+)?(?:original\s+)?soundtrack|原[声聲]带|ost\b|(?:オリジナル)?サウンドトラック)/iu;
// 作品标题同时用于游戏和动画时，游戏的 OP/ED 不能充当动画署名。
const GAME_BEFORE = /(?:游戏|遊戲|ゲーム|video\s+game)(?:版)?\s*$/iu;
const GAME_AFTER = /^\s*(?:游戏|遊戲|ゲーム|video\s+game)(?:版)?/iu;
// 未加书名号的游戏盘也常与动画同名。游戏字样必须与发行标记相邻，避免命中作品名。
const GAME_MUSIC =
  /(游戏|遊戲|ゲーム|\bvideo\s*game)(?:版)?\s*(?:(?:original|オリジナル)\s*)?(?:原[声聲]|音乐|音樂|音楽|サウンドトラック|サントラ|sound\s*track|ost\b)/iu;
const GAME_PLATFORM =
  /\b(?:family\s+computer|game\s*boy|nintendo\s+switch|playstation)\b|ファミリーコンピュータ|ファミコン/iu;
export const isGameSoundtrack = (album: string, names: readonly string[]): boolean => {
  if (GAME_PLATFORM.test(album) && ANIME_RELEASE_CONTEXT_PATTERN.test(album)) return true;
  const match = GAME_MUSIC.exec(album);
  if (!match) return false;
  // 作品自身可能以「游戏」结尾，只判断实际命中的这一处，保留后面另写的游戏标注。
  const prefix = normalizeSongText(album.slice(0, match.index + match[1]!.length));
  const marker = normalizeSongText(match[1]!);
  return !names.some((name) => {
    const key = normalizeSongText(name);
    return key.endsWith(marker) && prefix.endsWith(key);
  });
};
const SEASON_AFTER =
  /^\s*(?:(?:tv)?(?:アニメ|动画|動畫|动漫|動漫)\s*)?(第\s*[\d０-９一二三四五六七八九十]+\s*[季期]|season\s*\d+)/iu;
// 只归一明确的季数或独立的罗马数字后缀，不能删掉季数，也不动标题中的普通字母。
const SEASON_NUMERALS = "〇一二三四五六七八九十";
const ROMAN_NUMERALS = ["", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X"];
const seasonKey = (name: string) =>
  name
    .normalize("NFKC")
    .replace(
      /(?<=[\p{Script=Han}\p{Script=Katakana}\p{Script=Hiragana}\s])([IVX]{2,4})(?=$|[\s\p{P}\p{S}])/gu,
      (mark) => (ROMAN_NUMERALS.includes(mark) ? "第" + ROMAN_NUMERALS.indexOf(mark) + "季" : mark)
    )
    .replace(
      /第\s*([一二三四五六七八九十]|\d+)\s*[季期]/gu,
      (_, mark: string) =>
        "第" + (SEASON_NUMERALS.includes(mark) ? SEASON_NUMERALS.indexOf(mark) : mark) + "季"
    );

// 中日文混排时的连接词不同。允许平台省略拉丁文系列名，但不能让两个不同系列丢掉前缀后互相命中。
const creditKey = (name: string) =>
  normalizeSongText(seasonKey(name)).replace(/(\p{Script=Han})の(?=\p{Script=Han})/gu, "$1的");
const SERIES_PREFIX = /^[A-Za-z][A-Za-z .'-]*\s+(?=\p{Script=Han}{4})/u;
const CREDIT_NAME = /[《「『“]([^》」』”\n]{1,180})[》」』”]/gu;

const MOVIE_MARKER = /剧场版|劇場版|电影|電影|映画|\bthe\s+movie\b/iu;
type AnimeCredit = { title: string; after: string; movie: boolean; game: boolean };

const creditMatches = ({ title, movie, game }: AnimeCredit, names: readonly string[]) => {
  if (game) return false;
  const key = creditKey(title);
  if (!key) return false;
  if (
    names.some(
      (name) => creditKey(name) === key || creditKey(name.replace(SERIES_PREFIX, "")) === key
    )
  )
    return true;
  // 两边都明确写了电影时才准许移动电影标记。保留系列、季数、副标题的全部正文。
  if (!movie || !names.some((name) => MOVIE_MARKER.test(name))) return false;
  const film = creditKey(title.replace(MOVIE_MARKER, ""));
  return (
    film.length >= 4 && names.some((name) => creditKey(name.replace(MOVIE_MARKER, "")) === film)
  );
};

/** 用途只属于紧挨的作品名，不跨到后一条署名。 */
function* animeCredits(candidate: SongSearchResult): Generator<AnimeCredit> {
  for (const text of [candidate.title, candidate.album ?? "", ...songMatchHints(candidate)]) {
    for (const match of text.matchAll(CREDIT_NAME)) {
      const after = text.slice(match.index + match[0].length).split(/[《「『“|｜;\n]/u, 1)[0]!;
      const prefix = text.slice(0, match.index);
      const before = prefix.match(CREDIT_PREFIX)?.[0] ?? "";
      const suffix = after.match(CREDIT_SUFFIX)?.[0] ?? "";
      const game =
        GAME_BEFORE.test(prefix) ||
        GAME_AFTER.test(after) ||
        (text === candidate.album && isGameSoundtrack(text, [match[1]!]));
      const season = after.match(SEASON_AFTER);
      if (
        before ||
        suffix ||
        game ||
        (season && CREDIT_SUFFIX.test(after.slice(season[0].length)))
      ) {
        // 「作品」第 2 期中的季数仍属于作品名，不能截成第一季。
        const title =
          match[1]! +
          (season && !creditKey(match[1]!).endsWith(creditKey(season[1]!)) ? season[1] : "");
        yield { title, after, movie: MOVIE_MARKER.test(before + title + suffix), game };
      }
    }
  }
}

/** 番名检索时，另一平台明确指出这张唱片有游戏曲目，不能再单靠盘名把分轨全算给动画。 */
export const gameAlbumNames = (songs: Iterable<SongSearchResult>) => {
  const names = new Set<string>();
  for (const song of songs) {
    if (song.album && [...animeCredits(song)].some((credit) => credit.game)) {
      names.add(normalizeSongText(song.album));
    }
  }
  return names;
};

/** 多部作品共用一首歌时允许任一完整署名。没有出处与明确写了另一部作品分开处理。 */
export const animeAttribution = (
  candidate: SongSearchResult,
  names: readonly string[]
): boolean | undefined => {
  if (!names.length) return undefined;
  const album = candidate.album ?? "";
  let credited = false;
  for (const credit of animeCredits(candidate)) {
    credited = true;
    if (creditMatches(credit, names)) return true;
  }
  if (credited || isGameSoundtrack(album, names) || hasEmbeddedAnimeName(album, names))
    return false;
  if (
    ANIME_RELEASE_CONTEXT_PATTERN.test(album) &&
    names.some((name) => {
      const key = normalizeSongText(name);
      return key.length >= 4
        ? normalizeSongText(album).includes(key)
        : Boolean(name && album.includes(name));
    })
  )
    return true;
  return undefined;
};

/** 无分轨资料时沿用普通归属核对。已核实分轨时，专辑名不能代替实际曲名。 */
export const matchesCreditedRecording = (
  song: SongSearchResult,
  track: CatalogMusicTrack,
  attribution: boolean | undefined
): boolean | undefined => {
  if (!track.recordings?.length) return undefined;
  if (isNonVocalTrack(song.title)) return false;
  return track.recordings.some(({ title, artist, sharedRelease, aliases }) => {
    if (artistOverlap(song, { ...track, artist }) !== true) return false;
    if (
      sharedRelease &&
      (song.originCoverType === 2 || normalizeSongText(song.title) !== normalizeSongText(title))
    )
      return false;
    if (
      ![song.title, ...songMatchHints(song)].some(
        (label) =>
          songTitleSimilarity(label, title) === 2 ||
          aliases?.some((alias) => songTitleSimilarity(label, alias) === 2)
      )
    )
      return false;
    if (!sharedRelease) return attribution !== false;
    // 合盘可能以其他作品冠名。只对已核对的发行物和原录音放行，不共享整部作品的别名。
    if (!song.durationMs || !durationMatches(song.durationMs, sharedRelease.durationMs))
      return false;
    return (
      isSongAlbumMatch(song.album, sharedRelease.album) ||
      (attribution !== false &&
        trackTitles(track).some((name) => isSongAlbumMatch(song.album, name)))
    );
  });
};

// 同一音乐条目可同时是 TV 动画和剧场版的主题曲。只对这首歌放行另一个出处，
// 不能把另一部动画当成本番的别名，更不能凭系列名或歌手相同跨作品借歌。
export const isSharedRecording = (
  candidate: SongSearchResult,
  track: CatalogMusicTrack
): boolean => {
  const reviewed = matchesCreditedRecording(candidate, track, false);
  if (reviewed !== undefined) return reviewed;
  if (!track.sharedWith?.length || artistOverlap(candidate, track) !== true) return false;
  const titles = [candidate.title, ...songMatchHints(candidate)];
  return (
    trackTitles(track).some((title) =>
      titles.some((name) => songTitleSimilarity(name, title) === 2)
    ) && animeAttribution(candidate, track.sharedWith) === true
  );
};

type EvidenceOptions = {
  namedRelease?: boolean;
  animeScoped?: boolean;
  onlyScoped?: boolean;
  animeNames?: readonly string[];
};

const COLLECTION_TITLE =
  /特典|サウンドトラック|原[声聲]|キャラクターソング|コレクション|アルバム|歌もの|合[辑輯]|(?:op|ed|主[题題]歌|歌曲)集|CD\s*(?:Vol\.?\s*)?\d+|\b(?:ost|album|collection|soundtrack)\b/iu;

export const namesSpecificSong = (track: BangumiMusicTrack): boolean =>
  ["opening", "ending", "insert", "theme"].includes(track.kind) &&
  !trackTitles(track).some((title) => COLLECTION_TITLE.test(title));

export const needsRecordingCredit = (track: BangumiMusicTrack): boolean =>
  track.kind === "arrange" || track.kind === "artistAlbum";

/** 演奏会、个人专辑常横跨多部作品。曲目本身以完整作品名命名时才可用它作证。 */
const namedAfterAnime = (song: SongSearchResult, names: readonly string[]): boolean => {
  const key = creditKey(
    song.title
      .split(/[(（]/u, 1)[0]!
      .replace(/\s+(?:ヴォーカル|ボーカル|vocal(?:\s+version)?)$/iu, "")
  );
  return key.length >= 2 && names.some((name) => creditKey(name) === key);
};

type SongEvidence = {
  titleScore: number;
  alias: boolean;
  sameAlbum: boolean;
  overlap: boolean | undefined;
  attribution: boolean | undefined;
};

/** 没有直接的曲名命中时，专辑、艺人和作品用途必须补足归属证据。 */
const supportsIndirectTitle = (
  candidate: SongSearchResult,
  track: BangumiMusicTrack,
  names: readonly string[],
  evidence: SongEvidence
): boolean => {
  const { alias, sameAlbum, overlap, attribution } = evidence;
  if (needsRecordingCredit(track) && sameAlbum && !alias) {
    return attribution === true || namedAfterAnime(candidate, names);
  }
  if (alias && (overlap || attribution)) return true;
  if (sameAlbum && !namesSpecificSong(track) && (overlap !== false || attribution)) return true;
  return supportsRelease(candidate, track, names, evidence);
};

const supportsTrack = (
  candidate: SongSearchResult,
  track: BangumiMusicTrack,
  options: EvidenceOptions,
  evidence: SongEvidence
): boolean => {
  const { titleScore, alias, sameAlbum, overlap, attribution } = evidence;
  if (titleScore === 1 && !overlap && isInstrumentalArrangement(candidate)) return false;
  const names = options.animeNames ?? [];
  const selfTitled = overlap ? undefined : matchSelfTitledTheme(candidate, track, names, evidence);
  if (selfTitled !== undefined) return selfTitled;
  if (!titleScore) return supportsIndirectTitle(candidate, track, names, evidence);
  if (
    titleScore === 1 &&
    !alias &&
    workTitleRole(track, names) &&
    !namedAfterAnime(candidate, names)
  )
    return supportsRelease(candidate, track, names, evidence);
  const markedCover =
    COVER_MARKER_PATTERN.test(candidate.title) &&
    songTitleSimilarity(
      candidate.title.replace(/[(（][^()（）]*[)）]/gu, "").trim(),
      track.title
    ) === 2;
  if (markedCover) return true;
  // 极短曲名只是更长标题的一部分且歌手相悖时，同番名不能把它们变成同一首歌。
  if (titleScore === 1 && !alias && overlap === false && normalizeSongText(track.title).length <= 3)
    return false;
  if (overlap || attribution) return true;
  if (titleScore === 2) {
    // 同名单曲的盘名常与歌名重复。仅在带番名的检索独有该盘时，保留异名歌手的窄兜底。
    return overlap !== false || (sameAlbum && options.onlyScoped === true);
  }
  return overlap === false
    ? sameAlbum && !isSongAlbumMatch(candidate.album, candidate.title)
    : albumAnchorsWork(candidate.album, track, options.animeNames ?? []);
};

const versionPenalty = (candidate: SongSearchResult, track: BangumiMusicTrack): number => {
  let penalty = 0;
  const descriptiveText = [candidate.title, candidate.album, candidate.artist].join(" ");
  const expectedText = track.title + " " + (track.artist ?? "");
  for (const [pattern, weight] of NON_ORIGINAL_MARKERS) {
    if (pattern.test(descriptiveText) && !pattern.test(expectedText)) penalty += weight;
  }
  if (
    ALTERNATE_VERSION_PATTERN.test(candidate.title) &&
    !ALTERNATE_VERSION_PATTERN.test(track.title)
  )
    penalty += 5;
  // 同一份短剪辑可能同时带有串烧盘标记，避免为同一原因重复扣分。
  if (/\b(?:mixed by|dj\s*mix)|\bdj.*mix\b/iu.test(candidate.album ?? "")) penalty += 5;
  else if (candidate.durationMs && candidate.durationMs < 120_000) penalty += 4;
  if (candidate.originCoverType === 2) penalty += 5;
  return penalty;
};

// 某些关联展示名只记录“番名 + OP/ED”。没有曲名时，必须由平台同时给出本番出处与该用途。
const ROLE_CREDITS = {
  opening: /片[头頭]曲|オープニング|\bopening\b|\bop\d*\b/iu,
  ending: /片尾曲|エンディング|\bending\b|\bed\d*\b/iu,
};

const creditedForRole = (
  song: SongSearchResult,
  track: BangumiMusicTrack,
  names: readonly string[]
) => {
  if (track.kind !== "opening" && track.kind !== "ending") return false;
  const role = ROLE_CREDITS[track.kind];
  return [...animeCredits(song)].some(
    (credit) => role.test(credit.after) && creditMatches(credit, names)
  );
};

// 同名片头片尾缺少歌手或歌手冲突时，须核对用途。双语曲名只能补全未知歌手。
const matchSelfTitledTheme = (
  song: SongSearchResult,
  track: BangumiMusicTrack,
  names: readonly string[],
  { attribution, overlap }: SongEvidence
): boolean | undefined => {
  if (!names.length || (track.kind !== "opening" && track.kind !== "ending")) return;
  const keys = new Set(names.map(normalizeSongText));
  if (!keys.has(normalizeSongText(track.title))) return;
  if (
    song.originCoverType === 2 ||
    NON_ORIGINAL_MARKERS.some(([pattern]) => pattern.test(song.title + " " + song.artist))
  )
    return false;
  const titles = [song.title, ...songMatchHints(song)]
    .map(normalizeSongTitle)
    .filter((key) => keys.has(key));
  if (attribution !== undefined || overlap === false)
    return titles.length > 0 && creditedForRole(song, track, names);
  return new Set(titles.filter((key) => key.length >= 4)).size >= 2;
};

/** 只有同一条署名中的作品和用途可以一起作证。短插曲常是被整盘标记的过场配乐。 */
const vocalCredit = (
  song: SongSearchResult,
  names: readonly string[]
): "theme" | "insert" | undefined => {
  const description = [song.artist, song.title, song.album].join(" ");
  if (
    song.originCoverType === 2 ||
    NON_ORIGINAL_MARKERS.some(([pattern]) => pattern.test(description))
  )
    return;
  let insert = false;
  for (const credit of animeCredits(song)) {
    if (!creditMatches(credit, names)) continue;
    if (
      ROLE_CREDITS.opening.test(credit.after) ||
      ROLE_CREDITS.ending.test(credit.after) ||
      /主[题題][歌曲]/u.test(credit.after)
    )
      return "theme";
    if (/插曲|插入歌|挿入歌/u.test(credit.after)) insert = true;
  }
  return insert ? "insert" : undefined;
};

export const hasAnimeThemeCredit = (song: SongSearchResult, names: readonly string[]): boolean =>
  vocalCredit(song, names) !== undefined;

// 平台会把「作品名のテーマ」直译成“主题曲”。仅在短分轨的整个标题就是作品的主题动机时排除。
const shortTitleCue = (song: SongSearchResult, names: readonly string[]) => {
  if (!song.durationMs || song.durationMs >= 120000) return false;
  const cue = song.title
    .trim()
    .match(
      /^(?:(?:main\s+)?theme\s+(?:of|from)\s+(.+)|(.+?)(?:の(?:メイン[・ ]?)?テーマ|\s+main\s+theme))$/iu
    );
  if (!cue) return false;
  const work = normalizeSongText(cue[1] ?? cue[2]!);
  return Boolean(work) && names.some((name) => normalizeSongText(name) === work);
};

/** 明确标成配乐的分轨不能当歌曲。泛称“原声带”的盘名本身不说明是否有人声。 */
const SCORE_ROLE = /配[乐樂]|背景音[乐樂楽]|劇伴|\bbgm\b/iu;
export const isAnimeScore = (song: SongSearchResult, names: readonly string[]): boolean =>
  shortTitleCue(song, names) ||
  ([song.title, ...songMatchHints(song)].some((label) => SCORE_ROLE.test(label)) &&
    [...animeCredits(song)].some(
      (credit) => SCORE_ROLE.test(credit.after) && creditMatches(credit, names)
    ));

const LANGUAGE_VERSION = /\b(?:english|chinese|korean|japanese)\s+(?:ver(?:sion)?|edition)\b/iu;
export const releasePenalty = (song: SongSearchResult, track: CatalogMusicTrack) =>
  versionPenalty(song, track) +
  (/\b(?:encore|tour)\b/iu.test(song.title + " " + (song.album ?? "")) ? 6 : 0) +
  (LANGUAGE_VERSION.test(song.title) && !LANGUAGE_VERSION.test(track.title) ? 8 : 0) +
  (/\bmovie\s+edit\b/iu.test(song.title) ? 1 : 0) +
  (/ショートサイズ|映画サイズ|TV\s*バージョン/iu.test(song.title) ? 5 : 0);

type ReleaseSupport = {
  singles: Set<string>;
  inserts: Map<string, CatalogMusicTrack[]>;
  scoreArtists: Set<string>;
};

// 整盘标为插曲时，同一配乐作者的其他独奏不能只靠这条标签入选。片头、片尾及另有登记的单曲仍可互证。
const releaseSupport = (
  pool: SongSearchResult[],
  related: readonly CatalogMusicTrack[],
  names: readonly string[]
): ReleaseSupport => {
  const singles = new Set<string>();
  const inserts = new Map<string, CatalogMusicTrack[]>();
  for (const entry of related) {
    if (entry.kind !== "opening" && entry.kind !== "ending" && entry.kind !== "insert") continue;
    for (const title of trackTitles(entry)) {
      const key = normalizeSongText(title);
      if (entry.kind === "insert") {
        if (entry.artist && key.length >= 2) inserts.set(key, [...(inserts.get(key) ?? []), entry]);
      } else if (key.length >= 4) singles.add(key);
    }
  }
  const scoreArtists = new Set(
    pool.filter((s) => isAnimeScore(s, names)).map((s) => normalizeSongText(s.artist))
  );
  return { singles, inserts, scoreArtists };
};

const hasIndependentSingle = (song: SongSearchResult, support?: ReleaseSupport) => {
  if (!support) return false;
  const name = normalizeSongText(song.title);
  return (
    support.singles.has(name) ||
    Boolean(support.inserts.get(name)?.some((entry) => artistOverlap(song, entry) === true))
  );
};

const releaseIdentity = (
  song: SongSearchResult,
  track: CatalogMusicTrack,
  names: readonly string[],
  credited: "theme" | "insert" | undefined,
  support?: ReleaseSupport
) => {
  const overlap = /^(?:original\s+)?soundtrack$/iu.test(track.artist?.trim() ?? "")
    ? undefined
    : artistOverlap(song, track);
  const sameAlbum = trackTitles(track).some((title) => isSongAlbumMatch(song.album, title));
  const soundtrack = isWorkSoundtrack(song.album ?? "", names);
  const single = credited && hasIndependentSingle(song, support);
  const character =
    soundtrack && names.some((name) => normalizeSongText(name) === normalizeSongText(song.artist));
  if (overlap === false && !character && !single) return;
  if (!overlap && !sameAlbum && !soundtrack && !single) return;
  if (
    credited === "insert" &&
    !single &&
    !overlap &&
    support?.scoreArtists.has(normalizeSongText(song.artist))
  )
    return;
  return { sameAlbum, overlap };
};

// 唱片与片名同名时，曲名包含片名不能作证。仅在有完整作品署名或独立分轨证据时评估版本。
const namedReleaseScore = (
  song: SongSearchResult,
  track: CatalogMusicTrack,
  names: readonly string[],
  support?: ReleaseSupport,
  paired = false
): number | undefined => {
  if (song.originCoverType === 2 || isNonVocalTrack(song.title)) return;
  const credited = vocalCredit(song, names);
  const verified = paired || isMainTitleSong(song, track);
  if (
    !verified &&
    !credited &&
    (track.kind === "ost" || songTitleSimilarity(song.title, track.title) !== 2)
  )
    return;
  if (!verified && song.durationMs && song.durationMs < 120000 && credited !== "theme") return;
  // 没有明确用途时同盘歌手与真正同名的单曲必须同时命中。
  const identity = releaseIdentity(song, track, names, credited, support);
  if (!identity || (!credited && !verified && !(identity.overlap && identity.sameAlbum))) return;
  if ((!credited && animeAttribution(song, names) === false) || isAnimeScore(song, names)) return;
  return (
    (credited || verified ? 8 : 0) +
    (identity.sameAlbum ? 1 : 0) -
    (song.playable === false ? 2 : 0) -
    releasePenalty(song, track)
  );
};

const hasReleaseRoleEvidence = (
  candidate: SongSearchResult,
  track: BangumiMusicTrack,
  names: readonly string[],
  { sameAlbum, overlap }: SongEvidence
): boolean => {
  if (track.kind !== "opening" && track.kind !== "ending") return false;
  const suffix =
    track.kind === "opening"
      ? /(?:(?:op|片头曲|opening)集?|openingthemecollection|オープニングテーマコレクション)$/u
      : /(?:(?:ed|片尾曲|ending)集?|endingthemecollection|エンディングテーマコレクション)$/u;
  const label = creditKey(track.title).replace(/^(?:tv)?(?:アニメ|动画)/u, "");
  const name = label.replace(suffix, "");
  const labeled = Boolean(name && name !== label && names.some((item) => creditKey(item) === name));
  // 专辑可能与组合中的歌手同名。只有完整署名、歌手交集和本番的明确用途一起才能补足曲名。
  if (
    !labeled &&
    !(
      overlap &&
      (sameAlbum ||
        artistCreditNames(track.artist ?? "").some((artist) => normalizeSongText(artist) === label))
    )
  )
    return false;
  const role = ROLE_CREDITS[track.kind];
  let credited = false;
  for (const credit of animeCredits(candidate)) {
    credited = true;
    if (creditMatches(credit, names) && role.test(credit.after)) return true;
  }
  return !credited && labeled && sameAlbum && role.test(candidate.album ?? "");
};

// 中、日、英的“本番原声带”可用不同标题。去掉固定后缀后必须对上本番的完整名称，
// 不能丢掉卷号或截去另一部作品的前后缀。
const SOUNDTRACK_SUFFIX =
  /(?:(?:the)?(?:original)?soundtrack|(?:オリジナル)?サウンドトラック|原声带?(?:ost)?|ost)(?:(?:vol(?:ume)?|cd)?(\d+))?$/u;
const sameSoundtrack = (album: string, title: string, names: readonly string[]) => {
  const source = normalizeSongText(stripAlbumCredit(album)).replace(/^(?:tv)?(?:アニメ|动画)/u, "");
  const expected = normalizeSongText(title);
  const actual = source.match(SOUNDTRACK_SUFFIX);
  const wanted = expected.match(SOUNDTRACK_SUFFIX);
  if (!actual || !wanted || actual[1] !== wanted[1]) return false;
  const base = source.slice(0, actual.index);
  const local = expected.slice(0, wanted.index);
  return (
    base.length >= 4 &&
    local.length >= 4 &&
    names.some((name) => normalizeSongText(name) === base) &&
    names.some(
      (name) =>
        normalizeSongText(name) === local || normalizeSongText(name.split(/\s+/u)[0]!) === local
    )
  );
};

export const workTitleRole = (track: BangumiMusicTrack, names: readonly string[]) =>
  (track.kind === "opening" || track.kind === "ending") &&
  names.some((name) => normalizeSongText(name) === normalizeSongText(track.title));

const supportsWorkEdition = (
  song: SongSearchResult,
  track: BangumiMusicTrack,
  names: readonly string[],
  sameAlbum: boolean
) => {
  if (!workTitleRole(track, names) || song.originCoverType === 2) return false;
  const version = song.title.match(/[（(]([^()（）]+?)\s+ver(?:sion)?\.?[）)]\s*$/iu);
  if (sameAlbum && version && normalizeSongText(version[1]!) === normalizeSongText(track.title))
    return true;
  if (!isWorkSoundtrack(song.album ?? "", names) || vocalCredit(song, names) !== "theme")
    return false;
  const opposite = {
    ...track,
    kind: track.kind === "opening" ? ("ending" as const) : ("opening" as const),
  };
  return !creditedForRole(song, opposite, names) || creditedForRole(song, track, names);
};

/** 曲名与发行物名称不同时，仅凭同盘不能证明选中的是片头、片尾或插曲。 */
const supportsRelease = (
  candidate: SongSearchResult,
  track: BangumiMusicTrack,
  names: readonly string[],
  evidence: SongEvidence
): boolean => {
  const { overlap, attribution, sameAlbum } = evidence;
  if (overlap && supportsWorkEdition(candidate, track, names, sameAlbum)) return true;
  if (
    track.kind === "ost" &&
    overlap &&
    /\bspecial edition$/iu.test(track.title) &&
    isSongAlbumMatch(candidate.album, track.title.replace(/\s+special edition$/iu, ""))
  )
    return true;
  if (
    (track.kind === "insert" || track.kind === "theme") &&
    sameAlbum &&
    overlap &&
    hasAnimeThemeCredit(candidate, names)
  )
    return true;
  if (track.kind === "theme" && sameAlbum && overlap) {
    const title = normalizeSongText(track.title);
    return names.some((name) => {
      const work = normalizeSongText(name.replace(/\s+the movie$/iu, ""));
      return work.length >= 8 && title.includes(work) && title !== work;
    });
  }
  if (!attribution) return false;
  if (track.kind === "ost" && sameSoundtrack(candidate.album ?? "", track.title, names))
    return true;
  if (overlap === false) return false;
  if (hasReleaseRoleEvidence(candidate, track, names, evidence)) return true;
  return Boolean(
    overlap &&
    songMatchHints(candidate).some((hint) =>
      closeTranslation(normalizeSongText(hint), normalizeSongText(track.title))
    )
  );
};

// 同一译名偶有一字增减。只接受较长汉字标题的内部单字差异，必须由真实歌手和完整出处双重确认。
const closeTranslation = (left: string, right: string): boolean => {
  const [a, b] = left.length < right.length ? [left, right] : [right, left];
  if (a.length < 5 || b.length !== a.length + 1 || !/^\p{Script=Han}+$/u.test(a + b)) return false;
  for (let i = 1; i < b.length - 1; i += 1) if (b.slice(0, i) + b.slice(i + 1) === a) return true;
  return false;
};

/** 一次核对身份与版本。无法证明归属时不返回分数，任何排序加分都不能越过准入条件。 */
const titleEvidenceScore = (
  candidate: SongSearchResult,
  track: BangumiMusicTrack,
  options: EvidenceOptions
): number | undefined => {
  if (isNonVocalTrack(candidate.title)) return undefined;
  const titleScore = songTitleSimilarity(candidate.title, track.title);
  const alias =
    titleScore < 2 &&
    songMatchHints(candidate).some(
      (hint) =>
        track.title.split(/[/／]/u).some((part) => songTitleSimilarity(hint, part) === 2) ||
        songTitleSimilarity(hint, track.title) === 2
    );
  const sameAlbum = isSongAlbumMatch(candidate.album, track.title);
  const direct = animeAttribution(candidate, options.animeNames ?? []);
  const attribution = direct === false ? isSharedRecording(candidate, track) : direct;
  if (attribution === false) return undefined;
  const overlap = artistOverlap(candidate, track);
  if (
    !supportsTrack(candidate, track, options, {
      titleScore,
      alias,
      sameAlbum,
      overlap,
      attribution,
    })
  ) {
    return undefined;
  }
  let score = alias ? 2 : titleScore;
  // 同一歌手的相邻分轨可能包含完整短歌名，普通原声署名不能反超曲名全等的原唱。
  if (overlap && (titleScore === 2 || alias)) score += 3;
  if (!titleScore && !alias && isSecondaryAlbumTrack(candidate.title)) score -= 4;
  if (sameAlbum) score += 2;
  if (overlap !== undefined) score += overlap ? 8 : -5;
  if (attribution) score += 4;
  const penalty = versionPenalty(candidate, track);
  if (sameAlbum && !penalty && creditedForRole(candidate, track, options.animeNames ?? []))
    score += 3;
  if (candidate.playable === false) score -= 2;
  if (options.animeScoped) score += ANIME_SCOPED_BONUS;
  return score - penalty;
};

/** 括号内是出处，不能用整张原声带或裸歌名代替这首歌。 */
const soundtrackSingleScore = (
  song: SongSearchResult,
  track: CatalogMusicTrack,
  names: readonly string[],
  title: string
) => {
  if (isNonVocalTrack(song.title) || isAnimeScore(song, names)) return;
  const source = fromWorkTitle(song.title, names);
  if (
    ![source ?? song.title, ...songMatchHints(song)].some(
      (label) => songTitleSimilarity(label, title) === 2
    )
  )
    return;
  const attribution = animeAttribution(song, names);
  const overlap = artistOverlap(song, track);
  if (attribution === false || overlap === false) return;
  const onSingle = trackTitles(track).some((label) => isSongAlbumMatch(song.album, label));
  if (!onSingle && !attribution && /[(（]from\s+.+\bsoundtrack[)）]/iu.test(song.album ?? ""))
    return;
  if (!onSingle && !source && !attribution && !overlap) return;
  return (onSingle ? 4 : 0) + (attribution ? 2 : 0) - releasePenalty(song, track);
};

const evidenceScore = (
  candidate: SongSearchResult,
  track: CatalogMusicTrack,
  options: EvidenceOptions
): number | undefined => {
  if (track.recordings?.length) {
    const attribution = animeAttribution(candidate, options.animeNames ?? []);
    if (!matchesCreditedRecording(candidate, track, attribution)) return undefined;
    const album = trackTitles(track).some((name) => isSongAlbumMatch(candidate.album, name));
    return (
      (album ? 2 : 0) +
      (attribution ? 2 : 0) -
      (candidate.playable === false ? 2 : 0) -
      releasePenalty(candidate, track)
    );
  }
  const names = options.animeNames ?? [];
  const single = soundtrackSingle(track, names);
  if (single) return soundtrackSingleScore(candidate, track, names, single);
  if (options.namedRelease ?? isNamedRelease(track, names)) {
    const score = namedReleaseScore(candidate, track, names);
    if (track.kind !== "ost" || score !== undefined) return score;
  }
  if (isAnimeScore(candidate, names)) return;
  let best: number | undefined;
  for (const title of trackTitles(track)) {
    const score = titleEvidenceScore(
      candidate,
      title === track.title ? track : { ...track, title },
      options
    );
    if (score !== undefined && (best === undefined || score > best)) best = score;
  }
  return best;
};

export const hasAnimeSongEvidence = (
  candidate: SongSearchResult,
  track: BangumiMusicTrack,
  options: EvidenceOptions = {}
): boolean => evidenceScore(candidate, track, options) !== undefined;

/**
 * 为一个 Bangumi 音乐条目拼出常规检索词，并标出其中「带番剧上下文」的那几条。
 *
 * 返回的两个数组按原顺序逐条消耗检索预算，顺序即优先级，不可重排。
 */
export const buildTrackQueries = (
  track: CatalogMusicTrack,
  anime: BangumiSubjectDetails
): { queries: string[]; scopeQueries: string[] } => {
  const [original, translated] = trackTitles(track);
  const limit = 4;
  const single = soundtrackSingle(track, attributionNames(anime));
  if (single) {
    const scopeQueries = [
      ...new Set([anime.name, anime.nameCn].filter(Boolean).map((name) => single + " " + name)),
    ];
    return {
      queries: [...new Set([original, ...scopeQueries, single])].slice(0, limit),
      scopeQueries,
    };
  }
  const release = namedReleaseQueries(track, anime);
  if (release) return { queries: release.slice(0, limit), scopeQueries: [] };
  if (track.recordings?.length) {
    const titles = track.recordings.map(
      ({ title, artist }) => title + " " + artistCreditNames(artist)[0]
    );
    const primary = track.recordings[0]!.title;
    const scope = primary + " " + anime.name;
    const queries = [...new Set([...titles, original, scope, primary])].slice(0, limit);
    return { queries, scopeQueries: queries.includes(scope) ? [scope] : [] };
  }
  const artists = track.artist ? artistCreditNames(track.artist) : [];
  const artist = artists.find(
    (name) => name.length <= MAX_ARTIST_QUERY_LENGTH && normalizedArtists(name).size
  );
  const parts = original
    .split(/[/／]/u)
    .map((part) => part.trim())
    .filter((part) => part.length >= 2);
  const [primary, second] = parts.length === 2 ? parts : [original];
  const translatedPart = translated?.split(/[/／]/u)[0]?.trim();
  const scopes = [
    anime.name ? primary + " " + anime.name : "",
    anime.nameCn ? (translatedPart || primary) + " " + anime.nameCn : "",
  ].filter(Boolean);
  const scopeQueries = [...new Set(scopes)];
  const queries = [
    ...new Set(
      [
        artist ? primary + " " + artist : "",
        second ? (artist ? second + " " + artist : second) : "",
        ...(second ? scopeQueries.slice(-1) : scopeQueries),
        primary,
        translated ?? "",
      ].filter(Boolean)
    ),
  ].slice(0, limit);
  return { queries, scopeQueries: scopeQueries.filter((word) => queries.includes(word)) };
};

// Bangumi 记的是发行物，有时真正用于动画的是第二轨。精选辑补了用途而原盘没有时，
// 必须有两份同录音的证据。已确认分轨后不能在它不可播时退回同名主打歌。
const confirmedRoleTracks = (
  pool: SongSearchResult[],
  track: BangumiMusicTrack,
  names: readonly string[]
): Set<string> | undefined => {
  if ((track.kind !== "opening" && track.kind !== "ending") || !track.artist || !names.length)
    return;
  if (workTitleRole(track, names)) {
    const cuts = filmRoleCuts(
      pool,
      track,
      names,
      (song) =>
        !isNonVocalTrack(song.title) &&
        song.originCoverType !== 2 &&
        !isInstrumentalArrangement(song) &&
        !isAnimeScore(song, names) &&
        animeAttribution(song, names) !== false
    );
    if (cuts) return cuts;
  }
  const titles = trackTitles(track);
  const credited = pool.filter(
    (song) =>
      creditedForRole(song, track, names) &&
      !isNonVocalTrack(song.title) &&
      artistOverlap(song, track) === true
  );
  if (!credited.length) return;
  const onDisc = pool.filter(
    (song) =>
      titles.some((title) => isSongAlbumMatch(song.album, title)) &&
      !isNonVocalTrack(song.title) &&
      artistOverlap(song, track) === true &&
      animeAttribution(song, names) !== false
  );
  const confirmed = new Set<string>();
  for (const song of credited) {
    for (const cut of onDisc) {
      if (
        song.id === cut.id ||
        (song.durationMs && cut.durationMs && canSubstituteRecording(song, cut))
      ) {
        confirmed.add(song.id);
        confirmed.add(cut.id);
      }
    }
  }
  // 普通的同名单曲仍按版本优先级排序，保留其他盘的完整原唱。
  if (
    credited.some(
      (song) =>
        confirmed.has(song.id) && titles.every((title) => !songTitleSimilarity(song.title, title))
    )
  )
    return confirmed;
  return undefined;
};

/** 仅在已通过身份核对的候选之间比较版本，同分沿用平台顺序。 */
export const rankEvidencedCandidates = (
  matched: {
    candidates: SongSearchResult[];
    animeScopedIds: Set<string>;
    onlyScopedIds?: Set<string>;
  },
  track: CatalogMusicTrack,
  animeNames: string[],
  related: readonly BangumiMusicTrack[] = []
): SongSearchResult[] => {
  const namedRelease = !track.recordings?.length && isNamedRelease(track, animeNames);
  if (namedRelease) {
    const paired =
      track.kind === "ost"
        ? undefined
        : pairedReleaseSongs(
            matched.candidates,
            related,
            animeNames,
            (song) =>
              !isNonVocalTrack(song.title) &&
              !isAnimeScore(song, animeNames) &&
              song.originCoverType !== 2 &&
              animeAttribution(song, animeNames) !== false &&
              !LANGUAGE_VERSION.test(song.title) &&
              !NON_ORIGINAL_MARKERS.some(([pattern]) =>
                pattern.test(song.title + " " + song.artist)
              )
          );
    const support = releaseSupport(matched.candidates, related, animeNames);
    const vocal = matched.candidates.flatMap((song) => {
      const pair = paired?.get(song.id);
      const candidate = pair ?? song;
      const score = namedReleaseScore(candidate, track, animeNames, support, Boolean(pair));
      return score === undefined ? [] : [{ candidate, score }];
    });
    // 没有分轨用途时保留普通原声带路径，避免把依赖缺失当成整部作品无歌。
    if (vocal.length || track.kind !== "ost")
      return vocal.sort((a, b) => b.score - a.score).map((item) => item.candidate);
  }
  const confirmed =
    track.recordings?.length || soundtrackSingle(track, animeNames)
      ? undefined
      : confirmedRoleTracks(matched.candidates, track, animeNames);
  return matched.candidates
    .flatMap((candidate) => {
      if (
        namedRelease &&
        ALTERNATE_VERSION_PATTERN.test(candidate.title) &&
        artistOverlap(candidate, track) === false
      )
        return [];
      if (confirmed && !confirmed.has(candidate.id)) return [];
      if (confirmed) {
        const score = (candidate.playable === false ? -2 : 0) - releasePenalty(candidate, track);
        return [{ candidate, score }];
      }
      const score = evidenceScore(candidate, track, {
        namedRelease: false,
        animeScoped: matched.animeScopedIds.has(candidate.id),
        onlyScoped: matched.onlyScopedIds?.has(candidate.id),
        animeNames,
      });
      return score === undefined ? [] : [{ candidate, score }];
    })
    .sort((left, right) => right.score - left.score)
    .map((entry) => entry.candidate);
};

/** 自动出题的一条「番剧 → 可出歌曲」结果。 */
export type AnimeSongPick = { song: SongDetails; track: BangumiMusicTrack };

/**
 * 条目的候选池：来源标记决定还能不能放宽身份与年代，翻唱回指的原曲要插回同一个数组。
 * 只有「常规检索」这一条路（`looseFallback`）允许放宽：专辑 / 番剧级兜底已经把
 * 「哪首歌」放宽了，不该再把「是不是原版」「年代」一起放宽。
 */
export type TrackCandidatePool = {
  track: BangumiMusicTrack;
  list: SongSearchResult[];
  fromAnimeLevel: boolean;
  looseFallback: boolean;
};

/** 让位候选的三种归处：翻唱、同名不同年、近期已出过。 */
export type SongFallbackKind = "cover" | "year" | "recent";

/** 单个候选在验证阶段的判定入参：池内位置、让位归处与取到的歌曲详情。 */
export type FallbackPickEntry = {
  index: number;
  candidate: SongSearchResult;
  kind: SongFallbackKind;
  pick: AnimeSongPick;
};

/**
 * 自动出题的逐条目回源上下文：检索/详情预算、三档让位兜底槽与原曲去重集合
 * 都挂在同一对象上跨曲目累积，兜底优先级即字段顺序。
 */
export type AnimeSongLookup = {
  provider: MusicProvider;
  anime: BangumiSubjectDetails;
  cookie: MusicCookieInput | undefined;
  animeNames: string[];
  minPopularity: number;
  recentSongIds: Set<string>;
  originRetryIds: Set<string>;
  searches?: Map<string, SongSearchResult[]>;
  budget: { search: number; detail: number };
  fallbackRecent?: AnimeSongPick;
  fallbackYear?: AnimeSongPick;
  fallbackCover?: AnimeSongPick;
};

/**
 * 让位形态都只能在详情阶段判定，且一律「让位不占名额」：
 * - **翻唱**：网易云自标 `originCoverType === 2` 的是**别人的演唱录音**，文本维度认不出它；
 * - **同名不同曲**：曲名（与专辑名）完全一致，发行年份却与番剧差一二十年（发行年只在详情里有）；
 * - **近期出过**：真正属于本番的歌，只是刚听过，不返还名额（换下一首候选）。
 */
export const fallbackKindOfSong = (
  song: SongDetails,
  anime: BangumiSubjectDetails,
  recentSongIds: Set<string>,
  track?: CatalogMusicTrack
): SongFallbackKind | undefined => {
  if (song.originCoverType === 2) return "cover";
  // 长篇动画可能多年后才启用另一部作品的歌。必须在详情中重新核实共用录音。
  if (
    isReleaseYearOffTarget(song.releaseYear, anime.year) &&
    !(track && isSharedRecording(song, track))
  )
    return "year";
  if (recentSongIds.has(song.id)) return "recent";
  return undefined;
};

/**
 * 详情再过一道热度门槛：网易云热度缺失按不达标处理；QQ 已没有热度来源，
 * 缺热度不代表冷门，不因此否决。
 */
export const isBelowMinPopularity = (song: SongDetails, minPopularity: number): boolean => {
  if (minPopularity <= 0) return false;
  if (song.popularity === undefined) return !song.id.startsWith("qq:");
  return song.popularity < minPopularity;
};
