import { AppError } from "../domain/Errors";
import { aesDecrypt, aesEncrypt } from "./CEEOriginalCipher";
import {
  CEE_CHAT_TEXT_LENGTH,
  createDefaultCEESettings,
  type CEECharacterView,
  type CEEPlayer,
  type CEEPlayerStatus,
  type CEEScoreDetail,
  type CEESettings,
} from "../shared/CEE";
import { STICKER_PREFIX } from "../shared/ModelValues";
import { publicBangumiImage, siteBangumiImage, type BangumiImageBases } from "./BangumiImagePaths";

export const originalObject = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new AppError("CEE_ORIGINAL_PROTOCOL", "原版服务器返回了无效数据");
  }
  return value as Record<string, unknown>;
};
export const originalArray = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
export const originalString = (value: unknown, fallback = ""): string =>
  typeof value === "string" ? value : fallback;
/**
 * 原版玩家 id 归一化。
 *
 * 上游 `updatePlayers` 里的 `id` 可能是字符串、也可能是数字；而本项目三处依赖它做身份比对
 * （`session.socket.id` 相等、`chat.playerId` 引用、踢人/转移房主的 `playerId` 参数），
 * 一律要求字符串。只用 `originalString` 会把数字 id 静默变成空串，造成「玩家永远匹配不上、
 * 加入房间的确认事件永不命中」这类难查的失败，所以这里显式把数字也转成字符串。
 */
export const originalId = (value: unknown): string =>
  typeof value === "string"
    ? value
    : typeof value === "number" && Number.isFinite(value)
      ? String(value)
      : "";
export const originalNumber = (value: unknown, fallback = 0): number => {
  const number =
    typeof value === "number"
      ? value
      : typeof value === "string" && value.trim()
        ? Number(value)
        : NaN;
  return Number.isFinite(number) ? number : fallback;
};
export const originalStrings = (value: unknown): string[] =>
  originalArray(value).filter((item): item is string => typeof item === "string");

export function decodeOriginalCharacter(
  value: unknown,
  secret: string,
  images?: BangumiImageBases
): CEECharacterView {
  let decoded = value;
  if (typeof value === "string") {
    try {
      decoded = JSON.parse(aesDecrypt(value, secret));
    } catch {
      throw new AppError("CEE_ORIGINAL_CIPHER", "无法读取原版题目，请检查服务端兼容配置");
    }
  }
  return originalCharacter(decoded, images);
}

export function originalCharacter(value: unknown, images?: BangumiImageBases): CEECharacterView {
  const raw = originalObject(value);
  const id = originalNumber(raw.id);
  if (!Number.isInteger(id) || id <= 0)
    throw new AppError("CEE_ORIGINAL_PROTOCOL", "原版角色编号无效");
  const names = originalStrings(raw.appearances);
  const namesCn = originalStrings(raw.appearancesCn);
  const ids = originalArray(raw.appearanceIds);
  const comparisonNames = new Map(
    originalArray(raw.comparisonAppearances).map((value) => {
      const item = originalObject(value);
      return [
        originalNumber(item.id),
        { name: originalString(item.name), nameCn: originalString(item.nameCn) },
      ];
    })
  );
  const subjectTags = originalArray(raw.rawTags).flatMap((entry) =>
    Array.isArray(entry) && typeof entry[0] === "string" ? [entry[0]] : []
  );
  const voiceActors = originalStrings(raw.animeVAs);
  const metaTags = originalStrings(raw.metaTags);
  const characterTags = Array.isArray(raw.characterTags)
    ? originalStrings(raw.characterTags)
    : metaTags.filter((tag) => !subjectTags.includes(tag) && !voiceActors.includes(tag));
  return {
    id,
    name: originalString(raw.name),
    nameCn: originalString(raw.nameCn),
    imageUrl: siteBangumiImage(originalString(raw.image), images) || undefined,
    gender: raw.gender === "male" || raw.gender === "female" ? raw.gender : "?",
    popularity: originalNumber(raw.popularity),
    summary: originalString(raw.summary),
    appearances: names.map((name, index) => ({
      id: originalNumber(ids[index]),
      name,
      nameCn: namesCn[index] || name,
      year: -1,
      rating: -1,
      ratingCount: 0,
    })),
    comparisonAppearances: Array.from(
      { length: Math.max(names.length, ids.length) },
      (_, index) => {
        const id = originalNumber(ids[index]);
        const extra = comparisonNames.get(id);
        const name = names[index] || extra?.name || "";
        return { id, name, nameCn: namesCn[index] || extra?.nameCn || name };
      }
    ),
    extraTags: originalArray(raw.extraTags).map((value) => {
      const section = originalObject(value);
      return { section: originalString(section.section), tags: originalStrings(section.tags) };
    }),
    highestRating: originalNumber(raw.highestRating, -1),
    earliestAppearance: originalNumber(raw.earliestAppearance, -1),
    latestAppearance: originalNumber(raw.latestAppearance, -1),
    subjectTags,
    characterTags,
    voiceActors,
    metaTags,
  };
}

