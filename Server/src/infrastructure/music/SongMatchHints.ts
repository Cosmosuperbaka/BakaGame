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
