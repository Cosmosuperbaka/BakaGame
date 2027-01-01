// ==================== 赛事：对局视图 ====================
// 同一场对局按身份裁成四种样子：裁判与管理员、导播、本方选手、观众。
// 答案与能推出答案的内容（猜中的角色、刚锁上的系列、对手的作答）都在这里挡住，别处不再判断。
import {
  packCEETournamentStats,
  type CEETournamentCrewMember,
  type CEETournamentEntrantView,
  type CEETournamentGuess,
  type CEETournamentMatchActions,
  type CEETournamentMatchRules,
  type CEETournamentMatchStats,
  type CEETournamentMatchView,
  type CEETournamentMotionView,
  type CEETournamentQuestionView,
  type CEETournamentRuling,
  type CEETournamentRulingEntry,
  type CEETournamentScoreboard,
} from "../../shared/CEETournament";
import type { CEECharacterSummary, CEEGuess } from "../../shared/CEE";
import {
  ceeTournamentEntrantsOf,
  ceeTournamentFormatOf,
  ceeTournamentLineupOf,
} from "../../domain/tournament/CEETournamentArrangement";
import { withholdCEETournamentClues } from "../../domain/tournament/CEETournamentClues";
import { ceeTournamentPlacesOf } from "../../domain/tournament/CEETournamentFixtures";
import {
  ceeTournamentEntrantStatus,
  ceeTournamentUnitOf,
  isCEETournamentBenched,
  isCEETournamentBetweenGames,
  type CEETournamentPlay,
  type CEETournamentQuestion,
} from "../../domain/tournament/CEETournamentPlay";
import {
  canCEETournamentGuess,
  ceeTournamentPlayProblem,
} from "../../domain/tournament/CEETournamentPlayFlow";
import {
  ceeTournamentRulesOf,
  ceeTournamentStageOf,
  type CEETournamentFrozen,
  type CEETournamentMemberRecord,
} from "../../domain/tournament/CEETournamentRecord";
import {
  ceeTournamentHeadStartsOf,
  createCEETournamentSeries,
  isCEETournamentMatchPoint,
  rankCEETournamentGame,
} from "../../domain/tournament/CEETournamentScoring";
import {
  ceeTournamentCrewOf,
  ceeTournamentStaffOf,
  type CEETournamentMatchRole,
} from "./CEETournamentAccess";
import { ceeTournamentMotionPending } from "./CEETournamentMotions";
import type { CEETournamentPageRole } from "./CEETournamentOfficials";
import { ceeTournamentChatView } from "./CEETournamentChat";
import {
  ceeTournamentAbsentees,
  ceeTournamentHold,
  ceeTournamentStartProblem,
  ceeTournamentWindowOf,
  type CEETournamentScene,
  type CEETournamentWindow,
} from "./CEETournamentRuntime";

/** 一次推送里各种身份共用的部分，只算一遍。 */
export interface CEETournamentMatchScope {
  readonly scene: CEETournamentScene;
  readonly rules: CEETournamentMatchRules;
  readonly window: CEETournamentWindow;
  readonly entrants: CEETournamentFrozen["entrants"];
  readonly lineup: CEETournamentFrozen["seats"];
  readonly board: CEETournamentScoreboard;
  readonly referees: CEETournamentMemberRecord[];
  readonly directors: CEETournamentMemberRecord[];
  readonly waitingFor: string[];
  readonly hold: string | null;
  readonly startProblem: string | null;
  readonly stats: CEETournamentMatchView["stats"];
}
export interface CEETournamentMatchViewer {
  readonly practiceManage?: boolean | undefined;
  readonly practiceSwitch?: boolean;
  readonly role: CEETournamentPageRole;
  /** 选手这条连接的客户端问题；没有问题、或不是选手为 null。 */
  readonly clientIssue: CEETournamentMatchView["clientIssue"];
}

