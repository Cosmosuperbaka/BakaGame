import { shuffle, type RandomSource } from "../../domain/Rules";
import { DISTINCT_PART_PATTERN, stripVersionInfo } from "../../domain/TitlePatterns";
import type { CatalogMusicTrack } from "../../infrastructure/BangumiDataProvider";
import {
  artistCreditNames,
  normalizedArtists,
  recordingArtists,
} from "../../infrastructure/music/RecordingMatch";
import { durationMatches, songPlatform } from "../../infrastructure/music/MusicDeduplicator";
import {
  artistMatchHints,
  songMatchHints,
  withSongMatchHints,
} from "../../infrastructure/music/SongMatchHints";
import type { BangumiSubjectDetails, SongSearchResult } from "../../shared/Index";
import {
  MAX_ARTIST_QUERY_LENGTH,
  INSTRUMENTAL_ARRANGEMENT_PATTERN,
  artistOverlap,
  attributionNames,
  normalizeSongText,
  normalizeSongTitle,
  stripAlbumCredit,
  trackTitles,
} from "./SongTitleMatching";

// 只剥明确的发行规格。不能截掉季数、续篇或与片名相同的独立片头片尾曲。
const EDITION = /\s+(?:complete\s+(?:edition|version)|(?:english|japanese)\s+edition)$/iu;
const COMPLETE = /\s+complete\s+(?:edition|version)$/iu;
const SOUNDTRACK =
  /(?:(?:the)?(?:original)?(?:motionpicture)?soundtrack|(?:オリジナル)?サウンドトラック|原声带?(?:ost)?|ost)$/u;

/** 只认识完整番名冠名且未限定卷号的原声带，不把不同卷或续篇并在一起。 */
export const isWorkSoundtrack = (
  album: string,
  names: readonly string[],
  catalog = false
): boolean => {
  // Bangumi 盘名可附带独立引号中的唱片副标题，平台盘名仍需完整匹配。
  const title = catalog
    ? album.replace(/(サウンドトラック|soundtrack)\s*「[^」]+」$/iu, "$1")
    : album;
  const label = normalizeSongText(stripAlbumCredit(title))
    .replace(/^(?:tv)?(?:アニメ|动画)/u, "")
    .replace(/(?:(?:asia)?specialedition|deluxeedition|デラックスエディション|bgm集)$/u, "");
  const work = label.replace(SOUNDTRACK, "");
  if (work === label || work.length < 2) return false;
  return names.some((name) => {
    const key = normalizeSongText(name);
    return key === work || (catalog && key === work.replace(/^(?:映画|剧场版|电影)/u, ""));
  });
};

export const isNamedRelease = (track: CatalogMusicTrack, names: readonly string[]): boolean => {
  if (track.kind === "ost")
    return trackTitles(track).some((title) => isWorkSoundtrack(title, names, true));
  if (track.kind !== "theme" && track.kind !== "insert") return false;
  return trackTitles(track).some((title) => {
    if (track.kind === "insert" && !EDITION.test(title)) return false;
    const key = normalizeSongText(title.replace(EDITION, ""));
    return key.length >= 2 && names.some((name) => normalizeSongText(name) === key);
  });
};

export const isMultiSongRelease = (track: CatalogMusicTrack, names: readonly string[]) =>
  track.recordings?.length ? track.recordings.length > 1 : isNamedRelease(track, names);