/** 发给原版的角色图：站内图床地址到了原版网页是坏链，必须换成公开地址。 */
export interface OriginalCharacterImages {
  images?: BangumiImageBases;
  /** 方格图：原版公布答案时显示它，猜测只用大图、不必带。 */
  grid?: string;
}

export function toOriginalCharacter(
  character: CEECharacterView,
  { images, grid }: OriginalCharacterImages = {}
): Record<string, unknown> {
  const publicImage = (url: string | undefined) => url && publicBangumiImage(url, images);
  return {
    id: character.id,
    name: character.name,
    nameCn: character.nameCn,
    gender: character.gender,
    image: publicImage(character.imageUrl),
    imageGrid: publicImage(grid),
    summary: character.summary,
    popularity: character.popularity,
    appearances: character.appearances.map((item) => item.name),
    appearancesCn: character.appearances.map((item) => item.nameCn),
    appearanceIds: character.comparisonAppearances.map((item) => item.id),
    highestRating: character.highestRating,
    comparisonAppearances: character.comparisonAppearances,
    extraTags: character.extraTags,
    earliestAppearance: character.earliestAppearance,
    latestAppearance: character.latestAppearance,
    rawTags: character.subjectTags.map((tag) => [tag, 1]),
    characterTags: character.characterTags,
    animeVAs: character.voiceActors,
    metaTags: character.metaTags,
  };
}

export const encodeOriginalCharacter = (
  character: CEECharacterView,
  secret: string,
  images?: OriginalCharacterImages
): string => aesEncrypt(JSON.stringify(toOriginalCharacter(character, images)), secret);

/** 原版网页的留言框最多写这么多字，玩家列表也按这个长度排。 */
const ORIGINAL_MESSAGE_LENGTH = 15;
const graphemes = new Intl.Segmenter("zh", { granularity: "grapheme" });

/** 聊天写成原版玩家名后面的那句留言：表情只写名字，换行并成空格，太长的截断加省略号。 */
export function toOriginalMessage(text: string, sticker?: string | null): string {
  if (text.startsWith(STICKER_PREFIX)) return `[${sticker || "表情"}]`;
  const characters = Array.from(
    graphemes.segment(text.replace(/\s+/g, " ")),
    (item) => item.segment
  );
  return characters.length > ORIGINAL_MESSAGE_LENGTH
    ? `${characters.slice(0, ORIGINAL_MESSAGE_LENGTH).join("")}...`
    : characters.join("");
}

/**
 * 上游设置转为本地设置。出题方式只在本服务端记录（原版协议没有这一项），
 * 每次收到上游设置都沿用会话里已有的取值，不被默认值冲掉。
 */
export function originalSettings(
  value: unknown,
  answerMode: CEESettings["answerMode"] = "random"
): CEESettings {
  const raw = originalObject(value);
  const defaults = createDefaultCEESettings();
  const result = { ...defaults, answerMode };
  const numericKeys = [
    "startYear",
    "endYear",
    "topNSubjects",
    "characterNum",
    "maxAttempts",
    "timeLimit",
    "subjectTagNum",
    "characterTagNum",
    "useImageHint",
  ] as const;
  for (const key of numericKeys)
    result[key] =
      raw[key] === null && key === "timeLimit" ? 0 : originalNumber(raw[key], defaults[key]);
  const flags = [
    "useSubjectPerYear",
    "useIndex",
    "mainCharacterOnly",
    "subjectSearch",
    "globalPick",
    "tagBan",
    "syncMode",
    "nonstopMode",
  ] as const;
  for (const key of flags) if (typeof raw[key] === "boolean") result[key] = raw[key];
  result.metaTags = Array.isArray(raw.metaTags) ? originalStrings(raw.metaTags) : defaults.metaTags;
  result.indexId = originalNumber(raw.indexId) || null;
  result.addedSubjects = originalArray(raw.addedSubjects)
    .map((item) =>
      originalNumber(typeof item === "object" && item ? originalObject(item).id : item)
    )
    .filter((id) => id > 0);
  result.useHints = originalArray(raw.useHints).map((value) => Math.max(0, originalNumber(value)));
  return result;
}

