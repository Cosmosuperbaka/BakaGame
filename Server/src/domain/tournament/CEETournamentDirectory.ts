// ==================== 赛事：信息、规则与赛制 ====================
// 每个函数收一份记录、给出改好的新记录；不合规就抛业务错误，原记录不动。谁能做由应用层先判。
import { isDeepStrictEqual } from "node:util";
import { createDefaultCEESettings } from "../../shared/CEEDefaults";
import {
  CEE_TOURNAMENT_CLUES,
  CEE_TOURNAMENT_FLOW,
  CEE_TOURNAMENT_LIMITS,
  CEE_TOURNAMENT_SCORING,
  planCEETournament,
  type CEETournamentInfo,
  type CEETournamentMatchRules,
  type CEETournamentRuleOverrides,
  type CEETournamentStage,
} from "../../shared/CEETournament";
import { validateCEESettings } from "../CEERules";
import {
  ceeTournamentLockedStages,
  isCEETournamentPlayer,
  type CEETournamentRecord,
} from "./CEETournamentRecord";
import { AppError } from "../Errors";
import { normalizeWord } from "../Rules";

// ---------- 规整输入 ----------

/** 只挑字形、不带内容的变体选择符：表情后面常带着它，去掉之后看上去还是同一个名字。 */
const GLYPH_VARIANTS = /\p{Variation_Selector}/gu;
/** 零宽字符、韩文填充符、盲文空格这类字符：看着什么都没有，却能让两个名字「不一样」。 */
const INVISIBLE = /[\p{C}\p{Default_Ignorable_Code_Point}\u2800]/gu;

/**
 * 标题、说明这类短文字：标点照写的留着，全角的括号与冒号不换成半角。规整会让个别字符变长（「㍿」成了四个字），
 * 所以长度在这之后再量一次：超长的记录存不进库。
 */
export function cleanCEETournamentText(value: string, what: string, maximum: number): string {
  const text = normalizeWord(value.normalize("NFC").replace(GLYPH_VARIANTS, ""));
  if (!text || text.search(INVISIBLE) >= 0)
    throw new AppError("INVALID_NAME", `${what}不能为空，也不能含有看不见的字符`);
  if (text.length > maximum)
    throw new AppError("INVALID_NAME", `${what}太长，最多 ${maximum} 个字`);
  return text;
}
/** 人名与队名再统一成同一种写法：换成全角半角不能用来冒充别人。 */
export const cleanCEETournamentName = (value: string, what: string, maximum: number): string =>
  cleanCEETournamentText(value.normalize("NFKC"), what, maximum);
/** 创建者在名单上的名字先用账号昵称：看不见的字符去掉、太长的截短，什么都不剩才写「主办方」。 */
export function ceeTournamentOwnerLabel(nickname: string | null): string {
  let label = "";
  for (const char of normalizeWord((nickname ?? "").normalize("NFKC").replace(INVISIBLE, ""))) {
    if (label.length + char.length > CEE_TOURNAMENT_LIMITS.labelLength) break;
    label += char;
  }
  return label.trim() || "主办方";
}
function cleanInfo(info: CEETournamentInfo): CEETournamentInfo {
  const { startAt, endAt, registration } = info;
  if (startAt >= endAt) throw new AppError("INVALID_TIME", "结束时间要晚于开始时间");
  const until = registration.mode === "closed" ? null : registration.until;
  if (until !== null && until > endAt)
    throw new AppError("INVALID_TIME", "报名截止不能晚于赛事结束");
  return {
    ...info,
    title: cleanCEETournamentText(info.title, "赛事标题", CEE_TOURNAMENT_LIMITS.titleLength),
    notice: info.notice.replace(/\r\n?/g, "\n").trim(),
    registration: { ...registration, until },
  };
}

/**
 * 整份规则或只写了几段的覆盖都走这里。赛事里固定下来的房间开关：对手的猜测是保密的，
 * 全局 BP 与标签 BP 会把它泄露出去；每一方都要答完自己的次数，所以固定为血战；
 * 提示与线索由赛事规则另行规定。
 */
export function cleanCEETournamentRules<T extends CEETournamentRuleOverrides>(rules: T): T {
  if (rules.scoring && rules.scoring.exactPoints < rules.scoring.franchisePoints)
    throw new AppError("INVALID_SETTINGS", "猜中答案的分不能低于猜到同系列的分");
  if (!rules.settings) return rules;
  const { competitionClues: _roomOnly, ...chosen } = rules.settings;
  const settings: CEETournamentMatchRules["settings"] = {
    ...chosen,
    nonstopMode: true,
    globalPick: false,
    tagBan: false,
    answerMode: "random",
    useHints: [],
    useImageHint: 0,
    bakaAntiCheat: false,
    allowAgents: false,
    spectatorsSeeAnswers: false,
  };
  validateCEESettings(settings);
  return { ...rules, settings };
}

// ---------- 建赛与整表改动 ----------

