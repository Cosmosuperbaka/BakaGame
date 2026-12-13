/* eslint-disable react-refresh/only-export-components -- 折叠组摘要与面板读同一份设置口径，放在一起改动时不会漏掉一边。 */
import { useState } from "react";
import { Disc3, Eye, EyeOff, ListMusic, Mic2, Tv, X } from "lucide-react";
import { AnimatePresence, motion } from "framer-motion";
import { SongSearch } from "@/components/songuessr/SongSearch";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { errorText } from "@/lib/ErrorMessage";
import { useWaitingSettingsSave } from "@/hooks/UseWaitingSettingsSave";
import type { SegmentedOption } from "@/components/ui/SegmentedControl";
import { Hint } from "@/components/ui/Tooltip";
import { SearchCombobox } from "@/components/common/SearchCombobox";
import { SearchOptionContent, type SearchStatus } from "@/components/common/search/SearchPanel";
import {
  SettingReveal,
  SettingValue,
  SettingsFields,
  SettingsSection,
  useSettingsReadOnly,
} from "@/components/common/room/settings/Layout";
import {
  SettingScaleSlider,
  SettingStepper,
  SettingYearRange,
} from "@/components/common/room/settings/NumberFields";
import {
  SettingSegmented,
  SettingSwitchRow,
  SettingToggleChips,
} from "@/components/common/room/settings/ChoiceFields";
import { SettingTextField } from "@/components/common/room/settings/TextFields";
import {
  RoomBasicsFields,
  canSaveRoomBasics,
  roomBasicsPayload,
  type RoomBasicsValues,
} from "@/components/common/room/RoomBasicsFields";
import { useIdleSearch } from "@/hooks/UseIdleSearch";
import { listItem } from "@/lib/motion/Choreography";
import { updateRoomSettingsMemory } from "@/lib/RoomSettingsMemory";
import { useSonGuessrStore } from "@/stores/UseSonGuessrStore";
import {
  ALL_BANGUMI_TRACK_KINDS,
  BANGUMI_TRACK_KIND_LABELS,
  SONG_SUBJECT_LIMIT_BOUNDS,
  SONG_SELECTION_LIMITS,
  SUBJECT_YEAR_BOUNDS,
} from "@bakagame/shared/values";
import type {
  AnimeAutoFilters,
  BangumiMusicTrackKind,
  SongArtistFilter,
  SongAutoFilters as AutoFilters,
  SongArtistSearchResult,
  SonGuessrRoomSnapshot,
} from "@bakagame/shared";

const QUESTION_TYPE_OPTIONS: SegmentedOption<SonGuessrRoomSnapshot["settings"]["questionType"]>[] =
  [
    { value: "song", label: "听歌识曲" },
    { value: "anime", label: "听歌识番" },
  ];
const QUESTION_MODE_OPTIONS: SegmentedOption<SonGuessrRoomSnapshot["settings"]["questionMode"]>[] =
  [
    { value: "manual", label: "手动出题" },
    { value: "automatic", label: "自动出题" },
  ];
const RANKING_OPTIONS: SegmentedOption<NonNullable<AnimeAutoFilters["ranking"]>>[] = [
  { value: "all", label: "总榜" },
  { value: "year", label: "年榜" },
];
// 网易云热度门槛的刻度：0 为不限，越往后间距越大（前段百、千级细调，后段十万级大步），上限 1000000。
// 滑动条只会回写其中一档；服务端按 0–1000000 校验，不认档位。
const POPULARITY_STOPS = [
  0, 500, 1_000, 2_000, 3_000, 5_000, 7_500, 10_000, 15_000, 20_000, 30_000, 50_000, 75_000,
  100_000, 150_000, 200_000, 300_000, 500_000, 750_000, 1_000_000,
] as const;
const POPULARITY_MAJORS = [1_000, 10_000, 100_000] as const;
const popularityValue = (value: number) =>
  value === 0 ? "不限" : `${value.toLocaleString("zh-CN")}+`;
/** 刻度标注用中文数量级缩写，挤在轨道下方也读得清。 */
const popularityTick = (value: number) =>
  value === 0 ? "不限" : value >= 10_000 ? `${value / 10_000} 万` : `${value / 1_000} 千`;
const TRACK_KIND_OPTIONS = ALL_BANGUMI_TRACK_KINDS.map((kind) => ({
  value: kind,
  label: BANGUMI_TRACK_KIND_LABELS[kind],
}));
const popularityText = (value: number) =>
  value === 0 ? "不限热度" : `热度 ${value.toLocaleString("zh-CN")}+`;