export function ceeTournamentMatchScope(
  scene: CEETournamentScene,
  stats: CEETournamentMatchStats | null
): CEETournamentMatchScope {
  const { record, match, state, now } = scene;
  const rules = ceeTournamentRulesOf(record, match);
  return {
    scene,
    rules,
    window: ceeTournamentWindowOf(match, state.play, now),
    entrants: ceeTournamentEntrantsOf(record, match),
    lineup: ceeTournamentLineupOf(record, match),
    board: scoreboard(scene, rules),
    referees: ceeTournamentCrewOf(scene.roster, match, "referee"),
    directors: ceeTournamentCrewOf(scene.roster, match, "director"),
    waitingFor: ceeTournamentAbsentees(scene).map(({ label }) => label),
    hold: ceeTournamentHold(scene),
    startProblem: ceeTournamentStartProblem(scene),
    stats: stats && packCEETournamentStats(stats),
  };
}

// ---------- 比分 ----------

function scoreboard(
  { record, match, state: { play } }: CEETournamentScene,
  rules: CEETournamentMatchRules
): CEETournamentScoreboard {
  const { bestOf, cuts } = ceeTournamentFormatOf(record, match);
  const headStarts = ceeTournamentHeadStartsOf(ceeTournamentEntrantsOf(record, match));
  const series = play?.series ?? createCEETournamentSeries(match.entrantIds, bestOf, headStarts);
  const { game } = series;
  const places = ceeTournamentPlacesOf({ ranking: rankCEETournamentGame(game) });
  return {
    phase: game.phase,
    bestOf: series.bestOf,
    game: series.number,
    betweenGames: play !== null && isCEETournamentBetweenGames(play),
    rows: game.scores.map(({ entrantId, score, hits }, index) => ({
      entrantId,
      score,
      hits,
      extra: game.extra.get(entrantId) ?? null,
      matchPoint: isCEETournamentMatchPoint(game, { scoring: rules.scoring, cuts }, entrantId),
      wins: series.wins[index]!,
      rank: places.get(entrantId)!,
      benched: play !== null && isCEETournamentBenched(play, entrantId),
    })),
    cuts: [...cuts],
    questions: game.questions,
    clock: clockOf(play, game, rules),
  };
}
/** 总计时只在正赛的答题过程中走表；正在走时给出折算后的起点，客户端自己往上加。 */
function clockOf(
  play: CEETournamentPlay | null,
  { phase, usedMs }: CEETournamentPlay["series"]["game"],
  { scoring: { win } }: CEETournamentMatchRules
): CEETournamentScoreboard["clock"] {
  if (win.mode !== "clock") return null;
  const limitMs = win.minutes * 60_000;
  const question = play?.question;
  if (phase !== "regulation" || question?.phase !== "guessing")
    return { limitMs, usedMs, runningSince: null };
  const runningSince = question.startedAt + question.pausedMs;
  return play!.pause
    ? { limitMs, usedMs: usedMs + play!.pause.since - runningSince, runningSince: null }
    : { limitMs, usedMs, runningSince };
}

// ---------- 按身份裁剪 ----------

/** 工作人员随时看作答，选手只看自己一方，观众按赛事约定。 */
interface Viewpoint {
  readonly sight: "staff" | "player" | "viewer";
  /** 选手所在的一方。 */
  readonly entrantId: string | null;
  readonly clientIssue: CEETournamentMatchViewer["clientIssue"];
  readonly rules: CEETournamentMatchRules;
}

function viewpointOf(
  { scene, lineup, rules }: CEETournamentMatchScope,
  { role, clientIssue }: CEETournamentMatchViewer
): Viewpoint {
  const { match, state } = scene;
  const entrantId = lineup.find((seat) => seat.memberId === role.seatId)?.entrantId ?? null;
  if (entrantId !== null) {
    // 混战加赛里已经没他的事了，余下的题目和观众看得一样多；出了赛果恢复选手身份。
    const benched = !match.result && state.play && isCEETournamentBenched(state.play, entrantId);
    return benched
      ? { sight: "viewer", entrantId: null, clientIssue: null, rules }
      : { sight: "player", entrantId, clientIssue: match.result ? null : clientIssue, rules };
  }
  const sight = role.manage || role.referee || role.director ? "staff" : "viewer";
  return { sight, entrantId: null, clientIssue: null, rules };
}

