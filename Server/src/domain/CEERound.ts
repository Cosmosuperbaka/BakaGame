import type {
  CEECharacterView,
  CEEFeedback,
  CEEGuess,
  CEEScoreDetail,
  CEESettings,
} from "../shared/CEE";
import { AppError } from "./Errors";
import type { TestRoomPolicy } from "./TestRooms";
import { isCharacterBanned } from "./CEEPickRules";
import {
  ceeUnitId,
  type CEEPlayerRecord,
  type CEERoom,
  type CEERound,
  type CEEScoringSeat,
  type CEEUnit,
} from "./CEEModel";
import {
  buildCEEFeedback,
  calculateCEESetterScore,
  calculateCEEWinnerScore,
  createCEEHints,
} from "./CEERules";

export function ceeParticipants(room: CEERoom, setterId = room.setterPlayerId): CEEPlayerRecord[] {
  const setter = setterId ? room.players.get(setterId) : undefined;
  return [...room.players.values()].filter(
    (player) =>
      player.online &&
      player.membership === "active" &&
      player.id !== setter?.id &&
      !(setter?.team !== null && setter?.team !== undefined && player.team === setter.team)
  );
}
/**
 * 本局的出题一方：指定出题人本人，以及与他同队、一起临时观战的队友。
 * 他们的秘密本来就是自己给的，局中恒可见答案；随机出题没有出题人。
 */
function onSetterSide(room: CEERoom, player: CEEPlayerRecord): boolean {
  const setter = room.setterPlayerId ? room.players.get(room.setterPlayerId) : undefined;
  if (!setter) return false;
  if (player.id === setter.id) return true;
  return setter.team !== null && player.team === setter.team && player.membership === "active";
}
/** 旧快照沿用原判定。新席位不会凭同一个公开玩家号继承已经离房的出题人的权限。 */
export function ceeSetsRound(room: CEERoom, player: CEEPlayerRecord): boolean {
  return player.setsRound ?? onSetterSide(room, player);
}
/** 能当出题人的：在线、且他出题后（连同队友一起观战）还留得下猜题者。逐人重算参与者是 O(n²)，只在需要时算。 */
export function ceeSetterCandidates(room: CEERoom): CEEPlayerRecord[] {
  return [...room.players.values()].filter(
    (candidate) => candidate.online && ceeParticipants(room, candidate.id).length > 0
  );
}
/**
 * 房主能否开局：只有房主、且在等待或结算阶段；人数达标（仅测试房允许房主一人试玩）；
 * 随机出题要其他参与者备好（结算阶段再来一轮直接沿用在线参与者），手动出题要有可选出题人。
 * 命令路径与私有视图共用这一个判定，视图字段怎么裁剪都不会改变命令是否放行。
 */