/** 题目设置的取值：非房主直接读快照，房主的草稿也从它起步。 */
const questionOf = (snapshot: SonGuessrRoomSnapshot) => ({
  questionType: snapshot.settings.questionType,
  questionMode: snapshot.settings.questionMode,
  autoRotateSubmitter: snapshot.settings.autoRotateSubmitter,
  allowCustomClip: snapshot.settings.allowCustomClip !== false,
  playlist: snapshot.settings.autoFilters.playlist,
  excludedPlaylist: snapshot.settings.autoFilters.excludedPlaylist,
  // 点选曲目从私有态取，草稿未改动时跟随私有态，清空则显式写入空数组。
  selectedSongs: undefined as AutoFilters["selectedSongs"],
  selectedSongCount: snapshot.selectedSongCount ?? 0,
  artists: snapshot.settings.autoFilters.artists,
  minPopularity: snapshot.settings.autoFilters.minPopularity,
  animeFilters: snapshot.settings.animeAutoFilters ?? {},
});
type QuestionDraft = ReturnType<typeof questionOf>;

/**
 * 发送边界：阶段切换会直接卸载等待设置树，旧 props 的 enabled 来不及变为 false，
 * 所以防抖、卸载刷新与飞行中的后续草稿都在这里读 Store，房间不是这一间或已离开等待阶段就不发。
 */
const liveSongRoom = (roomId: string): SonGuessrRoomSnapshot | null => {
  const { snapshot } = useSonGuessrStore.getState();
  return snapshot?.roomId === roomId && snapshot.phase === "waiting" ? snapshot : null;
};

const sendSongSettings = async <T extends Record<string, unknown>>(payload: T): Promise<T> => {
  await useSonGuessrStore.getState().sendCommand("song.room.updateSettings", payload);
  return payload;
};

/** 三个面板同一种失败提示：弹出服务端给的原因。 */
const notifySongSettingsSaveFailed = (error: unknown) =>
  useSonGuessrStore.getState().showToast(errorText(error, "保存设置失败"), "error");

/**
 * 题目设置：题型与出题方式，手动出题时的轮流开关，自动出题时按题型出现的筛选小节。
 * 非房主看到同一份结构（`readOnly`），读的是当前快照；房主改动防抖后自动保存。
 */
export function SongQuestionSettings({
  snapshot,
  solo = false,
}: {
  snapshot: SonGuessrRoomSnapshot;
  solo?: boolean;
}) {
  const readOnly = useSettingsReadOnly();
  const [draft, setDraft] = useState(() => questionOf(snapshot));
  const privateSongs = useSonGuessrStore((state) =>
    state.snapshot?.roomId === snapshot.roomId &&
    state.privateState?.playerId === snapshot.hostPlayerId
      ? state.privateState.selectedSongs
      : undefined
  );
  const selectedSongs = draft.selectedSongs ?? privateSongs;
  const waitingForSelection =
    !readOnly && Boolean(snapshot.selectedSongCount) && selectedSongs === undefined;
  const values = readOnly ? questionOf(snapshot) : { ...draft, selectedSongs };
  const edit = <K extends keyof QuestionDraft>(key: K, value: QuestionDraft[K]) =>
    setDraft((current) => ({ ...current, [key]: value }));
  const editAnime = (patch: Partial<AnimeAutoFilters>) =>
    setDraft((current) => ({ ...current, animeFilters: { ...current.animeFilters, ...patch } }));

  useWaitingSettingsSave({
    value: {
      questionType: draft.questionType,
      questionMode: draft.questionMode,
      autoRotateSubmitter: draft.autoRotateSubmitter,
      allowCustomClip: draft.allowCustomClip,
      autoFilters: {
        playlist: draft.playlist,
        excludedPlaylist: draft.excludedPlaylist,
        selectedSongs: draft.selectedSongs,
        artists: draft.artists,
        minPopularity: draft.minPopularity,
      },
      animeAutoFilters: draft.animeFilters,
    },
    // 重连时公开快照可能先到，不能在房主私有态到达前把选曲覆盖成空。
    enabled: !readOnly && snapshot.phase === "waiting" && !waitingForSelection,
    liveRoom: () => liveSongRoom(snapshot.roomId),
    // 私有态补齐不算一次编辑，真正保存时合并尚未改动的选曲。
    send: async (value) =>
      sendSongSettings({
        ...value,
        autoFilters: {
          ...value.autoFilters,
          selectedSongs: value.autoFilters.selectedSongs ?? privateSongs,
        },
      }),
    // 记住题目设置（单人模式不参与多人房间的记忆），下次创建的房间由等待页重放。
    remember: (payload) => {
      if (!solo) updateRoomSettingsMemory("song", (current) => ({ ...current, question: payload }));
    },
    onError: notifySongSettingsSaveFailed,
  });

  if (waitingForSelection) return <p role="status">正在同步选曲…</p>;
  const automatic = values.questionMode === "automatic";
  return (
    <div>
      <SettingsSection>
        <SettingSegmented
          label="题目类型"
          value={values.questionType}
          options={QUESTION_TYPE_OPTIONS}
          onValueChange={(value) => edit("questionType", value)}
        />
        {!solo ? (
          <SettingSegmented
            label="出题方式"
            value={values.questionMode}
            options={QUESTION_MODE_OPTIONS}
            onValueChange={(value) => edit("questionMode", value)}
            description={
              automatic
                ? "每轮从符合筛选条件的歌曲或番剧中抽题。"
                : "每轮由一位玩家搜索并选定题目。"
            }
          />
        ) : null}
        <SettingReveal open={!automatic}>
          <SettingSwitchRow
            label="自动轮流出题"
            description="每轮按玩家加入顺序自动指定下一位出题人。"
            checked={values.autoRotateSubmitter}
            onCheckedChange={(value) => edit("autoRotateSubmitter", value)}
          />
        </SettingReveal>
        <SettingReveal open={!automatic && values.questionType === "song"}>
          <SettingSwitchRow
            label="自选片段"
            description="关闭后选歌即出题，片段由系统随机截取。"
            checked={values.allowCustomClip}
            onCheckedChange={(value) => edit("allowCustomClip", value)}
          />
        </SettingReveal>
      </SettingsSection>

      <SettingsSection
        title="曲库筛选"
        icon={ListMusic}
        open={automatic && values.questionType === "song"}
      >
        <SongAutoFilters values={values} edit={edit} />
      </SettingsSection>

      <SettingsSection
        title="番剧筛选"
        icon={Tv}
        open={automatic && values.questionType === "anime"}
      >
        <AnimeFilters filters={values.animeFilters} onChange={editAnime} />
      </SettingsSection>
    </div>
  );
}

