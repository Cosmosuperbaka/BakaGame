export interface CEEMatchStanding {
  readonly entrantId: string;
  readonly score: number;
  readonly exactHits?: number;
}

export type CEEMatchQualification =
  | Readonly<{ status: "qualified"; advancing: readonly string[] }>
  | Readonly<{
      status: "tiebreak";
      advancing: readonly string[];
      tied: readonly string[];
      remainingSlots: number;
    }>;

function requireEntrantId(id: string): void {
  if (typeof id !== "string" || !id || id.trim() !== id) {
    throw new Error("Invalid tournament entrant");
  }
}

function requireScore(value: number): void {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error("Invalid tournament score");
}

function requireUniqueEntrants(entrants: readonly string[]): void {
  for (const id of entrants) requireEntrantId(id);
  if (new Set(entrants).size !== entrants.length) throw new Error("Duplicate tournament entrant");
}

/** When the cutoff is tied, require an explicit result for that tie rather than sorting by ID. */
export function resolveCEEMatchQualifier(
  standings: readonly CEEMatchStanding[],
  advancingCount = Math.ceil(standings.length / 2),
  tiebreakOrder?: readonly string[]
): CEEMatchQualification {
  if (
    !Number.isInteger(advancingCount) ||
    advancingCount < 1 ||
    advancingCount > standings.length
  ) {
    throw new Error("Invalid qualifying field size");
  }
  requireUniqueEntrants(standings.map(({ entrantId }) => entrantId));
  for (const { score, exactHits } of standings) {
    requireScore(score);
    requireScore(exactHits ?? 0);
  }

  const compare = (a: CEEMatchStanding, b: CEEMatchStanding) =>
    b.score - a.score || (b.exactHits ?? 0) - (a.exactHits ?? 0);
  const ranked = [...standings].sort(compare);
  const cutoff = ranked[advancingCount - 1];
  const advance = ranked
    .filter((entrant) => compare(entrant, cutoff) < 0)
    .map(({ entrantId }) => entrantId);
  const tied = ranked
    .filter((entrant) => compare(entrant, cutoff) === 0)
    .map(({ entrantId }) => entrantId);
  const remainingSlots = advancingCount - advance.length;
  if (tied.length === remainingSlots) {
    if (tiebreakOrder !== undefined) throw new Error("No qualifier tiebreak required");
    return { status: "qualified", advancing: [...advance, ...tied] };
  }
  if (tiebreakOrder === undefined) {
    return { status: "tiebreak", advancing: advance, tied, remainingSlots };
  }

  requireUniqueEntrants(tiebreakOrder);
  const tiedEntrants = new Set(tied);
  if (
    tiebreakOrder.length !== tied.length ||
    !tiebreakOrder.every((entrantId) => tiedEntrants.has(entrantId))
  ) {
    throw new Error("Tiebreak result must rank exactly the tied entrants");
  }
  return {
    status: "qualified",
    advancing: [...advance, ...tiebreakOrder.slice(0, remainingSlots)],
  };
}

export interface CEEMatchFinalsStanding extends CEEMatchStanding {
  /** Already eligible to win the next question by an exact hit. */
  readonly championshipEligible: boolean;
}

export interface CEEMatchFinalsState {
  readonly matchPoint: number;
  readonly settledQuestions: number;
  readonly standings: readonly CEEMatchFinalsStanding[];
  readonly champion?: string;
}

export interface CEEMatchFinalsQuestion {
  readonly number: number;
  /** Nonnegative points earned this question; absent entrants earn no points. */
  readonly points: readonly CEEMatchStanding[];
  /** Unique entrant IDs. The relative arrival order must not decide the winner. */
  readonly exactHits: readonly string[];
}

export function createCEEMatchFinals(
  advancingEntrants: readonly string[],
  matchPoint: number
): CEEMatchFinalsState {
  requireScore(matchPoint);
  if (advancingEntrants.length < 1 || matchPoint === 0) throw new Error("Invalid finals rules");
  requireUniqueEntrants(advancingEntrants);
  return {
    matchPoint,
    settledQuestions: 0,
    standings: advancingEntrants.map((entrantId) => ({
      entrantId,
      score: 0,
      championshipEligible: false,
    })),
  };
}

