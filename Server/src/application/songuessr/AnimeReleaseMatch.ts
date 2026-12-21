import { shuffle, type RandomSource } from "../../domain/Rules";
import { DISTINCT_PART_PATTERN, stripVersionInfo } from "../../domain/TitlePatterns";
import type { CatalogMusicTrack } from "../../infrastructure/BangumiDataProvider";
import {
  artistCreditNames,
  normalizedArtists,
  recordingArtists,
} from "../../infrastructure/music/RecordingMatch";
import { durationMatches, songPlatform } from "../../infrastructure/music/MusicDeduplicator";
import { songMatchHints } from "../../infrastructure/music/SongMatchHints";
import type { BangumiSubjectDetails, SongSearchResult } from "../../shared/Index";
import {
  MAX_ARTIST_QUERY_LENGTH,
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
    .replace(/specialedition$/u, "");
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

// QQ 的展示名常多出括注译名，需由同一平台另给的原名作证，禁止泛化截断副标题。
export const releaseSongTitle = (song: SongSearchResult): string => {
  const title =
    stripVersionInfo(song.title)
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

/** 详情不一定带回搜索时的歌手别名，但不得把另一首或另一位歌手塞给已选曲目。 */
export const sameReleaseSong = (
  a: SongSearchResult,
  b: SongSearchResult,
  track?: CatalogMusicTrack
): boolean => releaseSongKey(a, track) === releaseSongKey(b, track) && samePerformer(a, b);

// 仅供已各自通过同一原声带归属核对的曲目去重。角色署名与演唱者署名可以不同，
// 跨平台还须同时有完全相同的歌名和一致的录音时长；不用于放宽详情或播放替换。
const sameSoundtrackCut = (a: SongSearchResult, b: SongSearchResult): boolean =>
  songPlatform(a.id) !== songPlatform(b.id) &&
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
        (first) =>
          samePerformer(first, song) || (track.kind === "ost" && sameSoundtrackCut(first, song))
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