export function canStartCEERound(
  room: CEERoom,
  player: CEEPlayerRecord,
  testRooms: TestRoomPolicy
): boolean {
  if (player.id !== room.hostPlayerId) return false;
  if (room.phase !== "waiting" && room.phase !== "settled") return false;
  const participants = ceeParticipants(room, null);
  const enoughPlayers =
    participants.length > 1 || (testRooms.isTestRoom(room.id) && participants.length > 0);
  if (!enoughPlayers) return false;
  if (room.settings.answerMode === "manual") return ceeSetterCandidates(room).length > 0;
  return (
    room.phase === "settled" ||
    participants.every((member) => member.id === room.hostPlayerId || member.ready)
  );
}
/** 本单位剩余可猜次数；没有当前局时为 0。 */
export function ceeRemainingAttempts(round: CEERound | null, unit: CEEUnit | undefined): number {
  return round ? Math.max(0, round.settings.maxAttempts - (unit?.attempts ?? 0)) : 0;
}
/** 图片提示是否已解锁：本人在局中、设置开启且剩余次数降到阈值内；level 是模糊档位（取剩余次数）。 */
export function ceeImageHintAvailability(
  room: CEERoom,
  player: CEEPlayerRecord
): { available: boolean; level: number } {
  const round = room.round;
  const unit = getCEEUnit(room, player);
  const remaining = ceeRemainingAttempts(round, unit);
  const inGame = room.phase === "guessing" && Boolean(unit) && player.status === "playing";
  return {
    available: Boolean(
      round &&
      !round.settings.competitionClues &&
      inGame &&
      round.settings.useImageHint > 0 &&
      remaining <= round.settings.useImageHint
    ),
    level: remaining,
  };
}
export function beginCEERound(
  room: CEERoom,
  answer: CEECharacterView,
  hints: string[] | null,
  now: number,
  random: () => number
): void {
  const participants = ceeParticipants(room);
  if (!participants.length) throw new AppError("NO_PARTICIPANTS", "至少需要一名在线猜题玩家");
  const units = new Map<string, CEEUnit>();
  for (const player of room.players.values()) {
    player.setsRound = onSetterSide(room, player);
    player.attempts = 0;
    player.marks = "";
    player.syncCompleted = false;
    player.status = "observing";
  }
  for (const player of participants) {
    player.status = "playing";
    const key = ceeUnitId(player);
    let unit = units.get(key);
    if (!unit) {
      unit = {
        id: key,
        memberIds: [],
        attempts: 0,
        marks: "",
        completed: false,
        ended: false,
        deadlineAt: room.settings.timeLimit ? now + room.settings.timeLimit * 1000 : null,
      };
      units.set(key, unit);
    }
    unit.memberIds.push(player.id);
  }
  room.phase = "guessing";
  room.phaseDeadlineAt = null;
  delete room.preparationId;
  room.roundNumber++;
  room.summary = null;
  room.round = {
    id: crypto.randomUUID(),
    answer: structuredClone(answer),
    settings: structuredClone(room.settings),
    hints:
      hints === null
        ? createCEEHints(answer.summary, room.settings.useHints.length, random)
        : hints.slice(0, room.settings.useHints.length),
    units,
    participants: participants.map((player) => player.id),
    guesses: [],
    forfeits: [],
    characters: new Map([[answer.id, structuredClone(answer)]]),
    winners: [],
    syncRound: 1,
    roundStartRank: 1,
    initialCount: participants.length,
    startedAt: now,
    tagOwners: new Map(),
    pendingTagOwners: new Map(),
  };
}
/**
 * 单位里还有没有能行动的队员。只看「在线」不够：同一张标签页退房再进回到同一个玩家号，
 * 本局身份却已是观战，算进来会让全队都走了的单位一直等一个不能行动的人。
 */
