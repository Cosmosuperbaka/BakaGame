import { createHash, randomUUID } from "node:crypto";
import { buildCEEFeedback, createCEEHints } from "../domain/CEERules";
import {
  decodeOriginalCharacter,
  originalArray,
  originalCharacter,
  originalNumber,
  originalObject,
  originalPlayers,
  originalSettings,
  originalString,
  originalStrings,
  type CEEOriginalCharacter,
} from "../infrastructure/CEEOriginalProtocol";
import type { CEEGuess } from "../shared/CEE";
import { chatRoomOf, hearNotes } from "./CEEOriginalChat";
import {
  cancelPreparation,
  publish,
  reasonOf,
  revoke,
  type CEEOriginalContext,
} from "./CEEOriginalContext";
import {
  applyOriginalEvent,
  ORIGINAL_EVENTS,
  type CEEOriginalEventHost,
} from "./CEEOriginalEvents";
import type { CEEOriginalSession } from "./CEEOriginalModel";
import { CEEOriginalRoundData } from "./CEEOriginalRoundData";
import {
  isCurrentRound,
  ownsPreparation,
  roundData,
  supplementAnswer,
} from "./CEEOriginalRoundFlow";

export function listenToUpstream(ctx: CEEOriginalContext, session: CEEOriginalSession): void {
  const host: CEEOriginalEventHost = {
    publish: (target, calibration) => publish(ctx, target, calibration),
    revoke: (target, reason, notify, kicked) => revoke(ctx, target, reason, notify, kicked),
    ownsPreparation: (target, operation) => ownsPreparation(ctx, target, operation),
    cancelPreparation: (target) => cancelPreparation(target),
    gameStarted: (target, payload) => gameStarted(ctx, target, payload),
    updateHistory: (target, value) => updateHistory(ctx, target, value),
    hearNotes: (target) => hearNotes(ctx, target),
    settleChatRound: (target) => {
      const round = ctx.chats.get(target.roomId)?.round;
      if (round?.id === target.roundKey) round.phase = "settled";
    },
    peersInRoom: (roomId) => [...ctx.sessions.values()].filter((peer) => peer.roomId === roomId),
  };
  for (const event of ORIGINAL_EVENTS) {
    session.socket.on(event, (value) => {
      try {
        applyOriginalEvent(event, session, value === undefined ? {} : originalObject(value), host);
        publish(ctx, session);
      } catch (error) {
        // 只记原因类别，不记载荷与密钥：区分密钥配错、载荷形状变化与其他异常。
        ctx.options.logger?.warn("原版房间状态转换失败", { event, reason: reasonOf(error) });
        revoke(ctx, session, "原版返回的房间状态无法解析，请重新加入");
      }
    });
  }
  session.socket.on("disconnect", () => revoke(ctx, session, "原版连接已中断，请重新加入房间"));
}

function gameStarted(
  ctx: CEEOriginalContext,
  session: CEEOriginalSession,
  payload: Record<string, unknown>
): void {
  const characterKey = createHash("sha256").update(JSON.stringify(payload.character)).digest("hex");
  const source = decodeOriginalCharacter(
    payload.character,
    ctx.options.aesSecret!,
    ctx.options.imageBase
  );
  const answer = source.view;
  const settings = originalSettings(payload.settings, session.settings.answerMode);
  const chat = chatRoomOf(ctx, session.roomId);
  const previous = chat.round;
  const crossedEnd =
    previous?.phase === "settled" &&
    session.roundKey === previous.id &&
    session.phase !== "guessing";
  if (
    previous &&
    characterKey !== previous.characterKey &&
    chat.seenRoundKeys.has(characterKey) &&
    !crossedEnd
  )
    return;
  // 旧连接的快照只能追上已确认的新局，不能把共享房间退回旧载荷。
  if (
    previous &&
    session.roundKey &&
    session.roundKey !== previous.id &&
    characterKey !== previous.characterKey
  )
    return;
  const nextRound = !previous || characterKey !== previous.characterKey || crossedEnd;
  if (nextRound)
    chat.round = {
      id: randomUUID(),
      number: (previous?.number ?? 0) + 1,
      characterKey,
      phase: "guessing",
      hints: Array.isArray(payload.hints)
        ? originalStrings(payload.hints)
        : createCEEHints(answer.summary, settings.useHints.length, Math.random),
      data: new CEEOriginalRoundData(
        ctx.options.data,
        ctx.supplementQueue,
        source,
        originalObject(payload.settings).commonTags === true && settings.characterTagNum > 0
      ),
    };
  const round = chat.round!;
  chat.seenRoundKeys.set(characterKey, round.number);
  const key = round.id;
  const isNew = session.roundKey !== key;
  session.settings = settings;
  session.answer = round.data.answerView;
  cancelPreparation(session);
  delete session.choosingSetterFrom;
  session.phase = "guessing";
  session.setterId = null;
  session.players = originalPlayers(payload.players, session.phase, session.syncRound);
  if (typeof payload.isPublic === "boolean") session.isPublic = payload.isPublic;
  const me = session.players.find((player) => player.id === session.socket.id);
  if (me && payload.isAnswerSetter === true) me.isSetter = true;
  session.setterId = session.players.find((player) => player.isSetter)?.id || null;
  if (isNew) {
    session.roundNumber = round.number;
    session.syncRound = 1;
    session.roundKey = key;
    session.guesses = [];
    session.bannedTags.clear();
    session.winners = [];
    session.roundSummary = null;
    session.deadlineAt = null;
  }
  session.hints = round.hints;
  void supplementAnswer(ctx, session)
    .then(() => publish(ctx, session))
    .catch(() => {
      if (isCurrentRound(ctx, session, key))
        ctx.options.logger?.warn("原版答案标签读取失败", { roomId: session.roomId });
    });
}