/**
 * 已选筛选项的标签：纸面小卡片，左侧图标标明种类（歌单 / 歌手），右侧以细分隔线隔出独立的移除格。
 * 移除格整格可点、悬停转为危险色，不再是挤在胶囊里的小圆钮。
 */
function FilterChip({
  icon: Icon,
  label,
  removeLabel,
  onRemove,
}: {
  icon: typeof X;
  label: string;
  removeLabel: string;
  onRemove?: () => void;
}) {
  return (
    <motion.span
      variants={listItem}
      initial="initial"
      animate="animate"
      exit="exit"
      layout="position"
      className="inline-flex h-7 max-w-full items-stretch overflow-hidden rounded-md border border-border bg-card text-xs shadow-2xs"
    >
      <span className="flex min-w-0 items-center gap-1.5 pr-2 pl-2">
        <Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
        <Hint label={label}>
          <span className="min-w-0 truncate">{label}</span>
        </Hint>
      </span>
      {onRemove ? (
        <button
          type="button"
          aria-label={removeLabel}
          onClick={onRemove}
          // 胶囊外层有 overflow-hidden，焦点环按约定内收 2px 才不会被裁掉；叠加 destructive 底色双重表明按下即移除
          className="flex w-7 shrink-0 items-center justify-center border-l border-border text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive focus-visible:bg-destructive/10 focus-visible:text-destructive focus-visible:outline-offset-[-2px]"
        >
          <X className="h-3 w-3" />
        </button>
      ) : null}
    </motion.span>
  );
}

const describeArtistError = (error: unknown) => errorText(error, "搜索歌手失败");

/** 歌手头像：圆形，与歌曲的方形封面区分；没有头像时用图标占位。 */
function ArtistAvatar({ artist }: { artist: SongArtistSearchResult }) {
  return artist.avatarUrl ? (
    <img
      src={artist.avatarUrl}
      alt=""
      loading="lazy"
      decoding="async"
      className="size-9 shrink-0 rounded-full bg-muted object-cover"
    />
  ) : (
    <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
      <Mic2 className="size-4" aria-hidden="true" />
    </span>
  );
}

