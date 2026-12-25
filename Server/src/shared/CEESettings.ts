// ==================== CEE 房间设置契约 ====================
// 增强房、原版房与锦标赛共用同一份设置 schema。单独成文件：赛事契约也要用它的运行时值，
// 留在 CEE.ts 里会与命令表成环。默认值住在 CEEDefaults.ts：客户端取值时不带上 TypeBox。
import { Type as t, type Static } from "@sinclair/typebox";
import { Value } from "@sinclair/typebox/value";
import { CEE_SETTING_BOUNDS, SUBJECT_YEAR_BOUNDS } from "./SettingBounds";

const strict = { additionalProperties: false } as const;
const integer = (minimum: number, maximum: number) => t.Integer({ minimum, maximum });
const bounded = (bounds: { min: number; max: number }) => integer(bounds.min, bounds.max);
/** 比赛线索的四个比较项：各自独立，没放行的一项不下发给任何人。 */
const CEECompetitionCluesSchema = t.Object(
  { gender: t.Boolean(), year: t.Boolean(), rating: t.Boolean(), popularity: t.Boolean() },
  strict
);
export type CEECompetitionClues = Static<typeof CEECompetitionCluesSchema>;
export const CEESettingsSchema = t.Object(
  {
    startYear: bounded(SUBJECT_YEAR_BOUNDS),
    endYear: bounded(SUBJECT_YEAR_BOUNDS),
    topNSubjects: bounded(CEE_SETTING_BOUNDS.topNSubjects),
    useSubjectPerYear: t.Boolean(),
    metaTags: t.Array(t.String({ maxLength: 40 }), { maxItems: 3 }),
    useIndex: t.Boolean(),
    indexId: t.Union([integer(1, 2147483647), t.Null()]),
    addedSubjects: t.Array(integer(1, 2147483647), { maxItems: 500 }),
    mainCharacterOnly: t.Boolean(),
    characterNum: bounded(CEE_SETTING_BOUNDS.characterNum),
    maxAttempts: integer(1, 100),
    timeLimit: integer(0, 120),
    subjectSearch: t.Boolean(),
    subjectTagNum: integer(0, 10),
    characterTagNum: integer(0, 10),
    useHints: t.Array(integer(0, 100), { maxItems: 3 }),
    useImageHint: integer(0, 100),
    globalPick: t.Boolean(),
    tagBan: t.Boolean(),
    syncMode: t.Boolean(),
    nonstopMode: t.Boolean(),
    /** 出题方式：`random` 开始即随机抽题；`manual` 开始后进入选出题人阶段，由房主指定出题人。 */
    answerMode: t.Union([t.Literal("random"), t.Literal("manual")]),
    /**
     * 反作弊房开关。它晚于设置格式加入，而 schema 是 strict：写成必填会让旧客户端发来的
     * 设置整包被判非法，所以只能 optional。缺省即关闭，不开关的房间与以往完全一致。
     */
    bakaAntiCheat: t.Optional(t.Boolean()),
    /** 是否允许 Agent（MCP）加入；缺省 false，旧客户端不传即为关闭。 */
    allowAgents: t.Optional(t.Boolean()),
    /**
     * 旁观者（含中途加入、本局不参与的人）局中能否看到答案与全场猜测；缺省关闭。
     * 旁观与中途加入都零门槛可得，与玩家是同一个人的小号一旦能看答案，猜题就失去意义；
     * 揭晓后答案随结算公开，这个开关只管局中。晚于设置格式加入，所以只能 optional。
     */
    spectatorsSeeAnswers: t.Optional(t.Boolean()),
    /**
     * 比赛线索，只在增强房生效：有这一项时每次猜测只下发放行的比较项，共同作品、标签与图文提示都不给。
     * 关闭就是没有这一项，不另设取值：它晚于设置格式加入，写着「关」的设置整份交给还不认识它的一端
     * （更新期间的旧服务端、没刷新的旧网页）会被判非法。
     */
    competitionClues: t.Optional(CEECompetitionCluesSchema),
  },
  strict
);
export type CEESettings = Static<typeof CEESettingsSchema>;
export type CEEAnswerMode = CEESettings["answerMode"];
/**
 * 导入设置文件。出题方式与几个开关都晚于文件格式加入，旧文件缺这些项时分别按随机出题、
 * 关闭补齐；「显示常见标签」已固定开启，旧文件里的 `commonTags` 直接丢弃。
 * 依赖 schema 校验，客户端只能动态加载本函数，不经 `@bakagame/shared/values`。
 */
export function parseCEESettings(value: unknown): CEESettings {
  let filled = value;
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const { commonTags: _commonTags, ...rest } = value as Record<string, unknown>;
    const normalized: Record<string, unknown> = { ...rest };
    if (!("answerMode" in normalized)) normalized.answerMode = "random";
    if (!("bakaAntiCheat" in normalized)) normalized.bakaAntiCheat = false;
    if (!("allowAgents" in normalized)) normalized.allowAgents = false;
    if (!("spectatorsSeeAnswers" in normalized)) normalized.spectatorsSeeAnswers = false;
    filled = normalized;
  }
  if (!Value.Check(CEESettingsSchema, filled)) throw new Error("设置文件格式不正确");
  return filled;
}
