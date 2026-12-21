import type { SongSearchResult } from "../../shared/SonGuessr";

// 搜索注释随服务端对象展开保留，JSON 序列化时不进入玩家协议。
const MATCH_HINTS = Symbol("songMatchHints");
type AnnotatedSong = SongSearchResult & {
  [MATCH_HINTS]?: { titles: string[]; artists: string[] };
};

export const withSongMatchHints = (
  song: SongSearchResult,
  hints: readonly string[] | undefined,
  artistNames: readonly string[] = []
): AnnotatedSong => {
  const titles = hints?.filter((hint) => hint && hint !== song.title) ?? [];
  const artists = artistNames.filter((name) => name && name !== song.artist);
  return titles.length || artists.length ? { ...song, [MATCH_HINTS]: { titles, artists } } : song;
};

export const songMatchHints = (song: AnnotatedSong): readonly string[] =>
  song[MATCH_HINTS]?.titles ?? [];
export const artistMatchHints = (song: AnnotatedSong): readonly string[] =>
  song[MATCH_HINTS]?.artists ?? [];

// structuredClone 会丢掉 Symbol 键。只处理歌曲详情、曲目数组和歌单的 songs，
// 不遍历整棵歌词、百科或未经归一化的上游响应。每位调用方仍拿到独立副本。
const copyHints = (source: unknown, target: unknown): void => {
  if (!source || typeof source !== "object" || !(MATCH_HINTS in source)) return;
  const hints = (source as AnnotatedSong)[MATCH_HINTS];
  if (hints) {
    (target as AnnotatedSong)[MATCH_HINTS] = {
      titles: [...hints.titles],
      artists: [...hints.artists],
    };
  }
};

export const cloneMusicPayload = <T>(source: T): T => {
  const clone = structuredClone(source);
  if (!source || typeof source !== "object") return clone;
  const songs = "songs" in source ? source.songs : source;
  if (Array.isArray(songs)) {
    const copies = Array.isArray(clone) ? clone : (clone as { songs: unknown[] }).songs;
    for (let i = 0; i < songs.length; i++) copyHints(songs[i], copies[i]);
  } else {
    copyHints(source, clone);
  }
  return clone;
};
