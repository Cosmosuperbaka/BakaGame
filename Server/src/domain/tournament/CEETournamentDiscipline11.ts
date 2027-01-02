import { compareCEENumericClue } from "../CEERules";
import type { CEETournamentQuestion11 } from "./CEETournamentRating11";

type Guess = CEETournamentQuestion11["guesses"][number];
type Numeric = Parameters<typeof compareCEENumericClue>[0];
const numeric: readonly Numeric[] = [
  "earliestAppearance",
  "latestAppearance",
  "appearancesCount",
  "rating",
  "popularity",
];

/** 服务器收手时间晚于选角。留出读线索的时间，同步模式还须等到下一轮。 */
export function canUseCEETournamentClue11(
  question: CEETournamentQuestion11,
  earlier: Guess,
  later: Guess,
  purpose: "setup" | "discipline"
) {
  if (
    earlier.entrantId !== later.entrantId ||
    (purpose === "discipline" && earlier.playerId === later.playerId)
  )
    return false;
  if (question.syncMode) {
    if (earlier.syncRound === undefined || later.syncRound === undefined)
      return (
        purpose === "setup" && earlier.createdAt === undefined && later.createdAt === undefined
      );
    if (earlier.syncRound >= later.syncRound) return false;
  }
  if (earlier.createdAt === undefined || later.createdAt === undefined)
    return purpose === "setup" && earlier.createdAt === undefined && later.createdAt === undefined;
  return later.createdAt - earlier.createdAt >= (purpose === "discipline" ? 5000 : 1500);
}

/** 只认明确的窄范围和明显越界，略过取整误差与贴近边界的合理试探。 */
function farOutside(field: Numeric, previous: number, candidate: number, comparison: string) {
  const expected = compareCEENumericClue(field, previous, candidate).comparison;
  if (expected !== "++" && expected !== "--") return false;
  if (comparison === "=" || expected[0] !== comparison) return true;
  const midpoint = (previous + candidate) / 2;
  return compareCEENumericClue(field, previous, midpoint).comparison === expected;
}

function compareWithTeammate(
  earlier: NonNullable<Guess["feedback"]>,
  candidate: NonNullable<Guess["feedback"]>,
  available: Set<string>,
  evidence: Set<string>
) {
  const { value, comparison } = earlier.gender;
  const gender = candidate.gender;
  if (
    (comparison === "yes" || comparison === "no") &&
    (gender.comparison === "yes" || gender.comparison === "no") &&
    (value === "male" || value === "female") &&
    (gender.value === "male" || gender.value === "female")
  ) {
    available.add("gender");
    if ((value === gender.value) !== (comparison === "yes")) evidence.add("gender");
  }
  for (const field of numeric) {
    const before = earlier[field];
    const now = candidate[field];
    if (
      !["=", "+", "-"].includes(before.comparison) ||
      now.comparison === "?" ||
      typeof before.value !== "number" ||
      typeof now.value !== "number" ||
      !Number.isFinite(before.value) ||
      !Number.isFinite(now.value) ||
      before.value < 0 ||
      now.value < 0
    )
      continue;
    // 首末年份相关，不能当成两份独立的矛盾。
    const key = field === "earliestAppearance" || field === "latestAppearance" ? "year" : field;
    available.add(key);
    if (farOutside(field, before.value, now.value, before.comparison)) evidence.add(key);
  }
}

/**
 * 只复核本方更早的公开反馈。不读答案、对手、题库或之后的作答。
 * 选角列表没有完整属性，单项人气、评分或作品数的偏差不足以认定失配。
 * 有新增信息或命中系列的试探受到保护。证据只供赛后复核，不能据此推断动机。
 */
export function assessCEETournamentDiscipline11(
  question: CEETournamentQuestion11,
  index: number,
  progress: number
): { opportunity: boolean; conflict: boolean; evidence: string[] } {
  const current = question.guesses[index];
  const empty = { opportunity: false, conflict: false, evidence: [] };
  if (!current || current.banned || current.correct || !current.feedback) return empty;
  const candidate = current.feedback;
  const available = new Set<string>();
  const evidence = new Set<string>();
  for (let i = 0; i < index; i++) {
    const other = question.guesses[i]!;
    if (
      other.correct ||
      other.banned ||
      !other.feedback ||
      !canUseCEETournamentClue11(question, other, current, "discipline")
    )
      continue;
    compareWithTeammate(other.feedback, candidate, available, evidence);
  }
  const sufficient = (facts: Set<string>) =>
    facts.has("gender") || facts.has("year") || facts.size >= 2;
  if (!sufficient(available)) return empty;
  const conflict = progress === 0 && !current.franchise && sufficient(evidence);
  return { opportunity: true, conflict, evidence: conflict ? [...evidence] : [] };
}
