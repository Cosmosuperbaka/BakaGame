import { bannedCharacterIdsFor, maskGuessTags } from "../domain/CEEPickRules";
import type { CEEGuess, CEEPrivateState, CEERoomSnapshot } from "../shared/CEE";
import type { PlayerAccount } from "../shared/Model";
import type { CEEOriginalChatRoom, CEEOriginalSession } from "./CEEOriginalModel";

/** 原版房的显示名：房名优先，其次用房主名拼；两样都没有时给通用称谓，不让大厅出现只剩后缀的名字。 */
export const originalRoomDisplayName = (roomName: string, hostName: string): string =>
  roomName || (hostName ? `${hostName}的房间` : "原版房间");

export function originalPrivateState(session: CEEOriginalSession): CEEPrivateState {
  const playerId = session.socket.id || "";
  const me = session.players.find((player) => player.id === playerId);
  const watching =
    !!me &&
    (me.membership === "spectator" ||
      me.isSetter ||
      me.temporaryObserver ||
      ["solved", "teamWon", "exhausted", "surrendered"].includes(me.status));
  const ended = session.phase === "settled";
  // 上游还会等旁观者准备，但他们和掉线席位都不能凑足开局人数。
  const enoughPlayers =
    session.players.filter((player) => player.online && player.membership === "active").length >= 2;
  const ownCorrect = session.guesses.some((guess) => guess.playerId === playerId && guess.correct);
  const teamIds = new Set(
    session.players
      .filter(
        (player) =>
          player.id === playerId ||
          (me?.team !== null && me?.team !== undefined && player.team === me.team)
      )
      .map((player) => player.id)
  );
  const visibleGuesses = session.guesses.filter(
    (guess) => watching || ended || teamIds.has(guess.playerId)
  );
  const guesses: CEEGuess[] = visibleGuesses.map((guess) =>
    maskGuessTags(guess, (tagText) => {
      const revealers = session.bannedTags.get(tagText);
      return !watching && !ended && !!revealers && ![...revealers].some((id) => teamIds.has(id));
    })
  );
  const remaining = Math.max(0, session.settings.maxAttempts - (me?.attempts || 0));
  const canGuess =
    !!me &&
    session.confirmed &&
    session.socket.connected &&
    session.phase === "guessing" &&
    !watching &&
    !ownCorrect &&
    (!session.settings.syncMode || !me.syncCompleted);
  const bannedCharacterIds = bannedCharacterIdsFor(session.guesses, {
    playerId,
    globalPick: session.settings.globalPick,
    syncMode: session.settings.syncMode,
    nonstopMode: session.settings.nonstopMode,
    syncRound: session.syncRound,
  });
  return {
    playerId,
    canGuess,
    canSurrender: session.phase === "guessing" && !!me && !watching && !ownCorrect,
    // 手动出题开始后先进入本服务端的选人阶段，出题人不必准备，与增强房同口径。
    canStart:
      !!me?.isHost &&
      enoughPlayers &&
      ["waiting", "settled"].includes(session.phase) &&
      (session.settings.answerMode === "manual" ||
        session.players.every((player) => player.isHost || player.ready || !player.online)),
    canSetAnswer: enoughPlayers && session.phase === "answering" && session.setterId === playerId,
    setterCandidateIds:
      enoughPlayers &&
      session.confirmed &&
      session.socket.connected &&
      me?.isHost &&
      session.phase === "choosingSetter"
        ? session.players.filter((player) => player.online).map((player) => player.id)
        : [],
    guesses,
    answer: watching || ended ? session.answer : null,
    hints: session.hints.filter(
      (_, index) =>
        session.settings.useHints[index] > 0 &&
        (watching || ended || remaining <= session.settings.useHints[index])
    ),
    imageHintAvailable:
      !!session.answer &&
      session.settings.useImageHint > 0 &&
      remaining <= session.settings.useImageHint,
    imageHintLevel: remaining,
    deadlineAt: canGuess ? session.deadlineAt : null,
    bannedCharacterIds,
    spectatePending: false,
  };
}

export function originalSnapshot(
  session: CEEOriginalSession,
  accounts: ReadonlyMap<string, PlayerAccount>,
  chatRoom?: CEEOriginalChatRoom
): CEERoomSnapshot {
  return {
    roomId: session.alias,
    source: "original",
    name: originalRoomDisplayName(
      session.roomName,
      session.players.find((player) => player.isHost)?.name ?? ""
    ),
    visibility: session.isPublic ? "public" : "private",
    hasPassword: false,
    allowSpectators: true,
    // 原版客户端可解密答案是上游协议局限，这类房间不宣称答案保密，因而不提供反作弊开关。
    bakaAntiCheat: false,
    hostPlayerId: session.players.find((player) => player.isHost)?.id || "",
    phase: session.phase,
    settings: session.settings,
    players: session.players.map(
      ({
        isHost: _host,
        isSetter: _setter,
        temporaryObserver: _temporary,
        note: _note,
        ...player
      }) => ({
        ...player,
        account: accounts.get(player.id),
        status: session.guesses.some((guess) => guess.playerId === player.id && guess.correct)
          ? "solved"
          : player.status,
      })
    ),
    roundNumber: session.roundNumber,
    syncRound: session.syncRound,
    setterPlayerId: session.setterId,
    phaseDeadlineAt: null,
    chat: chatRoom?.chat || [],
    roundSummary: session.roundSummary,
    upstreamConnected: session.confirmed && session.socket.connected,
    spectateRequests: [],
  };
}