function PlaylistFilter({
  excluded = false,
  value,
  onChange,
}: {
  excluded?: boolean;
  value: AutoFilters["playlist"];
  onChange: (value: AutoFilters["playlist"]) => void;
}) {
  const resolvePlaylistQuery = useSonGuessrStore((state) => state.resolvePlaylist);
  const showToast = useSonGuessrStore((state) => state.showToast);
  const [playlistDraft, setPlaylistDraft] = useState(value?.id ?? "");
  const [resolvingPlaylist, setResolvingPlaylist] = useState(false);

  const resolvePlaylist = async () => {
    if (resolvingPlaylist || !playlistDraft.trim()) return;
    setResolvingPlaylist(true);
    try {
      // 走 store 封装：同一份链接在复用窗口内不会重复请求上游。
      const result = await resolvePlaylistQuery(playlistDraft);
      onChange(result);
      setPlaylistDraft(result.id);
      showToast(`已读取歌单 ${result.name}（${result.songCount} 首）`, "success");
    } catch (error) {
      showToast(errorText(error, "读取歌单失败"), "error");
    } finally {
      setResolvingPlaylist(false);
    }
  };

  return (
    <div className="grid gap-2">
      <SettingTextField
        label={excluded ? "屏蔽歌单" : "歌单"}
        value={playlistDraft}
        onChange={setPlaylistDraft}
        disabled={resolvingPlaylist}
        placeholder={excluded ? "要排除的歌单链接或 ID" : "粘贴网易云或 QQ 音乐歌单链接/ID"}
        action={
          <Button
            type="button"
            variant="outline"
            className="h-10 shrink-0"
            disabled={resolvingPlaylist || !playlistDraft.trim()}
            loading={resolvingPlaylist}
            onClick={() => void resolvePlaylist()}
          >
            {resolvingPlaylist ? "读取中" : excluded ? "屏蔽" : "读取"}
          </Button>
        }
      />
      {/* 胶囊退场完才变空，空了就不占网格的间距。 */}
      <div className="flex empty:hidden">
        <AnimatePresence initial={false}>
          {value ? (
            <FilterChip
              key={value.id}
              icon={ListMusic}
              label={`${value.name ?? value.id} · ${value.songCount ?? "?"} 首`}
              removeLabel={excluded ? "取消屏蔽歌单" : "清除歌单筛选"}
              onRemove={
                resolvingPlaylist
                  ? undefined
                  : () => {
                      onChange(undefined);
                      setPlaylistDraft("");
                    }
              }
            />
          ) : null}
        </AnimatePresence>
      </div>
    </div>
  );
}

function ReadOnlySongFilters({ values }: { values: QuestionDraft }) {
  return (
    <>
      <SettingValue
        label="歌单"
        value={
          values.playlist
            ? `${values.playlist.name ?? values.playlist.id}（${values.playlist.songCount ?? "?"} 首）`
            : values.selectedSongCount || values.artists.length
              ? "不限"
              : "网易云热歌榜"
        }
      />
      <SettingValue
        label="歌手"
        value={
          values.artists.length ? values.artists.map((artist) => artist.name).join("、") : "不限"
        }
      />
      <SettingValue
        label="按歌名选曲"
        value={values.selectedSongCount ? `已选 ${values.selectedSongCount} 首` : "不限"}
      />
      {values.excludedPlaylist ? (
        <SettingValue
          label="屏蔽歌单"
          value={values.excludedPlaylist.name ?? values.excludedPlaylist.id}
        />
      ) : null}
      <SettingValue label="热度筛选" value={popularityText(values.minPopularity)} />
    </>
  );
}