// 上游会重发整份历史。只保留补查失败的原始视图，下一次收到同一条猜测时最多再试一次。
const failedSupplements = new WeakMap<CEEGuess, CEEOriginalCharacter>();

function updateHistory(ctx: CEEOriginalContext, session: CEEOriginalSession, value: unknown): void {
  if (!session.answer) return;
  const previous = new Map(session.guesses.map((guess) => [guess.id, guess]));
  const shared = isCurrentRound(ctx, session) ? roundData(ctx, session) : null;
  const key = session.roundKey;
  const settings = session.settings;
  const answer = shared?.answerView ?? session.answer;
  // 先给出已确定的线索，答案标签未到时不能把本可命中的角色标签先判灰。
  const initialSettings = shared?.awaitingAnswerTags
    ? { ...settings, characterTagNum: 0 }
    : settings;
  const updates: { guess: CEEGuess; source: CEEOriginalCharacter; retry?: boolean }[] = [];
  const now = ctx.now();
  /** 每条猜测是那个人的第几次。 */
  const nth = new Map<CEEGuess, number>();
  const guesses = originalArray(value).flatMap((value) => {
    const history = originalObject(value);
    const username = originalString(history.username);
    const guessAt = (value: unknown, index: number): CEEGuess => {
      const raw = originalObject(value);
      const playerId =
        originalString(raw.playerId) ||
        session.players.find((player) => player.name === username)?.id ||
        "";
      const id = `${session.roundNumber}:${playerId}:${index}`;
      const existing = previous.get(id);
      if (existing) {
        const retry = failedSupplements.get(existing);
        if (retry && shared) {
          failedSupplements.delete(existing);
          updates.push({ guess: existing, source: retry, retry: true });
        }
        return existing;
      }
      const source = originalCharacter(raw.guessData, ctx.options.imageBase);
      const frozen = shared?.freezeGuess(source) ?? source;
      const character = frozen.view;
      const guess: CEEGuess = {
        id,
        playerId,
        playerName: originalString(raw.playerName) || username,
        character: {
          id: character.id,
          name: character.name,
          nameCn: character.nameCn,
          imageUrl: character.imageUrl,
        },
        correct: raw.isCorrect === true,
        partial: raw.isPartialCorrect === true,
        syncRound: originalNumber(raw.round, session.syncRound),
        createdAt: shared?.guessedAt(username, index, now) ?? now,
        feedback: buildCEEFeedback(character, answer, initialSettings),
      };
      updates.push({ guess, source: frozen });
      return guess;
    };
    return originalArray(history.guesses).map((value, index) => {
      const guess = guessAt(value, index);
      nth.set(guess, index);
      return guess;
    });
  });
  // 上游按人分组，全场要按先后看。中途进来时一次收到的那些没有时间可分，按轮次与各人第几次交错排。
  session.guesses = guesses.sort(
    (a, b) => a.createdAt - b.createdAt || a.syncRound - b.syncRound || nth.get(a)! - nth.get(b)!
  );
  // 追上整局历史时只补发一次，单个角色的查询失败不挡住其他角色的反馈。
  if (!shared || !updates.length) return;
  const completedAnswer = supplementAnswer(ctx, session);
  const tasks = updates.map(async ({ guess, source, retry }) => {
    const [character, target] = await Promise.all([
      shared.supplement(source),
      completedAnswer,
    ]).catch((error: unknown) => {
      if (!retry && isCurrentRound(ctx, session, key) && session.guesses.includes(guess))
        failedSupplements.set(guess, source);
      throw error;
    });
    if (!isCurrentRound(ctx, session, key) || !session.guesses.includes(guess)) return;
    guess.feedback = buildCEEFeedback(character, target, settings);
  });
  void Promise.allSettled(tasks).then((results) => {
    if (!isCurrentRound(ctx, session, key)) return;
    if (results.some((result) => result.status === "rejected"))
      ctx.options.logger?.warn("原版猜测标签读取失败", { roomId: session.roomId });
    publish(ctx, session);
  });
}