export function unitHasActor(room: CEERoom, unit: CEEUnit, exceptPlayerId?: string): boolean {
  return unit.memberIds.some((id) => {
    if (id === exceptPlayerId) return false;
    const member = room.players.get(id);
    return Boolean(member?.online && member.status === "playing");
  });
}
export function getCEEUnit(room: CEERoom, player: CEEPlayerRecord): CEEUnit | undefined {
  // 参赛名单和单位成员号留给结算用，重进的旁观席没有这一局的单位。
  if (player.status === "observing" || room.players.get(player.id) !== player) return undefined;
  const unit = room.round?.units.get(ceeUnitId(player));
  return unit?.memberIds.includes(player.id) ? unit : undefined;
}
/** 结算和回放必须认同一份参赛名单。同号的新旁观席不接手原席位的身份或分数。 */
export function ceeScoringSeat(room: CEERoom, id: string): CEEScoringSeat | undefined {
  const departed = room.round?.departedSeats?.[id];
  if (departed) return departed;
  const player = room.players.get(id);
  if (!player) return undefined;
  if (room.setterPlayerId === id) return ceeSetsRound(room, player) ? player : undefined;
  return getCEEUnit(room, player) ? player : undefined;
}
/** 永久退房前留住本局归属；临时断线仍由原席位结算。 */
export function rememberDepartedCEESeat(room: CEERoom, player: CEEPlayerRecord): void {
  const { round } = room;
  if (!round || room.phase !== "guessing" || ceeScoringSeat(room, player.id) !== player) return;
  const { id, name, team, score, account } = player;
  const departed = (round.departedSeats ??= {});
  departed[id] = { id, name, team, score, account: account && { userId: account.userId } };
}
export interface CEEActionProblem {
  readonly code: string;
  readonly message: string;
}
/** 玩家此刻为什么不能作答；可以时为 null。 */
export function ceeActionProblem(room: CEERoom, player: CEEPlayerRecord): CEEActionProblem | null {
  if (room.phase !== "guessing" || !room.round)
    return { code: "INVALID_PHASE", message: "当前不在猜测阶段" };
  const unit = getCEEUnit(room, player);
  if (!player.online || !unit || unit.ended || player.status !== "playing")
    return { code: "CANNOT_GUESS", message: "你本局已结束或正在观战" };
  if (room.round.settings.syncMode && unit.completed)
    return { code: "SYNC_WAITING", message: "请等待本轮其他玩家" };
  return null;
}
export function requireCEEAction(
  room: CEERoom,
  player: CEEPlayerRecord
): { round: CEERound; unit: CEEUnit } {
  const problem = ceeActionProblem(room, player);
  if (problem) throw new AppError(problem.code, problem.message);
  return { round: room.round!, unit: getCEEUnit(room, player)! };
}
function copyUnit(room: CEERoom, unit: CEEUnit): void {
  for (const id of unit.memberIds) {
    const player = room.players.get(id);
    if (!player || player.status === "observing") continue;
    player.attempts = unit.attempts;
    player.marks = unit.marks;
    player.syncCompleted = unit.completed;
  }
}
function finishUnit(
  room: CEERoom,
  unit: CEEUnit,
  status: "exhausted" | "surrendered",
  mark: string
): void {
  unit.ended = true;
  unit.completed = true;
  unit.deadlineAt = null;
  unit.marks += mark;
  for (const id of unit.memberIds) {
    const player = room.players.get(id);
    if (player?.status === "playing") player.status = status;
  }
  copyUnit(room, unit);
}
/** 全局 BP 只拦其他玩家猜过的角色：本人重复提交不算违规，答案本身在同步与血战下豁免。 */
function rejectBannedPick(
  round: CEERound,
  player: CEEPlayerRecord,
  character: CEECharacterView
): void {
  const banned = isCharacterBanned(
    round.guesses,
    {
      playerId: player.id,
      globalPick: round.settings.globalPick,
      syncMode: round.settings.syncMode,
      nonstopMode: round.settings.nonstopMode,
      syncRound: round.syncRound,
    },
    character.id
  );
  if (banned) throw new AppError("CHARACTER_BANNED", "该角色已被其他玩家猜过");
}
/** 一次猜测的判定：只取决于猜的角色、答案与规则，不接受客户端提交的判中结果。 */
export type CEEVerdict = Pick<CEEGuess, "character" | "correct" | "partial" | "feedback">;
export function judgeCEEGuess(
  character: CEECharacterView,
  answer: CEECharacterView,
  settings: CEESettings,
  tagMode: "merged" | "byKind" = "merged"
): CEEVerdict {
  const correct = character.id === answer.id;
  const feedback = buildCEEFeedback(character, answer, settings, tagMode);
  return {
    character: {
      id: character.id,
      name: character.name,
      nameCn: character.nameCn,
      imageUrl: character.imageUrl,
    },
    correct,
    partial: !correct && feedback.sharedAppearances.length > 0,
    feedback,
  };
}
/** 猜测标记字符：猜中、命中共同作品、未命中。 */
const CORRECT_MARK = "✔";
const PARTIAL_MARK = "💡";
const WRONG_MARK = "❌";
function guessMark(guess: CEEGuess): string {
  if (guess.correct) return CORRECT_MARK;
  return guess.partial ? PARTIAL_MARK : WRONG_MARK;
}
/** 比赛线索不给共同作品：对全房公开的猜测进度里，命中共同作品也按未命中显示。 */
export const withholdPartialMarks = (marks: string): string =>
  marks.replaceAll(PARTIAL_MARK, WRONG_MARK);