/** 本地设置转为上游格式；出题方式与比赛线索是本服务端的扩展，不发给原版服务器。常见标签本地固定开启，上游照常收到 `true`。 */
export const toOriginalSettings = ({
  answerMode: _answerMode,
  competitionClues: _competitionClues,
  ...settings
}: CEESettings): Record<string, unknown> => ({
  ...settings,
  commonTags: true,
  timeLimit: settings.timeLimit || null,
  addedSubjects: settings.addedSubjects.map((id) => ({ id })),
});

export interface CEEOriginalPlayer extends CEEPlayer {
  isHost: boolean;
  isSetter: boolean;
  temporaryObserver: boolean;
  /** 他在原版写在自己名字后面的留言。 */
  note: string;
}

/** 上游标记串与旁观身份推出的本局状态；判定顺序即上游口径：结果标记优先，其次身份，最后按阶段。 */
function originalPlayerStatus(
  marks: string,
  role: {
    team: number | null;
    temporaryObserver: boolean;
    isSetter: boolean;
    phase: string;
  }
): CEEPlayerStatus {
  if (marks.includes("🏆")) return "teamWon";
  if (/[✌👑]/u.test(marks)) return "solved";
  if (marks.includes("💀")) return "exhausted";
  if (marks.includes("🏳")) return "surrendered";
  if (role.team === 0 || role.temporaryObserver || role.isSetter) return "observing";
  return role.phase === "guessing" ? "playing" : "waiting";
}
/** 单个上游玩家记录转为增强版玩家视图；队伍 0 在上游是「旁观」哨兵，落到本地为无队伍 spectator。 */
function toCEEOriginalPlayer(value: unknown, phase: string, syncRound: number): CEEOriginalPlayer {
  const raw = originalObject(value);
  const marks = originalString(raw.guesses);
  const temporaryObserver = raw._tempObserver === true;
  const team =
    raw.team === null || raw.team === undefined || raw.team === ""
      ? null
      : originalNumber(raw.team);
  const isSetter = raw.isAnswerSetter === true;
  const isSpectatorTeam = team === 0;
  return {
    id: originalId(raw.id),
    name: originalString(raw.username),
    online: raw.disconnected !== true,
    ready: raw.ready === true,
    team: isSpectatorTeam ? null : team,
    membership: isSpectatorTeam ? "spectator" : "active",
    score: originalNumber(raw.score),
    status: originalPlayerStatus(marks, { team, temporaryObserver, isSetter, phase }),
    attempts: (marks.match(/(?:⏱️?|💡|✔|❌)/gu) || []).length,
    marks,
    syncCompleted: originalNumber(raw.syncCompletedRound) === syncRound,
    isHost: raw.isHost === true,
    isSetter,
    temporaryObserver,
    note: originalString(raw.message).slice(0, CEE_CHAT_TEXT_LENGTH).trim(),
  };
}

export function originalPlayers(
  value: unknown,
  phase: string,
  syncRound: number
): CEEOriginalPlayer[] {
  return originalArray(value).map((value) => toCEEOriginalPlayer(value, phase, syncRound));
}

export function originalScores(value: unknown, players: CEEOriginalPlayer[]): CEEScoreDetail[] {
  return originalArray(value).flatMap((value) => {
    const raw = originalObject(value);
    if (raw.type === "team") return originalScores(raw.members, players);
    const breakdown = raw.breakdown ? originalObject(raw.breakdown) : {};
    const name = originalString(raw.username);
    return [
      {
        playerId:
          originalString(raw.id) || players.find((player) => player.name === name)?.id || "",
        playerName: name,
        score: originalNumber(raw.score),
        base: originalNumber(breakdown.base),
        firstGuess: originalNumber(breakdown.bigWin),
        quickGuess: originalNumber(breakdown.quickGuess),
        partial: originalNumber(breakdown.partial),
        setter: raw.type === "setter" ? originalNumber(raw.score) : 0,
        reason: originalString(raw.reason),
        ...(breakdown.rank === undefined ? {} : { rank: originalNumber(breakdown.rank) }),
      },
    ];
  });
}