/** 听歌识曲的自动出题条件。公共视图只显示选曲数量。 */
function SongAutoFilters({
  values,
  edit,
}: {
  values: QuestionDraft;
  edit: <K extends keyof QuestionDraft>(key: K, value: QuestionDraft[K]) => void;
}) {
  const readOnly = useSettingsReadOnly();
  const searchArtist = useSonGuessrStore((state) => state.searchArtist);
  const [artistDraft, setArtistDraft] = useState("");
  const artistSearch = useIdleSearch(artistDraft, searchArtist, describeArtistError, {
    enabled: !readOnly,
  });

  if (readOnly) return <ReadOnlySongFilters values={values} />;

  const songs = values.selectedSongs ?? [];
  const chosen = new Set(values.artists.map((artist) => artist.id));
  const items = artistSearch.items;
  const status: SearchStatus | null = artistSearch.error
    ? { tone: "error", text: artistSearch.error }
    : artistSearch.loading && !items.length
      ? { tone: "busy", text: "正在搜索歌手" }
      : artistSearch.empty
        ? { tone: "info", text: "没有找到这位歌手" }
        : null;
  const toggleArtist = (artist: SongArtistFilter) =>
    edit(
      "artists",
      chosen.has(artist.id)
        ? values.artists.filter((item) => item.id !== artist.id)
        : [...values.artists, { id: artist.id, name: artist.name }]
    );

  return (
    <>
      <PlaylistFilter value={values.playlist} onChange={(value) => edit("playlist", value)} />

      <div className="grid min-w-0 gap-2">
        <span className="text-sm leading-snug">
          按歌名选曲
          <span className="text-muted-foreground">（最多 {SONG_SELECTION_LIMITS.songs} 首）</span>
        </span>
        <SongSearch
          mode="filter"
          selectedIds={songs.map((song) => song.id)}
          disabled={songs.length >= SONG_SELECTION_LIMITS.songs}
          onSelect={({ id, title, artist }) =>
            edit("selectedSongs", [
              ...songs,
              {
                id,
                title: title.slice(0, SONG_SELECTION_LIMITS.title),
                artist: artist.slice(0, SONG_SELECTION_LIMITS.artist),
              },
            ])
          }
        />
        <div className="flex min-w-0 flex-wrap gap-1.5 empty:hidden">
          <AnimatePresence initial={false}>
            {songs.map((song) => (
              <FilterChip
                key={song.id}
                icon={Disc3}
                label={[song.title, song.artist].filter(Boolean).join(" · ")}
                removeLabel={`移除歌曲 ${song.title}`}
                onRemove={() =>
                  edit(
                    "selectedSongs",
                    songs.filter((item) => item.id !== song.id)
                  )
                }
              />
            ))}
          </AnimatePresence>
        </div>
        {songs.length ? (
          <p className="text-xs text-muted-foreground">
            只从同时符合其他条件的已选歌曲中出题。其他玩家只看到选曲数量。
          </p>
        ) : null}
      </div>

      <div className="grid gap-2">
        <span className="text-sm leading-snug">
          歌手<span className="text-muted-foreground">（可多选）</span>
        </span>
        <SearchCombobox
          value={artistDraft}
          onValueChange={setArtistDraft}
          label="搜索歌手"
          placeholder="歌手名"
          maxLength={60}
          onSubmit={artistSearch.flush}
          busy={artistSearch.loading && items.length > 0}
          options={items}
          getKey={(artist) => artist.id}
          renderOption={(artist) => (
            <SearchOptionContent
              media={<ArtistAvatar artist={artist} />}
              title={artist.name}
              trailing={
                <span className="flex items-center gap-1.5">
                  <Badge variant="outline" size="xs">
                    {artist.id.startsWith("qq:") ? "QQ音乐" : "网易云"}
                  </Badge>
                  {chosen.has(artist.id) ? (
                    <span className="text-xs text-muted-foreground">已选</span>
                  ) : null}
                </span>
              }
            />
          )}
          onSelect={toggleArtist}
          listKey={artistSearch.listKey}
          status={status}
        />
        <div className="flex flex-wrap gap-1.5 empty:hidden">
          <AnimatePresence initial={false}>
            {values.artists.map((artist) => (
              <FilterChip
                key={artist.id}
                icon={Mic2}
                label={artist.name}
                removeLabel={`移除歌手 ${artist.name}`}
                onRemove={() =>
                  edit(
                    "artists",
                    values.artists.filter((item) => item.id !== artist.id)
                  )
                }
              />
            ))}
          </AnimatePresence>
        </div>
      </div>

      <PlaylistFilter
        excluded
        value={values.excludedPlaylist}
        onChange={(value) => edit("excludedPlaylist", value)}
      />

      <SettingScaleSlider
        label="热度筛选"
        value={values.minPopularity}
        stops={POPULARITY_STOPS}
        majors={POPULARITY_MAJORS}
        format={popularityValue}
        formatTick={popularityTick}
        onChange={(value) => edit("minPopularity", value)}
        description={
          !values.playlist && !values.artists.length && !songs.length
            ? "未指定歌曲、歌单和歌手时从网易云热歌榜出题。超高热度可能是近似值，按接口返回值判断。"
            : "超高热度可能是近似值，按接口返回值判断。"
        }
      />
    </>
  );
}

