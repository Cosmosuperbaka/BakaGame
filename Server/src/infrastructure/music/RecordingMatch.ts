import type { SongSearchResult } from "../../shared/SonGuessr";
import { artistMatchHints, songMatchHints } from "./SongMatchHints";
import {
  canonicalArtistToken,
  durationMatches,
  knownArtistTokens,
  normalizeComparableText,
} from "./MusicDeduplicator";

/**
 * 歌手署名末尾的括号段：Bangumi 的角色歌写成「角色名(声优名)」或「角色名(CV.声优名)」，
 * 平台上可能只记其中一个名字；艺名后括注读音或本名（`Aimer(エメ)`）也是同一个人。
 */
const BRACKETED_CREDIT_PATTERN =
  /[([]\s*(?:(?:voice|cv|c\.v\.|vo|声|聲)\s*[.:]?\s*)?([^()[\]]+?)\s*[)\]]/giu;

const CREDIT_SEPARATOR = /\s*(?:[,、&/;×+]|\bx\b|\bfeat(?:uring)?\b\.?|\bwith\b)\s*/iu;

/** 先分开团名、角色和括号中的演唱者，再拆并列署名，避免斜杠拆坏括号。 */
export const artistCreditNames = (credit: string): string[] => {
  const names: string[] = [];
  const outer = credit
    .normalize("NFKC")
    .replace(BRACKETED_CREDIT_PATTERN, (_, name: string) => {
      names.push(name);
      return "";
    })
    .replace(/[()[\]]/gu, "/");
  return [outer, ...names]
    .flatMap((name) => name.split(CREDIT_SEPARATOR))
    .map((name) => name.trim())
    .filter(Boolean);
};

/** 占位署名不参与比对。仅认全等和已登记的别名，避免把声优姓氏误判为同一人。 */
export const normalizedArtists = (value: string) =>
  new Set(artistCreditNames(value).flatMap(knownArtistTokens).map(canonicalArtistToken));

export const recordingArtists = (song: SongSearchResult): Set<string> => {
  const names = normalizedArtists(song.artist);
  for (const credit of artistMatchHints(song)) {
    for (const name of normalizedArtists(credit)) names.add(name);
  }
  return names;
};

const recordingTitles = (song: SongSearchResult): Set<string> =>
  new Set(
    [song.title, ...songMatchHints(song).filter((hint) => !/[《「『]/u.test(hint))]
      .map(normalizeComparableText)
      .filter(Boolean)
  );

const differentVersion =
  /伴奏|纯音[乐楽]|純音[樂楽]|(?:off|without|no)[\s-]*vocals?|カラオケ|インスト|翻唱|カバー|\b(?:inst|instrumental|karaoke|live|remix|cover|acoustic|tv[-\s]*(?:edit|size))\b/iu;

/** 播放替换比检索聚类更严格。时长只用于否决，缺失时仍须有完整歌名和真实歌手。 */
export const canSubstituteRecording = (
  source: SongSearchResult,
  candidate: SongSearchResult
): boolean => {
  if (!durationMatches(source.durationMs, candidate.durationMs)) return false;
  if (
    normalizeComparableText(source.title) !== normalizeComparableText(candidate.title) &&
    (differentVersion.test(source.title) || differentVersion.test(candidate.title))
  )
    return false;
  const titles = recordingTitles(source);
  if (![...recordingTitles(candidate)].some((title) => titles.has(title))) return false;
  const artists = recordingArtists(source);
  return [...recordingArtists(candidate)].some((name) => artists.has(name));
};