/** Only entrants already on match point before this question can win it. */
export function settleCEEMatchFinalsQuestion(
  state: CEEMatchFinalsState,
  question: CEEMatchFinalsQuestion
): CEEMatchFinalsState {
  if (state.champion !== undefined) throw new Error("Finals already settled");
  if (!Number.isSafeInteger(question.number) || question.number !== state.settledQuestions + 1) {
    throw new Error("Unexpected finals question number");
  }

  const entrants = new Map(state.standings.map((standing) => [standing.entrantId, standing]));
  requireUniqueEntrants(question.exactHits);
  requireUniqueEntrants(question.points.map(({ entrantId }) => entrantId));
  const points = new Map<string, number>();
  for (const { entrantId, score } of question.points) {
    if (!entrants.has(entrantId)) throw new Error("Unrecognized finals entrant");
    requireScore(score);
    points.set(entrantId, score);
  }
  if (question.exactHits.some((entrantId) => !entrants.has(entrantId))) {
    throw new Error("Unrecognized finals entrant");
  }

  const contenders = question.exactHits.filter(
    (entrantId) => entrants.get(entrantId)?.championshipEligible
  );
  return {
    ...state,
    settledQuestions: question.number,
    champion: contenders.length === 1 ? contenders[0] : undefined,
    standings: state.standings.map((standing) => {
      const score = standing.score + (points.get(standing.entrantId) ?? 0);
      requireScore(score);
      return { ...standing, score, championshipEligible: score >= state.matchPoint };
    }),
  };
}

export interface CEEMatchCompetitionRules {
  readonly qualifierQuestions: number;
  readonly seriesPoints: number;
  readonly exactPoints: number;
  readonly matchPoint: number;
}

export interface CEEMatchCompetitionStanding extends CEEMatchFinalsStanding {
  readonly exactHits: number;
}

export interface CEEMatchCompetition {
  readonly rules: CEEMatchCompetitionRules;
  readonly phase: "qualifier" | "tiebreak" | "finals" | "finished";
  readonly standings: readonly CEEMatchCompetitionStanding[];
  readonly activeEntrantIds: readonly string[];
  readonly advancedEntrantIds: readonly string[];
  readonly nextStageSlots: number;
  readonly questionsSettled: number;
  readonly qualifierQuestionsSettled: number;
  readonly tiebreakQuestionsSettled: number;
  readonly winner: string | null;
}

export interface CEEMatchCompetitionHit {
  readonly entrantId: string;
  readonly hit: "miss" | "series" | "exact";
}

type Settlement = Readonly<{ state: CEEMatchCompetition; resetBP: boolean }>;

function blankStanding(entrantId: string): CEEMatchCompetitionStanding {
  return Object.freeze({ entrantId, score: 0, exactHits: 0, championshipEligible: false });
}

function snapshot(state: CEEMatchCompetition): CEEMatchCompetition {
  return Object.freeze({
    ...state,
    standings: Object.freeze([...state.standings]),
    activeEntrantIds: Object.freeze([...state.activeEntrantIds]),
    advancedEntrantIds: Object.freeze([...state.advancedEntrantIds]),
  });
}

export function createCEEMatchCompetition(
  entrantIds: readonly string[],
  options: Partial<CEEMatchCompetitionRules> = {}
): CEEMatchCompetition {
  requireUniqueEntrants(entrantIds);
  if (entrantIds.length < 3)
    throw new Error("Multi-entrant tournament needs at least three entrants");
  const { qualifierQuestions = 10, seriesPoints = 1, exactPoints = 3, matchPoint = 30 } = options;
  for (const number of [qualifierQuestions, seriesPoints, exactPoints, matchPoint])
    requireScore(number);
  if (qualifierQuestions < 1 || exactPoints < 1 || exactPoints < seriesPoints || matchPoint < 1)
    throw new Error("Invalid tournament rules");
  return snapshot({
    rules: Object.freeze({ qualifierQuestions, seriesPoints, exactPoints, matchPoint }),
    phase: "qualifier",
    standings: entrantIds.map(blankStanding),
    activeEntrantIds: entrantIds,
    advancedEntrantIds: [],
    nextStageSlots: Math.ceil(entrantIds.length / 2),
    questionsSettled: 0,
    qualifierQuestionsSettled: 0,
    tiebreakQuestionsSettled: 0,
    winner: null,
  });
}