/** 听歌识番的自动出题筛选：年份、榜单与数量、网易云热度和歌曲类型。 */
function AnimeFilters({
  filters,
  onChange,
}: {
  filters: AnimeAutoFilters;
  onChange: (patch: Partial<AnimeAutoFilters>) => void;
}) {
  return (
    <>
      <SettingYearRange
        label="年份范围"
        optional
        start={filters.startYear}
        end={filters.endYear}
        minimum={SUBJECT_YEAR_BOUNDS.min}
        maximum={SUBJECT_YEAR_BOUNDS.max}
        onChange={(startYear, endYear) => onChange({ startYear, endYear })}
      />
      <SettingSegmented
        label="热度范围"
        value={filters.ranking ?? "all"}
        options={RANKING_OPTIONS}
        onValueChange={(ranking) => onChange({ ranking })}
      />
      <SettingStepper
        label="作品数量"
        unit="部"
        value={filters.subjectLimit ?? 50}
        minimum={SONG_SUBJECT_LIMIT_BOUNDS.min}
        maximum={SONG_SUBJECT_LIMIT_BOUNDS.max}
        step={10}
        format={(value) => `前 ${value} 部`}
        onChange={(subjectLimit) => onChange({ subjectLimit })}
      />
      <SettingScaleSlider
        label="网易云歌曲热度"
        value={filters.songMinPopularity ?? 0}
        stops={POPULARITY_STOPS}
        majors={POPULARITY_MAJORS}
        format={popularityValue}
        formatTick={popularityTick}
        onChange={(value) => onChange({ songMinPopularity: value })}
      />
      <SettingToggleChips<BangumiMusicTrackKind>
        label="歌曲类型筛选"
        options={TRACK_KIND_OPTIONS}
        selected={filters.trackKinds ?? ALL_BANGUMI_TRACK_KINDS}
        onChange={(trackKinds) => onChange({ trackKinds })}
      />
    </>
  );
}

const gameOf = (snapshot: SonGuessrRoomSnapshot) => ({
  lyricsLineCount: snapshot.settings.lyricsLineCount,
  showLyrics: snapshot.settings.showLyrics,
  maxGuessesPerRound: snapshot.settings.maxGuessesPerRound,
  guessDurationSeconds: snapshot.settings.guessDurationSeconds,
  showGuessTimer: snapshot.settings.showGuessTimer,
  bloodMode: snapshot.settings.bloodMode,
  // 旧房间的设置里没有这一项：按服务端缺省（关闭）显示。
  allowOtherVersions: snapshot.settings.allowOtherVersions === true,
});

/** 猜测设置：歌词、次数、时限、判对口径与血战。键名即协议字段，草稿原样保存。 */
export function SongGameSettings({
  snapshot,
  solo = false,
}: {
  snapshot: SonGuessrRoomSnapshot;
  solo?: boolean;
}) {
  const readOnly = useSettingsReadOnly();
  const [draft, setDraft] = useState(() => gameOf(snapshot));
  const values = readOnly ? gameOf(snapshot) : draft;
  const edit = <K extends keyof typeof draft>(key: K, value: (typeof draft)[K]) =>
    setDraft((current) => ({ ...current, [key]: value }));

  useWaitingSettingsSave({
    value: draft,
    enabled: !readOnly && snapshot.phase === "waiting",
    liveRoom: () => liveSongRoom(snapshot.roomId),
    send: async (value) => sendSongSettings(value),
    // 与题目设置分开记，各存各的；同样只在多人房间里记忆。
    remember: (payload) => {
      if (!solo) updateRoomSettingsMemory("song", (current) => ({ ...current, game: payload }));
    },
    onError: notifySongSettingsSaveFailed,
  });

  return (
    <SettingsFields>
      {/* 行数决定播放片段按几行歌词截取，与歌词显不显示无关：服务端切片始终读它，所以常驻不随开关收起。 */}
      <SettingStepper
        label="歌词行数"
        description="播放片段按这么多行歌词截取。"
        unit="行"
        value={values.lyricsLineCount}
        minimum={1}
        maximum={10}
        onChange={(value) => edit("lyricsLineCount", value)}
      />
      <SettingSwitchRow
        label="显示歌词"
        description="关闭后只播放音乐，不显示歌词提示。"
        checked={values.showLyrics}
        onCheckedChange={(value) => edit("showLyrics", value)}
      />
      <SettingStepper
        label="猜测次数"
        unit="次"
        value={values.maxGuessesPerRound}
        minimum={1}
        maximum={10}
        onChange={(value) => edit("maxGuessesPerRound", value)}
      />
      <SettingSwitchRow
        label="猜测时限"
        description="关闭后本轮不会倒计时。"
        checked={values.showGuessTimer}
        onCheckedChange={(value) => edit("showGuessTimer", value)}
      />
      <SettingReveal open={values.showGuessTimer}>
        <SettingStepper
          label="每次猜测时限"
          unit="秒"
          value={values.guessDurationSeconds}
          minimum={10}
          maximum={180}
          step={10}
          onChange={(value) => edit("guessDurationSeconds", value)}
        />
      </SettingReveal>
      {/* 判对口径只对听歌识曲有意义：听歌识番猜的是番剧，与歌曲版本无关。 */}
      <SettingReveal open={snapshot.settings.questionType === "song"}>
        <SettingSwitchRow
          label="其他版本也算对"
          description="翻唱、改编、现场与古典乐的不同演奏，只要原曲相同都判对。"
          checked={values.allowOtherVersions}
          onCheckedChange={(value) => edit("allowOtherVersions", value)}
        />
      </SettingReveal>
      {!solo ? (
        <SettingSwitchRow
          label="血战模式"
          description="首位答对获得正式玩家数分，之后每位答对者依次少 1 分。"
          checked={values.bloodMode}
          onCheckedChange={(value) => edit("bloodMode", value)}
        />
      ) : null}
    </SettingsFields>
  );
}