/** 答题期间能不能知道这一方猜没猜中；次数与限时能推出结果，同样照它给。 */
function seesOutcome(
  play: CEETournamentPlay,
  { sight, entrantId, rules }: Viewpoint,
  target: string
): boolean {
  if (sight === "player") return entrantId === target;
  return sight !== "viewer" || rules.flow.spectate === "live" || play.xray;
}
/** 答题期间能不能看到作答记录。选手要用客户端：网页上给了线索，就等于还能在网页上比赛。 */
function seesGuesses(play: CEETournamentPlay, { sight, clientIssue, rules }: Viewpoint): boolean {
  if (sight === "player") return clientIssue === null;
  return sight !== "viewer" || rules.flow.spectate === "live" || play.xray;
}

export function ceeTournamentMatchView(
  scope: CEETournamentMatchScope,
  viewer: CEETournamentMatchViewer
): CEETournamentMatchView {
  const { scene, rules, lineup } = scope;
  const { record, match, state, online } = scene;
  const { play } = state;
  const { role } = viewer;
  const viewpoint = viewpointOf(scope, viewer);
  const staff = role.manage || role.referee || role.director;
  const crewView = (
    members: CEETournamentMemberRecord[],
    present = online
  ): CEETournamentCrewMember[] =>
    staff ? members.map(({ id, label }) => ({ id, label, online: present.has(id) })) : [];
  return {
    id: match.id,
    chat: ceeTournamentChatView(scene, role, viewer.clientIssue),
    practice:
      scene.practice?.view(role.seatId, viewer.practiceManage, viewer.practiceSwitch) ?? null,
    tournamentId: record.id,
    tournamentTitle: record.info.title,
    title: match.draft.title,
    exhibition: scene.practice?.source.exhibition ?? match.draft.contest.mode === "exhibition",
    stageName: scene.practice
      ? scene.practice.source.stageName
      : (ceeTournamentStageOf(record, match.draft)?.name ?? null),
    stages:
      scene.practice?.stages ??
      record.stages.filter(({ format }) => format.kind !== "split").length,
    refereesListed: ceeTournamentStaffOf(record).some(({ roles }) => roles.includes("referee")),
    duties: role.duties,
    ...(role.staffRole && !match.result && { staffRole: role.staffRole }),
    ...(!scene.practice &&
      role.manage &&
      role.referee &&
      role.memberId && { refereeStandby: !scene.refereeAttendance.present.has(role.memberId) }),
    seatId: role.seatId,
    clientIssue: viewpoint.clientIssue,
    phase: scope.window,
    startAt: match.draft.startAt,
    endAt: match.draft.endAt,
    rules,
    entrants: ceeTournamentEntrantViews(scope, viewer),
    seats: lineup.map(({ memberId, entrantId, label, original }) => ({
      id: memberId,
      label,
      entrantId,
      ...(original && { original }),
      online: online.has(memberId),
    })),
    question: play?.question
      ? questionView(
          scope,
          viewpoint,
          play,
          play.question,
          role.referee && role.staffRole !== "standby"
        )
      : null,
    board: scope.board,
    xray: play?.xray ?? false,
    pause: play?.pause ? { resumeAt: state.resume?.at ?? null } : null,
    waitingFor: scope.waitingFor,
    hold: staff ? scope.hold : null,
    referees: crewView(scope.referees, scene.refereeAttendance.present),
    directors: crewView(scope.directors),
    crew: role.manage && !scene.practice ? match.crew : null,
    staff: role.manage && !scene.practice ? ceeTournamentStaffOf(record) : [],
    motion: staff ? motionView(scene, role) : null,
    deliberating: state.motion !== null && state.motion.ended === null,
    result: match.result,
    rulings: rulingsOf(scene, staff),
    // 推进与同系列会说出对手猜到过哪一步，Rating 又是拿对手当尺子算的：上场的人打完才看。
    stats: viewpoint.sight === "player" && !match.result ? null : scope.stats,
    autoStartAt: state.autoStartAt,
    startBlock: staff ? scope.startProblem : null,
    actions: actionsOf(scope, viewpoint, role),
  };
}

// ---------- 各方 ----------

export function ceeTournamentEntrantViews(
  scope: CEETournamentMatchScope,
  viewer: CEETournamentMatchViewer
): CEETournamentEntrantView[] {
  const viewpoint = viewpointOf(scope, viewer);
  return scope.entrants.map((entrant) => entrantView(scope, viewpoint, entrant));
}