/** 建赛的人自动进名单、带上裁判与导播身份：一个人办赛不用再安排别人。 */
export const createCEETournamentRecord = (input: {
  id: string;
  ownerAccountId: string;
  /** 创建者的账号昵称；查不到为 null。 */
  ownerName: string | null;
  official: boolean;
  info: CEETournamentInfo;
  now: number;
  createId: () => string;
}): CEETournamentRecord => ({
  id: input.id,
  revision: 1,
  createdAt: input.now,
  ownerAccountId: input.ownerAccountId,
  official: input.official,
  info: cleanInfo(input.info),
  rules: cleanCEETournamentRules<CEETournamentMatchRules>({
    scoring: CEE_TOURNAMENT_SCORING,
    clues: [...CEE_TOURNAMENT_CLUES],
    settings: createDefaultCEESettings(new Date(input.now).getFullYear()),
    flow: CEE_TOURNAMENT_FLOW,
  }),
  teams: [],
  members: [
    {
      id: input.createId(),
      accountId: input.ownerAccountId,
      qqNumber: null,
      label: ceeTournamentOwnerLabel(input.ownerName),
      staff: ["referee", "director"],
      player: "none",
      teamId: null,
      teamWish: null,
    },
  ],
  invites: [],
  stages: [],
  draws: [],
  matches: [],
  predictions: [],
  chronicle: null,
});

/**
 * 整表替换：先核对版本再改。版本只随这类改动增加——报名与对局一直在变，
 * 不能让主办方填到一半的表单因为有人报名就作废。
 */
export function replaceCEETournament(
  record: CEETournamentRecord,
  revision: number,
  patch: Partial<CEETournamentRecord>
): CEETournamentRecord {
  if (record.revision !== revision)
    throw new AppError("TOURNAMENT_CHANGED", "这部分内容刚在别处改过，请核对后重新保存");
  return { ...record, ...patch, revision: revision + 1 };
}
export function changeCEETournamentInfo(
  record: CEETournamentRecord,
  revision: number,
  info: CEETournamentInfo
): CEETournamentRecord {
  const { startAt, endAt } = record.info;
  const dated = info.startAt !== startAt || info.endAt !== endAt;
  // 往届记录里只知道年份的，改过时间就是把日子补上了。
  const chronicle: CEETournamentRecord["chronicle"] =
    record.chronicle && dated ? { ...record.chronicle, precision: "day" } : record.chronicle;
  return replaceCEETournament(record, revision, { info: cleanInfo(info), chronicle });
}
/** 官方赛事由站点管理员认定，与主办方自己改的内容无关，不动版本号。 */
export const markCEETournamentOfficial = (
  record: CEETournamentRecord,
  official: boolean
): CEETournamentRecord => (record.official === official ? record : { ...record, official });
export const changeCEETournamentRules = (
  record: CEETournamentRecord,
  revision: number,
  rules: CEETournamentMatchRules
): CEETournamentRecord =>
  replaceCEETournament(record, revision, { rules: cleanCEETournamentRules(rules) });

// ---------- 赛制 ----------

/** 决定场次编号与对阵的几项；上了锁的阶段只有这几项不能改。 */
const shapeOf = ({ unit, format, entries, pairing }: CEETournamentStage) => ({
  unit,
  format,
  entries,
  pairing,
});

function requireSeeds(record: CEETournamentRecord, stage: CEETournamentStage): void {
  const known = new Set(
    stage.unit === "team"
      ? record.teams.map((team) => team.id)
      : record.members.filter(isCEETournamentPlayer).map((member) => member.id)
  );
  const seeds = stage.entries.flatMap((entry) => (entry.kind === "seeds" ? entry.entrantIds : []));
  if (seeds.some((entrantId) => !known.has(entrantId)))
    throw new AppError(
      "ENTRANT_NOT_FOUND",
      `「${stage.name}」的种子里有已经不在的参赛方，请重新排`
    );
}

/** 换上整张赛制图。已经排过对局或抽过签的阶段连同上游都上了锁，其余阶段随便增删改。 */
export function changeCEETournamentStages(
  record: CEETournamentRecord,
  revision: number,
  stages: readonly CEETournamentStage[]
): CEETournamentRecord {
  const cleaned = stages.map((stage) => ({
    ...stage,
    name: cleanCEETournamentText(stage.name, "阶段名", CEE_TOURNAMENT_LIMITS.stageNameLength),
    rules: cleanCEETournamentRules(stage.rules),
  }));
  const kept = new Set(
    record.stages.flatMap((current) => {
      const next = cleaned.find((stage) => stage.id === current.id);
      return next && isDeepStrictEqual(shapeOf(next), shapeOf(current)) ? [current.id] : [];
    })
  );
  const locked = ceeTournamentLockedStages(record);
  const broken = record.stages.find((stage) => locked.has(stage.id) && !kept.has(stage.id));
  if (broken)
    throw new AppError(
      "TOURNAMENT_SCHEDULE_LOCKED",
      `「${broken.name}」已经排过对局或抽过签，只能改名字和规则`
    );
  for (const stage of cleaned) requireSeeds(record, stage);
  const [problem] = planCEETournament(cleaned).problems;
  if (problem) {
    const stage = cleaned.find((entry) => entry.id === problem.stageId);
    throw new AppError(
      "INVALID_STAGES",
      stage ? `「${stage.name}」：${problem.message}` : problem.message
    );
  }
  return replaceCEETournament(record, revision, {
    stages: cleaned,
    // 打法变了的阶段，原来约好的抽签轮次不一定还在。
    draws: record.draws.filter((draw) => kept.has(draw.stageId)),
    matches: record.matches.map((match) => {
      const { contest } = match.draft;
      return contest.mode === "exhibition" && cleaned.every((stage) => stage.id !== contest.stageId)
        ? { ...match, draft: { ...match.draft, contest: { ...contest, stageId: null } } }
        : match;
    }),
  });
}