/** 标签 BP：本次命中的标签登记给本单位；同步模式先挂起，轮末统一并入全局所有者。 */
function registerMatchedTags(round: CEERound, unit: CEEUnit, feedback: CEEFeedback): void {
  const owners = round.settings.syncMode ? round.pendingTagOwners : round.tagOwners;
  for (const tag of feedback.tags.filter((tag) => tag.matched)) {
    if (round.tagOwners.has(tag.text)) continue;
    const existing = owners.get(tag.text) ?? new Set<string>();
    unit.memberIds.forEach((id) => existing.add(id));
    owners.set(tag.text, existing);
  }
}
/** 单位下一次行动截止：同步模式不单独计时，等全轮完成后统一推进。 */
function nextUnitDeadlineAt(settings: CEESettings, now: number): number | null {
  if (settings.syncMode) return null;
  return settings.timeLimit ? now + settings.timeLimit * 1000 : null;
}
/** 队员本局状态：猜中者记 solved，同队其余记 teamWon。 */
function markUnitSolved(room: CEERoom, unit: CEEUnit, player: CEEPlayerRecord): void {
  for (const id of unit.memberIds) {
    const member = room.players.get(id);
    if (member?.status === "playing") member.status = id === player.id ? "solved" : "teamWon";
  }
}
/** 猜中者入榜：名次与基础分按模式冻结，血战即时加分、普通模式留到结算统一记分。 */
function awardCEEWinner(
  room: CEERoom,
  player: CEEPlayerRecord,
  round: CEERound,
  unit: CEEUnit
): void {
  unit.ended = true;
  unit.deadlineAt = null;
  const rank = round.settings.syncMode ? round.roundStartRank : round.winners.length + 1;
  const base = round.settings.nonstopMode ? Math.max(1, round.initialCount - rank + 1) : 2;
  const score = calculateCEEWinnerScore(unit.attempts, round.settings.maxAttempts, base);
  const detail: CEEScoreDetail = {
    playerId: player.id,
    playerName: player.name,
    ...score,
    partial: 0,
    setter: 0,
    reason: "猜中角色",
    rank,
  };
  round.winners.push({
    playerId: player.id,
    unitId: unit.id,
    attempts: unit.attempts,
    rank,
    detail,
  });
  if (round.settings.nonstopMode) player.score += detail.score;
  markUnitSolved(room, unit, player);
}
export function applyCEEGuess(
  room: CEERoom,
  player: CEEPlayerRecord,
  character: CEECharacterView,
  now: number
): CEEGuess {
  const { round } = requireCEEAction(room, player);
  rejectBannedPick(round, player, character);
  const guess: CEEGuess = {
    id: crypto.randomUUID(),
    playerId: player.id,
    playerName: player.name,
    ...judgeCEEGuess(character, round.answer, round.settings),
    syncRound: round.syncRound,
    createdAt: now,
  };
  recordCEEGuess(room, player, guess, now);
  return guess;
}
/** 记下一次判定好的猜测并推进回合；锦标赛重放日志时直接从这里进来，不再判一遍。 */
export function recordCEEGuess(
  room: CEERoom,
  player: CEEPlayerRecord,
  guess: CEEGuess,
  now: number
): void {
  const { round, unit } = requireCEEAction(room, player);
  round.guesses.push(guess);
  unit.attempts++;
  unit.marks += guessMark(guess);
  if (round.settings.tagBan) registerMatchedTags(round, unit, guess.feedback);
  unit.completed = true;
  unit.deadlineAt = guess.correct ? null : nextUnitDeadlineAt(round.settings, now);
  if (guess.correct) awardCEEWinner(room, player, round, unit);
  else if (unit.attempts >= round.settings.maxAttempts) finishUnit(room, unit, "exhausted", "💀");
  copyUnit(room, unit);
  advanceCEERound(room, now);
}
export function surrenderCEE(room: CEERoom, player: CEEPlayerRecord, now: number): void {
  if (room.phase !== "guessing" || !room.round)
    throw new AppError("INVALID_PHASE", "当前不在猜测阶段");
  const unit = getCEEUnit(room, player);
  if (!unit || unit.ended) throw new AppError("CANNOT_SURRENDER", "你本局已结束或正在观战");
  finishUnit(room, unit, "surrendered", "🏳️");
  room.round.forfeits.push({
    at: now,
    kind: "surrender",
    playerIds: [...unit.memberIds],
    used: 0,
  });
  advanceCEERound(room, now);
}
/** 超时到点：按在线队员数计次并推进回合，返回是否改动了房间可见状态。 */
export function tickCEERound(room: CEERoom, now: number): boolean {
  const round = room.round;
  if (room.phase !== "guessing" || !round) return false;
  let changed = false;
  for (const unit of round.units.values()) {
    if (unit.ended || unit.deadlineAt === null || now < unit.deadlineAt) continue;
    const online = unit.memberIds.filter(
      (id) => room.players.get(id)?.online && room.players.get(id)?.status === "playing"
    ).length;
    if (!online) {
      unit.deadlineAt = null;
      changed = true;
      continue;
    }
    // 队伍超时按在线队员数扣除，计数最多达到本局上限。
    const used = Math.min(online, round.settings.maxAttempts - unit.attempts);
    unit.attempts += used;
    unit.marks += "⏱️".repeat(used);
    round.forfeits.push({ at: now, kind: "timeout", playerIds: [...unit.memberIds], used });
    unit.completed = true;
    unit.deadlineAt = round.settings.syncMode ? null : now + round.settings.timeLimit * 1000;
    if (unit.attempts >= round.settings.maxAttempts) finishUnit(room, unit, "exhausted", "💀");
    copyUnit(room, unit);
    changed = true;
  }
  return advanceCEERound(room, now) || changed;
}
export function advanceCEERound(room: CEERoom, now: number): boolean {
  const round = room.round;
  if (room.phase !== "guessing" || !round) return false;
  const unfinished = [...round.units.values()].filter((unit) => !unit.ended);
  const active = unfinished.filter((unit) => unitHasActor(room, unit));
  const syncComplete = active.every((unit) => unit.completed);
  if (
    !unfinished.length ||
    (!round.settings.nonstopMode &&
      round.winners.length &&
      (!round.settings.syncMode || syncComplete))
  ) {
    return settleCEERound(room);
  }
  // 临时断线保留未结束席位，等待重连或房间离线清理；刷新页面不能直接判负。
  if (!active.length) return false;
  if (!round.settings.syncMode || !syncComplete) return false;
  startNextSyncRound(room, round, active, now);
  return true;
}
/** 同步轮全部完成：把待定标签并入所有者，进入下一同步轮并重置各单位的行动状态。 */
function startNextSyncRound(room: CEERoom, round: CEERound, active: CEEUnit[], now: number): void {
  for (const [tag, owners] of round.pendingTagOwners) {
    for (const unit of active) unit.memberIds.forEach((id) => owners.add(id));
    round.tagOwners.set(tag, owners);
  }
  round.pendingTagOwners.clear();
  round.syncRound++;
  round.roundStartRank = round.winners.length + 1;
  for (const unit of round.units.values()) {
    if (unit.ended) continue;
    unit.completed = false;
    unit.deadlineAt = round.settings.timeLimit ? now + round.settings.timeLimit * 1000 : null;
    copyUnit(room, unit);
  }
}
const emptyScoreDetail = (playerId: string, playerName: string): CEEScoreDetail => ({
  playerId,
  playerName,
  score: 0,
  base: 0,
  firstGuess: 0,
  quickGuess: 0,
  partial: 0,
  setter: 0,
  reason: "",
});
/** 每位参与者先记一行零分明细，之后各步骤往里加分。 */
function initScores(room: CEERoom, round: CEERound): Map<string, CEEScoreDetail> {
  const scores = new Map<string, CEEScoreDetail>();
  for (const id of round.participants) {
    const player = ceeScoringSeat(room, id);
    if (player) scores.set(id, emptyScoreDetail(id, player.name));
  }
  return scores;
}
/** 胜者入账：明细取猜中时已算好的结果；血战在结算时不再累计到总分。 */
function applyWinnerScores(
  room: CEERoom,
  round: CEERound,
  scores: Map<string, CEEScoreDetail>
): void {
  for (const winner of round.winners) {
    scores.set(winner.playerId, winner.detail);
    const player = ceeScoringSeat(room, winner.playerId);
    if (player && !round.settings.nonstopMode) player.score += winner.detail.score;
  }
}
/** 共同作品分：每个单位里先选最早命中共同作品的队员，再排除本人实际猜中的情况。 */
function awardSharedAppearancePoint(
  room: CEERoom,
  round: CEERound,
  scores: Map<string, CEEScoreDetail>
): void {
  for (const unit of round.units.values()) {
    const hits = unit.memberIds
      .map((id) => ({
        id,
        position: round.guesses.findIndex((guess) => guess.playerId === id && guess.partial),
      }))
      .filter((hit) => hit.position >= 0 && scores.has(hit.id))
      .sort((a, b) => a.position - b.position);
    const winner = hits[0];
    if (winner && !round.winners.some((correct) => correct.playerId === winner.id)) {
      const player = ceeScoringSeat(room, winner.id);
      if (player) player.score++;
      const detail = scores.get(winner.id)!;
      detail.score++;
      detail.partial = 1;
      detail.reason = "猜中共同作品";
    }
  }
}
/** 出题人得分与明细。 */
function scoreSetter(room: CEERoom, round: CEERound, scores: Map<string, CEEScoreDetail>): void {
  const setter = room.setterPlayerId ? ceeScoringSeat(room, room.setterPlayerId) : undefined;
  if (!setter) return;
  const result = calculateCEESetterScore({
    nonstop: round.settings.nonstopMode,
    totalPlayers: round.initialCount,
    winnerCount: round.winners.length,
    firstWinnerAttempts: round.winners[0]?.attempts ?? 0,
    maxAttempts: round.settings.maxAttempts,
    bigWinnerScore: round.winners.find((winner) => winner.detail.firstGuess > 0)?.detail.score ?? 0,
  });
  setter.score += result.score;
  scores.set(setter.id, {
    ...emptyScoreDetail(setter.id, setter.name),
    score: result.score,
    setter: result.score,
    reason: result.reason,
  });
}
export function settleCEERound(room: CEERoom): boolean {
  const round = room.round;
  if (!round || room.phase !== "guessing") return false;
  const scores = initScores(room, round);
  applyWinnerScores(room, round, scores);
  awardSharedAppearancePoint(room, round, scores);
  scoreSetter(room, round, scores);
  room.summary = {
    answer: structuredClone(round.answer),
    scores: [...scores.values()],
    guesses: structuredClone(round.guesses),
    winners: round.winners.map((winner) => ({
      playerId: winner.playerId,
      rank: winner.rank,
      score: winner.detail.score,
    })),
  };
  room.phase = "settled";
  room.phaseDeadlineAt = null;
  for (const unit of round.units.values()) unit.deadlineAt = null;
  return true;
}
