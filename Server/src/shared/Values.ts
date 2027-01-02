// ==================== 客户端运行时值的唯一入口 ====================
// 客户端只能从这里引入共享运行时代码：本文件及其引用的模块不得直接或间接加载
// `@sinclair/typebox` 或任何会构造 schema 的模块，否则校验库会整体打进浏览器包。
// 类型仍从 `@bakagame/shared` 走 `import type`，编译时会被擦除。
//
// 已经不含 schema 的既有模块（Account / Badges / ChatWindow / Protocol / Status）
// 直接在此列出；其余值从对应的纯值模块取。

export {
  ACCOUNT_NAME_CHANGE_COOLDOWN_MS,
  ACCOUNT_NAME_MAX_LENGTH,
  AUTH_BASE_PATH,
  FEEDBACK_CONTENT_MAX_LENGTH,
  FEEDBACK_REPLY_MAX_LENGTH,
  FEEDBACK_TITLE_MAX_LENGTH,
  LOGIN_CODE_LENGTH,
  LOGIN_CODE_PATTERN,
  LOGIN_CODE_TTL_SECONDS,
  normalizeAccountName,
  PREFERENCES_MAX_BYTES,
  QQ_NUMBER_PATTERN,
  qlogoUrlOf,
  qqEmailOf,
} from "./Account";
export { PAGE_REATTACH_GRACE_MS, SITE_PAGE_ACTIONS, isAgentPagePath } from "./AgentPages";
export { BADGE_LABELS, MANUAL_BADGE_KINDS, badgeDescriptionOf, badgeLabelOf } from "./Badges";
export { BANGUMI_MAINTENANCE_LABELS } from "./BangumiMirrorValues";
export { ceeGuessResultLabel } from "./CEEGuessResult";
export { createDefaultCEESettings } from "./CEEDefaults";
export { isRecord } from "./Json";
export {
  CEE_RANKED_ATTEMPTS,
  CEE_RANKED_GAME_MS,
  CEE_RANKED_OVERTIME_ATTEMPTS,
  CEE_RANKED_PLACEMENT_SERIES,
  CEE_RANKED_SERIES_GAMES,
  ceeRankedTier,
} from "./CEERankedValues";
export { CEE_RANKED_SEASONS } from "./CEERankedSeasons";
export {
  ceeTournamentCutsOf,
  ceeTournamentDrawOrder,
  ceeTournamentDrawRounds,
  ceeTournamentStageSize,
  ceeTournamentUntilOptions,
  hasCEETournamentDuels,
  hasCEETournamentThirdPlace,
  isCEETournamentBracket,
  planCEETournament,
  planCEETournamentSwiss,
  shareCEETournament,
  ceeTournamentLineageOf,
} from "./CEETournamentPlan";
export {
  CEE_TOURNAMENT_BET_METRICS,
  CEE_TOURNAMENT_METRICS,
  CEE_TOURNAMENT_RATING_11_VERSION,
  CEE_TOURNAMENT_RATING_11_WEIGHTS,
  CEE_TOURNAMENT_RATING_GOOD,
  CEE_TOURNAMENT_RATING_POOR,
  CEE_TOURNAMENT_RATING_SMOOTHING,
  CEE_TOURNAMENT_RATING_WEIGHTS,
  ceeTournamentMetricOf,
  rateCEETournament,
  scoreCEETournament11,
  ceeTournamentQuestionFloor,
  isCEETournamentAverageMetric,
  sumCEETournamentStats,
  totalCEETournamentStats,
  packCEETournamentLines,
  unpackCEETournamentLines,
} from "./CEETournamentStats";
export { CEE_TOURNAMENT_EVP_PICKED, pickCEETournamentStars } from "./CEETournamentStars";
export {
  CEE_TOURNAMENT_CLUES,
  CEE_TOURNAMENT_FORMATS,
  CEE_TOURNAMENT_ID,
  CEE_TOURNAMENT_LIMITS,
  CEE_TOURNAMENT_COINS,
  CEE_TOURNAMENT_PURSE,
  ceeTournamentCoinTiers,
  CEE_TOURNAMENT_REGISTRATION_MODES,
  CEE_TOURNAMENT_SCORING,
  CEE_TOURNAMENT_STAFF,
  CEE_TOURNAMENT_STAR_LIMITS,
  CEE_TOURNAMENT_VISIBILITIES,
  ceeTournamentBetLimitReason,
  ceeTournamentCombinationKey,
  ceeTournamentCombinationPayout,
  ceeTournamentPayout,
} from "./CEETournamentValues";
export { CLIENT_CHAT_WINDOW, mergeChatWindow } from "./ChatWindow";
export { CLIENT_UA_UNKNOWN, parseClientUserAgent } from "./ClientUserAgent";
export { GAME_ROUTES, gameOfPath, roomIdOfPath } from "./GameRoutes";
export { clamp } from "./NumberBounds";
export {
  isValidRoomId,
  isPermanentRoomError,
  protocolErrorCode,
  ROOM_ID_TEST_MODE,
  STICKER_PREFIX,
} from "./ModelValues";
export { GAME_IDS, SERVER_SHUTDOWN_MESSAGE } from "./Protocol";
export { RUNTIME_SETTING_COPY } from "./RuntimeSettingValues";
export { SITE_PAGE_ENTRIES } from "./SitePages";
export { SENTRY_TUNNEL_PATH, canRetrySentryEvent, waitForSentryRetry } from "./Telemetry";
export {
  CEE_SETTING_BOUNDS,
  SONG_PLAYLIST_LIMIT,
  SONG_SUBJECT_LIMIT_BOUNDS,
  SONG_TEAM_BOUNDS,
  SUBJECT_YEAR_BOUNDS,
} from "./SettingBounds";
export {
  ALL_BANGUMI_TRACK_KINDS,
  BANGUMI_TRACK_KIND_LABELS,
  refineTrackKindByText,
  LYRIC_CLIP_TAIL_MS,
  SONG_CLIP_MIN_MS,
  SONG_QUESTION_TYPE_LABELS,
  SONG_ATTEMPT_LABELS,
  hasMusicAccount,
  isSongAudioQualityPreference,
  songAudioCandidates,
  isLyricLineInClip,
  lyricLeadMs,
  lyricSungEnd,
} from "./SonGuessrValues";
export { OPEN_SITE_FEATURES, SITE_FEATURE_KEYS, parseSiteFeatures } from "./SiteFeatures";
export { NETWORK_ROUTES, parseNetworkRoutes } from "./NetworkRoutes";
export {
  PUBLIC_STATUS_COMPONENT_IDS,
  PUBLIC_STATUS_GROUPS,
  PUBLIC_STATUS_HISTORY_DAYS,
  PUBLIC_STATUS_REALTIME_WINDOW_MS,
  PUBLIC_STATUS_SAMPLE_INTERVAL_MS,
} from "./Status";
export { FAKER_DESCRIPTION_MAX_UNITS, clampUnits, textUnits } from "./TextUnits";
export {
  SITE_SESSION_ALIVE_COMMAND,
  SITE_SESSION_ATTACH_COMMAND,
  SITE_SESSION_CLAIM_COMMAND,
  SITE_SESSION_PROBE_EVENT,
  SITE_SESSION_ROUTE_COMMAND,
} from "./TabSessionValues";
export {
  ABSTAIN_TARGET_ID,
  FAKER_ROLE_LABELS,
  FAKER_WINNER_LABELS,
  FAKER_REMOVAL_REASON_TEXT,
} from "./WhoIsFakerValues";
export { applyStatePatch, consumeStateSync } from "./StateSync";
export { SEAT_END_EVENTS } from "./Protocol";