function entrantStatus(
  play: CEETournamentPlay,
  viewpoint: Viewpoint,
  entrantId: string
): CEETournamentEntrantView["status"] {
  if (play.question?.phase === "voided") return "waiting";
  const status = ceeTournamentEntrantStatus(play, entrantId);
  if (status === "waiting" || status === "playing") return status;
  if (play.question?.phase === "guessing" && !seesOutcome(play, viewpoint, entrantId))
    return "done";
  return status === "solved" ? "solved" : "missed";
}

function entrantView(
  { scene: { match, state } }: CEETournamentMatchScope,
  viewpoint: Viewpoint,
  { id, name }: CEETournamentFrozen["entrants"][number]
): CEETournamentEntrantView {
  const { play } = state;
  // 对手锁了哪些系列等于对手猜过哪些系列，整场都是战术信息。
  const rival = viewpoint.sight === "player" && viewpoint.entrantId !== id && !match.result;
  if (!play)
    return {
      id,
      name,
      status: "waiting",
      attempts: null,
      deadlineAt: null,
      remainingMs: null,
      bans: rival ? null : [],
    };
  const secret = play.question?.phase === "guessing" && !seesOutcome(play, viewpoint, id);
  const unit = secret ? undefined : ceeTournamentUnitOf(play, id);
  const locked = (play.question?.shownBans ?? play.bans).locked[id]!;
  return {
    id,
    name,
    status: entrantStatus(play, viewpoint, id),
    attempts: unit?.attempts ?? null,
    deadlineAt: unit?.deadlineAt ?? null,
    remainingMs: (unit && play.pause?.remaining.get(unit.id)) ?? null,
    bans: rival ? null : locked.map((franchise) => play.franchiseNames.get(franchise)!),
  };
}

// ---------- 当前题 ----------

const namesOf = ({ name, nameCn }: CEECharacterSummary): string[] =>
  [name, nameCn].map((text) => text.trim().toLowerCase()).filter(Boolean);
/** 题库里同一角色可能有好几条：猜错的那条与答案同名时，把名字亮出来就等于报了答案。 */
export const isCEETournamentNamesake = (
  left: CEECharacterSummary,
  right: CEECharacterSummary
): boolean => {
  const names = new Set(namesOf(right));
  return namesOf(left).some((name) => names.has(name));
};

function questionView(
  { scene: { match } }: CEETournamentMatchScope,
  viewpoint: Viewpoint,
  play: CEETournamentPlay,
  question: CEETournamentQuestion,
  referee: boolean
): CEETournamentQuestionView {
  const round = play.room.round!;
  // 题中只有 X 光能提前公开答案，且始终不能给正在作答的选手。旧存档的 reveal 不再参与判定。
  const known = question.phase !== "guessing" || (play.xray && viewpoint.sight !== "player");
  const hidden = question.phase === "guessing" && !seesGuesses(play, viewpoint);
  const visible = (guess: CEEGuess) =>
    viewpoint.sight !== "player" ||
    match.result !== null ||
    question.marks.get(guess.id)!.entrantId === viewpoint.entrantId;
  return {
    number: question.number,
    overtime: question.overtime,
    phase: question.phase,
    voidNote: question.voidNote,
    outcomes: [...question.outcomes],
    syncRound: round.syncRound,
    guesses: hidden
      ? []
      : round.guesses
          .filter(visible)
          .map((guess) => guessView(play, question, viewpoint, guess, known)),
    hidden,
    answer: known ? round.answer : null,
    // 兼任导播时直播画面仍只读公开答案，不能连带解开猜测表里的同名与命中。
    ...(referee && !known && viewpoint.sight === "staff" && { refereeAnswer: round.answer }),
  };
}

