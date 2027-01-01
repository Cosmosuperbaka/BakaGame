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
import type { CEEGuess } from "../../shared/CEE";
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
  readonly sight: "staff" | "player" | "viewer" | "finished";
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
  // 有了赛果后，裁定中止时仍在答的题与回放中尚未结算的步骤也全部公开。
  if (match.result) return { sight: "finished", entrantId: null, clientIssue: null, rules };
  const entrantId = lineup.find((seat) => seat.memberId === role.seatId)?.entrantId ?? null;
  if (entrantId !== null) {
    // 混战加赛里已经没他的事了，余下的题目和观众看得一样多。
    const benched = state.play && isCEETournamentBenched(state.play, entrantId);
    return benched
      ? { sight: "viewer", entrantId: null, clientIssue: null, rules }
      : { sight: "player", entrantId, clientIssue, rules };
  }
  // 有管理权限或正在监看不等于本页在执裁、导播。同一账号的不同页面也要分别判定。
  const sight =
    role.staffRole !== "standby" && (role.referee || role.director) ? "staff" : "viewer";
  return { sight, entrantId: null, clientIssue: null, rules };
}

/** 答题期间能不能知道这一方猜没猜中；次数与限时能推出结果，同样照它给。 */
function seesOutcome({ sight, entrantId, rules }: Viewpoint, target: string): boolean {
  if (sight === "player") return entrantId === target;
  return sight !== "viewer" || rules.flow.spectate === "live";
}
/** 答题期间能不能看到作答记录。选手要用客户端：网页上给了线索，就等于还能在网页上比赛。 */
function seesGuesses({ sight, clientIssue, rules }: Viewpoint): boolean {
  if (sight === "player") return clientIssue === null;
  return sight !== "viewer" || rules.flow.spectate === "live";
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
    question: play?.question ? questionView(viewpoint, play, play.question, role.referee) : null,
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
    stats: viewpoint.sight === "player" ? null : scope.stats,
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
  if (play.question?.phase === "guessing" && !seesOutcome(viewpoint, entrantId)) return "done";
  return status === "solved" ? "solved" : "missed";
}

function entrantView(
  { scene: { state } }: CEETournamentMatchScope,
  viewpoint: Viewpoint,
  { id, name }: CEETournamentFrozen["entrants"][number]
): CEETournamentEntrantView {
  const { play } = state;
  // 对手锁了哪些系列等于对手猜过哪些系列，整场都是战术信息。
  const rival = viewpoint.sight === "player" && viewpoint.entrantId !== id;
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
  const secret = play.question?.phase === "guessing" && !seesOutcome(viewpoint, id);
  const unit = secret ? undefined : ceeTournamentUnitOf(play, id);
  const { question } = play;
  // 题内新增的锁也是作答记录，延迟公开和没有出场凭证的网页不能借它旁观。
  const hideLocks =
    question?.independentBans && question.phase === "guessing" && !seesGuesses(viewpoint);
  const locked = (hideLocks ? play.bans : (question?.shownBans ?? play.bans)).locked[id]!;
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

function questionView(
  viewpoint: Viewpoint,
  play: CEETournamentPlay,
  question: CEETournamentQuestion,
  referee: boolean
): CEETournamentQuestionView {
  const round = play.room.round!;
  // X 光只影响当值裁判与导播。观众开着同一场也只能按公开时机看猜测，不能看到命中内容。
  const known =
    question.phase !== "guessing" ||
    viewpoint.sight === "finished" ||
    (play.xray && viewpoint.sight === "staff");
  const hidden = question.phase === "guessing" && !seesGuesses(viewpoint);
  const visible = (guess: CEEGuess) =>
    viewpoint.sight !== "player" || question.marks.get(guess.id)!.entrantId === viewpoint.entrantId;
  return {
    number: question.number,
    overtime: question.overtime,
    phase: question.phase,
    voidNote: question.voidNote,
    outcomes: [...question.outcomes],
    syncRound: round.syncRound,
    guesses: hidden
      ? []
      : round.guesses.filter(visible).map((guess) => guessView(question, viewpoint, guess, known)),
    hidden,
    answer: known ? round.answer : null,
    // 兼任导播时直播画面仍只读公开答案，不能连带解开猜测表里的命中记录。
    ...(referee && !known && viewpoint.sight === "staff" && { refereeAnswer: round.answer }),
  };
}

function guessView(
  question: CEETournamentQuestion,
  { entrantId, rules: { clues } }: Viewpoint,
  guess: CEEGuess,
  known: boolean
): CEETournamentGuess {
  const mark = question.marks.get(guess.id)!;
  // 自己一方猜过什么自己当然知道，不必隐去。
  const secret = !known && mark.entrantId !== entrantId && guess.correct;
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
