import { Type as t, type Static } from "@sinclair/typebox";
import { SONG_SELECTION_LIMITS } from "./SettingBounds";

const strict = { additionalProperties: false } as const;
/** 网易云热度门槛：0 表示不限，上限 1000000；客户端按刻度档位取值，服务端只校验范围。 */
export const MAX_MIN_POPULARITY = 1_000_000;
export const MinPopularitySchema = t.Integer({ minimum: 0, maximum: MAX_MIN_POPULARITY });
export const SongPlaylistFilterSchema = t.Object(
  {
    id: t.String({ minLength: 1, maxLength: 64 }),
    name: t.Optional(t.String({ maxLength: 120 })),
    songCount: t.Optional(t.Integer({ minimum: 0 })),
  },
  strict
);
export const SongArtistFilterSchema = t.Object(
  {
    id: t.String({ minLength: 1, maxLength: 64 }),
    name: t.String({ minLength: 1, maxLength: 80 }),
  },
  strict
);
export const SongIdSchema = t.String({ minLength: 1, maxLength: 64, pattern: "^[A-Za-z0-9_:-]+$" });
const selectedSong = t.Object(
  {
    id: SongIdSchema,
    title: t.String({ minLength: 1, maxLength: SONG_SELECTION_LIMITS.title }),
    artist: t.String({ maxLength: SONG_SELECTION_LIMITS.artist }),
  },
  strict
);
/** 服务端持有完整设置，公共快照不包含点选的歌曲。 */
export const SongAutoFiltersSchema = t.Object(
  {
    playlist: t.Optional(SongPlaylistFilterSchema),
    excludedPlaylist: t.Optional(SongPlaylistFilterSchema),
    selectedSongs: t.Optional(t.Array(selectedSong, { maxItems: SONG_SELECTION_LIMITS.songs })),
    artists: t.Array(SongArtistFilterSchema, { maxItems: 20 }),
    minPopularity: MinPopularitySchema,
  },
  strict
);
/** 入站设置可省略可规范化字段，不能把它声明成完整房间状态。 */
export const SongAutoFiltersInputSchema = t.Partial(SongAutoFiltersSchema, strict);
export type SongArtistFilter = Static<typeof SongArtistFilterSchema>;
export type SongAutoFilters = Static<typeof SongAutoFiltersSchema>;
export type SongAutoFiltersInput = Static<typeof SongAutoFiltersInputSchema>;