function guessView(
  play: CEETournamentPlay,
  question: CEETournamentQuestion,
  { entrantId, rules: { clues } }: Viewpoint,
  guess: CEEGuess,
  known: boolean
): CEETournamentGuess {
  const mark = question.marks.get(guess.id)!;
  // 自己一方猜过什么自己当然知道，不必隐去。
  const secret =
    !known &&
    mark.entrantId !== entrantId &&
    (guess.correct || isCEETournamentNamesake(guess.character, play.room.round!.answer));
  const clued = !secret && !mark.banned;
  const comparable = mark.franchise !== null && question.franchise !== null;
  return {
    id: guess.id,
    playerId: guess.playerId,
    playerName: guess.playerName,
    correct: guess.correct,
    partial: clued && guess.partial && clues.includes("sharedAppearances"),
    syncRound: guess.syncRound,
    createdAt: guess.createdAt,
    entrantId: mark.entrantId,
    character: secret ? null : guess.character,
    feedback: clued ? withholdCEETournamentClues(guess.feedback, clues) : null,
    franchise:
      clued && comparable && clues.includes("franchise")
        ? mark.franchise === question.franchise
        : null,
    banned: mark.banned,
  };
}

// ---------- 合议 ----------

/** 开题的裁决里去掉选的是谁。 */
function withoutPick(ruling: CEETournamentRuling): CEETournamentRuling {
  if (ruling.kind !== "start") return ruling;
  const { characterId: _characterId, ...rest } = ruling;
  return rest;
}
function motionView(
  scene: CEETournamentScene,
  { memberId, referee, staffRole }: CEETournamentPageRole
): CEETournamentMotionView | null {
  const { roster, state } = scene;
  const { motion } = state;
  if (!motion) return null;
  const labelOf = (id: string) => roster.members.find((member) => member.id === id)?.label ?? "";
  const { id, ruling, pick, authorId, approved, expiresAt, ended } = motion;
  const self =
    !referee || memberId === null
      ? null
      : memberId === authorId
        ? "author"
        : approved.has(memberId)
          ? "approved"
          : "pending";
  return {
    id,
    ruling: withoutPick(ruling),
    pick: referee && staffRole !== "standby" ? pick : null,
    by: labelOf(authorId),
    approved: [...approved].map(labelOf),
    pending: ended ? [] : ceeTournamentMotionPending(scene, motion).map(({ label }) => label),
    self,
    expiresAt,
    ended: ended && { reason: ended.reason, by: ended.by === null ? null : labelOf(ended.by) },
  };
}

/** 裁判记录：对局里的裁决与历次裁定按时刻排好；是谁裁的只给工作人员。 */
function rulingsOf(
  { match, state }: CEETournamentScene,
  staff: boolean
): CEETournamentRulingEntry[] {
  const { result, awards } = match;
  const entries = [
    ...(state.play?.rulings ?? []).map((ruling) => ({ ...ruling, ranking: null })),
    ...awards.map(({ at, by, ranking, note }, index) => ({
      // 打完之后再裁定的，头一次就是改判。
      kind: index > 0 || result!.completed ? ("reaward" as const) : ("award" as const),
      at,
      number: null,
      note,
      ranking,
      by,
    })),
  ];
  return entries
    .sort((left, right) => left.at - right.at)
    .map((entry) => ({ ...entry, by: staff ? [...entry.by] : null }));
}

// ---------- 可做的操作 ----------

function actionsOf(
  { scene: { match, state, practice }, window, startProblem }: CEETournamentMatchScope,
  { clientIssue }: Viewpoint,
  { seatId, manage, referee, director }: CEETournamentMatchRole
): CEETournamentMatchActions {
  const { play, motion, resume } = state;
  const active = !match.result;
  // 有裁决在等表态时先把它了结，不能同时提另一项。
  const rules = referee && active && (motion === null || motion.ended !== null);
  const able = (action: Parameters<typeof ceeTournamentPlayProblem>[1]) =>
    rules && play !== null && ceeTournamentPlayProblem(play, action) === null;
  return {
    guess:
      seatId !== null &&
      clientIssue === null &&
      active &&
      play !== null &&
      canCEETournamentGuess(play, seatId),
    start: rules && startProblem === null,
    void: able("void"),
    resume: resume === null && able("resume"),
    resetBans: able("resetBans"),
    nextGame: able("nextGame"),
    award: rules && window !== "before",
    xray: (director || manage) && play !== null,
    crew: !practice && manage && active,
    ...(!practice &&
      manage &&
      active &&
      !match.frozen &&
      (window === "open" || window === "before") && { substitute: true }),
  };
}