/** 只有 from 后面是完整作品名时才拆开。客串歌手后面的 from 往往指所属乐队。 */
export const fromWorkTitle = (value: string, names: readonly string[]): string | undefined => {
  if (!/[(（]from\s/iu.test(value)) return;
  const entry = /^(.+?)\s*[(（]from\s+([^()（）]+)[)）](?:\s*-\s*single)?$/iu.exec(value);
  if (!entry) return;
  const work = normalizeSongText(
    entry[2]!
      .replace(/^the\s+(?:[\w-]+\s+)?(?:series|movie|film)\s+(?=["“「『《])/iu, "")
      .replace(/\s+(?:(?:original|motion|picture)\s+)*(?:sound\s*track|ost)$/iu, "")
  );
  if (work.length >= 2 && names.some((name) => normalizeSongText(name) === work))
    return entry[1]!.trim();
};

export const soundtrackSingle = (track: CatalogMusicTrack, names: readonly string[]) => {
  if (track.recordings?.length || !["opening", "ending", "theme", "insert"].includes(track.kind))
    return;
  for (const title of trackTitles(track)) {
    const song = fromWorkTitle(title, names);
    if (song) return song;
  }
};

/** 短篇的片头可能以片名的主标题单独发行。只接受分隔符前的完整主标题与带完整片名的原声。 */
export const isMainTitleSong = (song: SongSearchResult, track: CatalogMusicTrack): boolean => {
  if (track.kind !== "theme" || !song.album || !/[:：]/u.test(track.title)) return false;
  const main = normalizeSongText(track.title.split(/[:：]/u, 1)[0]!);
  if (main.length < 4 || normalizeSongText(song.title) !== main) return false;
  const album = song.album.match(/[《「『“]([^》」』”]+)[》」』”]\s*(.+)$/u);
  return Boolean(
    album &&
    normalizeSongText(album[1]!) === normalizeSongText(track.title) &&
    normalizeSongText(album[2]!).replace(SOUNDTRACK, "") === "" &&
    artistOverlap(song, track) === true
  );
};

/** 同一部作品的原盘与完整版共用检索。单独的语言版维持自己的范围。 */
export const namedReleaseQueries = (track: CatalogMusicTrack, anime: BangumiSubjectDetails) => {
  const names = attributionNames(anime);
  if (!isNamedRelease(track, names)) return;
  const [original] = trackTitles(track);
  const artist = artistCreditNames(track.artist ?? "").find(
    (name) => name.length <= MAX_ARTIST_QUERY_LENGTH && normalizedArtists(name).size
  );
  if (track.kind === "ost") {
    const terms = [original, artist && original + " " + artist, anime.name, anime.nameCn];
    return [...new Set(terms.filter((word): word is string => Boolean(word)))];
  }
  const languageEdition = EDITION.test(original) && !COMPLETE.test(original);
  const complete = anime.musicTracks
    .filter((entry) => isNamedRelease(entry, names))
    .flatMap(trackTitles)
    .find((name) => COMPLETE.test(name));
  const primary = languageEdition ? original : anime.name || original;
  const queries = languageEdition
    ? [original, artist && original + " " + artist]
    : [complete, primary, artist && primary + " " + artist, anime.nameCn, original];
  return [...new Set(queries.filter((word): word is string => Boolean(word)))];
};

const FILM_SIZE = /\s*[（(](op|ed)\s*映画サイズ[)）]\s*$/iu;
const TV_VERSION =
  /\s*[（(](?:(?:オープニング|エンディング)[?？・\s]*テーマ\s*)?tv\s*バージョン[)）]\s*$/iu;

// QQ 的展示名常多出括注译名，需由同一平台另给的原名作证，禁止泛化截断副标题。
export const releaseSongTitle = (song: SongSearchResult): string => {
  const title =
    stripVersionInfo(song.title)
      .replace(FILM_SIZE, "")
      .replace(TV_VERSION, "")
      .replace(/\s*[(（]encore[)）]$/iu, "")
      .trim() || song.title;
  const localized = title.match(/^(.+?)\s*[（(]([^()（）]+)[)）]$/u);
  if (localized && !DISTINCT_PART_PATTERN.test(localized[2]!)) {
    const base = localized[1]!.trim();
    if (songMatchHints(song).some((other) => normalizeSongTitle(other) === normalizeSongText(base)))
      return base;
  }
  return title;
};

/** 同名的片头片尾唱片上，电影剪辑可以指认同一首完整录音，不能用于相邻变奏或其他专辑。 */
export const filmRoleCuts = (
  pool: SongSearchResult[],
  track: CatalogMusicTrack,
  names: readonly string[],
  accepts: (song: SongSearchResult) => boolean
): Set<string> | undefined => {
  const role = track.kind === "opening" ? "op" : "ed";
  const edits = pool.filter(
    (song) =>
      song.title.match(FILM_SIZE)?.[1]?.toLowerCase() === role &&
      isWorkSoundtrack(song.album ?? "", names) &&
      artistOverlap(song, track) === true &&
      accepts(song)
  );
  if (!edits.length) return;
  const confirmed = new Set(edits.map((song) => song.id));
  for (const song of pool) {
    if (
      FILM_SIZE.test(song.title) ||
      !edits.some(
        (edit) =>
          normalizeSongText(edit.album!) === normalizeSongText(song.album ?? "") &&
          normalizeSongText(song.title) === normalizeSongText(releaseSongTitle(edit)) &&
          samePerformer(song, edit)
      )
    )
      continue;
    if (accepts(song)) confirmed.add(song.id);
  }
  return confirmed;
};

export const isInstrumentalArrangement = (song: SongSearchResult): boolean =>
  INSTRUMENTAL_ARRANGEMENT_PATTERN.test([song.title, song.artist, song.album].join(" "));

const releaseSongKey = (song: SongSearchResult, track?: CatalogMusicTrack) => {
  const key = normalizeSongText(releaseSongTitle(song));
  const credit = track?.recordings?.find(({ aliases }) =>
    aliases?.some((alias) => normalizeSongTitle(alias) === key)
  );
  return credit ? normalizeSongTitle(credit.title) : key;
};

const samePerformer = (a: SongSearchResult, b: SongSearchResult): boolean => {
  const artists = recordingArtists(a);
  return [...recordingArtists(b)].some((name) => artists.has(name));
};

// 只有一边是日文原名、另一边多附了中文括注时才可能互证。两边副标题不同不能相互抵消。
const possibleOriginal = (title: string): string | undefined => {
  const match = title.match(/^(.+?)\s*[（(](\p{Script=Han}{2,})[)）]$/u);
  if (!match || !/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(match[1]!)) return;
  const note = match[2]!;
  if (DISTINCT_PART_PATTERN.test(note) || /[篇章幕编編部集話话版曲]|再现|再現/u.test(note)) return;
  return match[1]!.trim();
};

type ReleaseCut = { song: SongSearchResult; title: string; base?: string };

const confirmPair = (cut: ReleaseCut, full: ReleaseCut, result: Map<string, SongSearchResult>) => {
  if (!samePerformer(cut.song, full.song)) return;
  const same = normalizeSongText(cut.title) === normalizeSongText(full.title);
  if (!same && Boolean(cut.base) === Boolean(full.base)) return;
  for (const { song, base } of [cut, full]) {
    if (base && !same) {
      result.set(
        song.id,
        withSongMatchHints(song, [...songMatchHints(song), base], artistMatchHints(song))
      );
    } else if (!result.has(song.id)) result.set(song.id, song);
  }
};

/** 只在已登记的原盘电影剪辑与完整版之间核对。没有对应剪辑的赠曲、配乐不能入选。 */
export const pairedReleaseSongs = (
  songs: SongSearchResult[],
  related: readonly CatalogMusicTrack[],
  names: readonly string[],
  accepts: (song: SongSearchResult) => boolean
): Map<string, SongSearchResult> => {
  const confirmed = new Map<string, SongSearchResult>();
  const full = related.find((entry) => COMPLETE.test(entry.title) && isNamedRelease(entry, names));
  if (!full) return confirmed;
  const album = normalizeSongText(full.title);
  const original = normalizeSongText(full.title.replace(COMPLETE, ""));
  const film = related.find(
    (entry) =>
      entry.kind === "theme" &&
      trackTitles(entry).some((title) => normalizeSongText(title) === original)
  );
  if (!film) return confirmed;
  const groups = new Map<string, { edits: ReleaseCut[]; songs: ReleaseCut[] }>();
  for (const song of songs) {
    const disk = normalizeSongText(song.album ?? "");
    const edit = /\bmovie\s+(?:edit|ver(?:sion)?)\b/iu.test(song.title);
    if (
      disk !== (edit ? original : album) ||
      artistOverlap(song, edit ? film : full) !== true ||
      !accepts(song)
    )
      continue;
    const title = releaseSongTitle(song);
    const base = possibleOriginal(title);
    const key = normalizeSongText(base ?? title);
    const group = groups.get(key) ?? { edits: [], songs: [] };
    (edit ? group.edits : group.songs).push({ song, title, base });
    groups.set(key, group);
  }
  for (const { edits, songs: fullSongs } of groups.values()) {
    for (const cut of edits) for (const song of fullSongs) confirmPair(cut, song, confirmed);
  }
  return confirmed;
};

/** 同一首歌可以有时长不同的电影剪辑和完整版。 */
export const sameReleaseSong = (
  a: SongSearchResult,
  b: SongSearchResult,
  track?: CatalogMusicTrack
): boolean =>
  (a.title === b.title || releaseSongKey(a, track) === releaseSongKey(b, track)) &&
  samePerformer(a, b);

// 平台会把带乐章或再现部的完整曲名移到别名里。必须是同盘双向互证，不能只凭共享的短名。
const exchangedTitles = (hit: SongSearchResult, detail: SongSearchResult) =>
  Boolean(
    hit.album &&
    hit.album === detail.album &&
    songMatchHints(hit).includes(detail.title) &&
    songMatchHints(detail).includes(hit.title)
  );

/** 详情会省略搜索时附带的译名。仅同一条录音可用原名补证，不扩展到其他版本。 */
export const matchesReleaseDetails = (hit: SongSearchResult, detail: SongSearchResult): boolean => {
  if (!durationMatches(hit.durationMs, detail.durationMs)) return false;
  if (sameReleaseSong(hit, detail)) return true;
  if (hit.id !== detail.id || !hit.durationMs || !detail.durationMs || !samePerformer(hit, detail))
    return false;
  if (exchangedTitles(hit, detail)) return true;
  const left = releaseSongTitle(hit);
  const right = releaseSongTitle(detail);
  return possibleOriginal(left) === right || possibleOriginal(right) === left;
};

/** 只对已通过详情校验的录音保留检索时标出的乐章。 */
export const releaseDetailTitle = (hit: SongSearchResult | undefined, detail: SongSearchResult) =>
  hit &&
  DISTINCT_PART_PATTERN.test(hit.title) &&
  !DISTINCT_PART_PATTERN.test(detail.title) &&
  exchangedTitles(hit, detail)
    ? releaseSongTitle(hit)
    : releaseSongTitle(detail);

// 仅供已各自通过同一原声带或同名单曲归属核对的曲目去重。角色署名与演唱者署名可以不同，
// 跨平台还须同时有完全相同的歌名和一致的录音时长；不用于放宽详情或播放替换。
const sameSoundtrackCut = (
  a: SongSearchResult,
  b: SongSearchResult,
  track: CatalogMusicTrack,
  key: string
): boolean =>
  songPlatform(a.id) !== songPlatform(b.id) &&
  (track.kind === "ost" ||
    (key.length >= 4 &&
      normalizeSongText(a.album ?? "") === key &&
      normalizeSongText(b.album ?? "") === key)) &&
  Boolean(a.durationMs && b.durationMs && durationMatches(a.durationMs, b.durationMs));

/** 排序已经在组内决定版本先后。每首歌只取一个代表，自动模式保留其余版本供不可播时续试。 */
export const groupReleaseSongs = (
  ranked: SongSearchResult[],
  track: CatalogMusicTrack
): SongSearchResult[][] => {
  const groups = new Map<string, SongSearchResult[][]>();
  for (const song of ranked) {
    const key = releaseSongKey(song, track);
    const named = groups.get(key) ?? [];
    const group = named.find((versions) =>
      versions.some(
        (first) => samePerformer(first, song) || sameSoundtrackCut(first, song, track, key)
      )
    );
    if (group) group.push(song);
    else named.push([song]);
    groups.set(key, named);
  }
  return [...groups.values()].flat();
};

export const drawReleaseSongs = (
  ranked: SongSearchResult[],
  track: CatalogMusicTrack,
  recent: Set<string>,
  random: RandomSource
): SongSearchResult[] => {
  const groups = shuffle(groupReleaseSongs(ranked, track), random);
  const fresh: SongSearchResult[][] = [];
  const repeated: SongSearchResult[][] = [];
  for (const group of groups) {
    (group.some((song) => recent.has(song.id)) ? repeated : fresh).push(group);
  }
  const order = (batch: SongSearchResult[][]) => [
    ...batch.map((group) => group[0]!),
    ...batch.flatMap((group) => group.slice(1)),
  ];
  return [...order(fresh), ...order(repeated)];
};
