import type { SongSearchResult } from "../../shared/SonGuessr";

// 搜索注释随服务端对象展开保留，JSON 序列化时不进入玩家协议。
const MATCH_HINTS = Symbol("songMatchHints");
type AnnotatedSong = SongSearchResult & { [MATCH_HINTS]?: readonly string[] };

export const withSongMatchHints = (
  song: SongSearchResult,
  hints: readonly string[] | undefined
): AnnotatedSong => {
  const extra = hints?.filter((hint) => hint && hint !== song.title);
  return extra?.length ? { ...song, [MATCH_HINTS]: extra } : song;
};

export const songMatchHints = (song: AnnotatedSong): readonly string[] => song[MATCH_HINTS] ?? [];