const roomOf = (snapshot: SonGuessrRoomSnapshot) => ({
  name: snapshot.name,
  isPrivate: snapshot.visibility === "private",
  password: "",
  allowSpectators: snapshot.allowSpectators,
  // 旧房间的设置里没有这一项：按服务端缺省（关闭）显示。
  spectatorsSeeAnswers: snapshot.settings.spectatorsSeeAnswers ?? false,
});

/** 房间设置：名称、私密与密码、旁观与旁观可见答案。非房主只看到名称、公开与否和旁观设置，看不到密码。 */
export function SongRoomSettings({ snapshot }: { snapshot: SonGuessrRoomSnapshot }) {
  const readOnly = useSettingsReadOnly();
  const [draft, setDraft] = useState(() => roomOf(snapshot));
  const values = readOnly ? roomOf(snapshot) : draft;
  const edit = <K extends keyof typeof draft>(key: K, value: (typeof draft)[K]) =>
    setDraft((current) => ({ ...current, [key]: value }));
  const editBasics = <K extends keyof RoomBasicsValues>(key: K, value: RoomBasicsValues[K]) =>
    setDraft((current) => ({ ...current, [key]: value }));

  useWaitingSettingsSave({
    value: {
      ...roomBasicsPayload(draft),
      spectatorsSeeAnswers: draft.spectatorsSeeAnswers,
    },
    // 私密房间必须有密码：还没有、也没填新的就先不保存。
    enabled:
      !readOnly && snapshot.phase === "waiting" && canSaveRoomBasics(draft, snapshot.hasPassword),
    liveRoom: () => liveSongRoom(snapshot.roomId),
    send: async (value) => sendSongSettings(value),
    // 名称与口令不进记忆，下次建房沿用的只有旁观可见答案。
    remember: (payload) =>
      updateRoomSettingsMemory("song", (current) => ({
        ...current,
        room: { spectatorsSeeAnswers: payload.spectatorsSeeAnswers },
      })),
    onError: notifySongSettingsSaveFailed,
  });

  return (
    <SettingsFields>
      <RoomBasicsFields
        values={values}
        onEdit={editBasics}
        nameMaxLength={40}
        passwordField={!readOnly}
        hasPassword={snapshot.hasPassword}
      >
        <SettingSwitchRow
          label="旁观者可见答案"
          description="局中把本题答案与全部猜测发给旁观者；关闭时旁观者看不到答案，揭晓后照常公开。"
          icon={values.spectatorsSeeAnswers ? Eye : EyeOff}
          checked={values.spectatorsSeeAnswers}
          onCheckedChange={(value) => edit("spectatorsSeeAnswers", value)}
        />
      </RoomBasicsFields>
    </SettingsFields>
  );
}

/** 收起时省略歌手和屏蔽歌单的名称，局中展开显示。两个入口都不展示选曲明细。 */
function songSourceLines(snapshot: SonGuessrRoomSnapshot, compact: boolean): string[] {
  const { playlist, artists, excludedPlaylist } = snapshot.settings.autoFilters;
  const lines: string[] = [];
  if (playlist) lines.push(`歌单 ${playlist.name ?? playlist.id}`);
  if (snapshot.selectedSongCount) lines.push(`已选 ${snapshot.selectedSongCount} 首`);
  if (artists.length) {
    if (compact) lines.push(`${artists.length} 位歌手`);
    else lines.push(...artists.map((artist) => `歌手：${artist.name}`));
  }
  if (!lines.length) lines.push(compact ? "热歌榜" : "默认热歌榜");
  if (excludedPlaylist) {
    lines.push(compact ? "已屏蔽歌单" : `屏蔽歌单 ${excludedPlaylist.name ?? excludedPlaylist.id}`);
  }
  return lines;
}