function readQuestionHits(
  state: CEEMatchCompetition,
  hits: readonly CEEMatchCompetitionHit[]
): ReadonlyMap<string, CEEMatchCompetitionHit["hit"]> {
  const active = new Set(state.activeEntrantIds);
  const accepted = new Map<string, CEEMatchCompetitionHit["hit"]>();
  for (const { entrantId, hit } of hits) {
    if (
      !active.has(entrantId) ||
      accepted.has(entrantId) ||
      (hit !== "exact" && hit !== "series" && hit !== "miss")
    ) {
      throw new Error("Expected a single official hit from an active entrant");
    }
    accepted.set(entrantId, hit);
  }
  return accepted;
}

function tally(
  state: CEEMatchCompetition,
  hits: ReadonlyMap<string, CEEMatchCompetitionHit["hit"]>
): readonly CEEMatchCompetitionStanding[] {
  const { seriesPoints, exactPoints, matchPoint } = state.rules;
  return state.standings.map((standing) => {
    const hit = hits.get(standing.entrantId);
    const score =
      standing.score + (hit === "exact" ? exactPoints : hit === "series" ? seriesPoints : 0);
    const exactHits = standing.exactHits + Number(hit === "exact");
    requireScore(score);
    requireScore(exactHits);
    return Object.freeze({
      entrantId: standing.entrantId,
      score,
      exactHits,
      championshipEligible: state.phase === "finals" && score >= matchPoint,
    });
  });
}

function qualifyFrom(
  state: CEEMatchCompetition,
  candidates: readonly CEEMatchCompetitionStanding[]
): Settlement {
  const outcome = resolveCEEMatchQualifier(candidates, state.nextStageSlots);
  const advanced = [...state.advancedEntrantIds, ...outcome.advancing];
  if (outcome.status === "qualified") {
    return {
      resetBP: true,
      state: snapshot({
        ...state,
        phase: "finals",
        standings: advanced.map(blankStanding),
        activeEntrantIds: advanced,
        advancedEntrantIds: advanced,
        nextStageSlots: 0,
      }),
    };
  }
  const tied = new Set(outcome.tied);
  return {
    resetBP: false,
    state: snapshot({
      ...state,
      phase: "tiebreak",
      standings:
        state.phase === "qualifier"
          ? outcome.tied.map(blankStanding)
          : candidates.filter(({ entrantId }) => tied.has(entrantId)),
      activeEntrantIds: outcome.tied,
      advancedEntrantIds: advanced,
      nextStageSlots: outcome.remainingSlots,
    }),
  };
}

/** Settle exactly one globally closed question. Every active entrant contributes one best hit. */
export function settleCEEMatchCompetitionQuestion(
  state: CEEMatchCompetition,
  questionNumber: number,
  hits: readonly CEEMatchCompetitionHit[]
): Settlement {
  if (state.phase === "finished") throw new Error("Tournament already finished");
  if (!Number.isSafeInteger(questionNumber) || questionNumber !== state.questionsSettled + 1) {
    throw new Error("Expected next tournament question");
  }
  const accepted = readQuestionHits(state, hits);
  const next = {
    ...state,
    questionsSettled: questionNumber,
    qualifierQuestionsSettled:
      state.qualifierQuestionsSettled + Number(state.phase === "qualifier"),
    tiebreakQuestionsSettled: state.tiebreakQuestionsSettled + Number(state.phase === "tiebreak"),
    standings: tally(state, accepted),
  };
  if (
    state.phase === "tiebreak" ||
    (state.phase === "qualifier" &&
      next.qualifierQuestionsSettled === state.rules.qualifierQuestions)
  ) {
    return qualifyFrom(next, next.standings);
  }
  if (state.phase === "finals") {
    const champions = state.standings.filter(
      ({ entrantId, championshipEligible }) =>
        championshipEligible && accepted.get(entrantId) === "exact"
    );
    if (champions.length === 1) {
      return {
        resetBP: false,
        state: snapshot({
          ...next,
          phase: "finished",
          winner: champions[0].entrantId,
          activeEntrantIds: [],
        }),
      };
    }
  }
  return { resetBP: false, state: snapshot(next) };
}