/** 出题方式与自动出题来源的摘要行。 */
function questionSummaryLines(snapshot: SonGuessrRoomSnapshot): string[] {
  const { settings } = snapshot;
  const anime = settings.animeAutoFilters ?? {};
  const automatic = settings.questionMode === "automatic";
  return [
    settings.questionType === "anime" ? "听歌识番" : "听歌识曲",
    snapshot.solo
      ? ""
      : automatic
        ? "自动出题"
        : settings.autoRotateSubmitter
          ? "手动轮流出题"
          : "手动出题",
    !automatic && settings.questionType === "song" && settings.allowCustomClip === false
      ? "随机片段"
      : "",
    ...(automatic && settings.questionType === "song" ? songSourceLines(snapshot, true) : []),
    automatic && settings.questionType === "anime"
      ? `${anime.ranking === "year" ? "年榜" : "总榜"}前 ${anime.subjectLimit ?? 50} 部`
      : "",
  ];
}

/** 歌词、次数、时限、判对口径与血战的摘要行。 */
function gameSummaryLines(settings: SonGuessrRoomSnapshot["settings"], solo: boolean): string[] {
  return [
    settings.showLyrics
      ? `${settings.lyricsLineCount} 行歌词`
      : `${settings.lyricsLineCount} 行片段，不显示歌词`,
    `${settings.maxGuessesPerRound} 次猜测`,
    settings.showGuessTimer ? `每次 ${settings.guessDurationSeconds} 秒` : "不限时",
    settings.questionType === "song" && settings.allowOtherVersions ? "其他版本也算对" : "",
    solo ? "" : settings.bloodMode ? "血战模式" : "",
  ];
}

/** 三个折叠组收起时的摘要，取自已保存的快照：房主改动防抖保存后随广播更新。 */
export function songSettingsSummary(snapshot: SonGuessrRoomSnapshot) {
  return {
    question: questionSummaryLines(snapshot),
    game: gameSummaryLines(snapshot.settings, snapshot.solo),
    room: [
      snapshot.visibility === "private" ? "私密房间" : "公开房间",
      snapshot.allowSpectators ? "允许旁观" : "不允许旁观",
      snapshot.settings.spectatorsSeeAnswers ? "旁观可见答案" : "旁观隐藏答案",
    ],
  };
}

/** 对局中顶部的自动出题筛选摘要：听歌识曲。 */
export function SongAutoFilterSummary({ snapshot }: { snapshot: SonGuessrRoomSnapshot }) {
  const filters = snapshot.settings.autoFilters;
  return (
    <FilterSummary
      icon={ListMusic}
      items={[...songSourceLines(snapshot, false), popularityText(filters.minPopularity)]}
    />
  );
}

/** 对局中顶部的自动出题筛选摘要：听歌识番。 */
export function AnimeAutoFilterSummary({ snapshot }: { snapshot: SonGuessrRoomSnapshot }) {
  const filters = snapshot.settings.animeAutoFilters ?? {};
  const kinds =
    filters.trackKinds &&
    filters.trackKinds.length > 0 &&
    filters.trackKinds.length < ALL_BANGUMI_TRACK_KINDS.length
      ? filters.trackKinds.map((kind) => BANGUMI_TRACK_KIND_LABELS[kind] ?? kind).join("、")
      : "";
  return (
    <FilterSummary
      icon={Disc3}
      items={[
        "番剧作品",
        filters.startYear || filters.endYear
          ? `${filters.startYear ?? "不限"}-${filters.endYear ?? "不限"}`
          : "",
        `${filters.ranking === "year" ? "年榜" : "总榜"}前${filters.subjectLimit ?? 50}部`,
        kinds ? `歌曲 ${kinds}` : "",
        // 与歌曲摘要同一种写法（「不限热度」「热度 1,000+」），只在前面点明是网易云的热度
        `网易云${popularityText(filters.songMinPopularity ?? 0)}`,
      ]}
    />
  );
}

function FilterSummary({ icon: Icon, items }: { icon: typeof ListMusic; items: string[] }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5 rounded-md border border-primary/40 bg-primary/5 px-3 py-2 text-xs">
      <span className="flex items-center gap-1 font-medium text-primary">
        <Icon className="h-3.5 w-3.5" aria-hidden="true" />
        自动出题筛选
      </span>
      {items.filter(Boolean).map((item) => (
        <Badge key={item} variant="outline">
          {item}
        </Badge>
      ))}
    </div>
  );
}
