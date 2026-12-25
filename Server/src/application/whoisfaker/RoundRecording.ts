import { NOOP_GAME_RECORDER, type GameRecordEvent } from "../../domain/GameRecord";
import type {
  GameRound,
  RoundRecordRef,
  RoundSummary,
  WhoIsFakerRoomRecord,
} from "../../shared/Index";
import type { WhoIsFakerContext } from "./Context";

/**
 * 结算快照转成对局记录：摘要放胜负与词对，时间线按时间合并发言与全局历史。
 * 名字给后台直接念，席位编号给回放把事件对到座位上；离场的人已不在房里，名字从他的发言里取。
 */
export const recordRound = (
  ctx: WhoIsFakerContext,
  room: WhoIsFakerRoomRecord,
  round: GameRound,
  summary: RoundSummary
): RoundRecordRef | null => {
  const startedAt = ctx.roundStartedAtById.get(round.id) ?? ctx.now();
  ctx.roundStartedAtById.delete(round.id);
  const deltas = new Map(summary.awardedScores.map((item) => [item.playerId, item.delta]));
  const spoken = new Map(summary.descriptions.map((item) => [item.playerId, item.playerName]));
  const nameOf = (playerId: string) =>
    room.players[playerId]?.name ?? spoken.get(playerId) ?? playerId;
  const timeline: GameRecordEvent[] = [
    ...summary.descriptions.map((item) => ({
      at: item.createdAt,
      type: "description",
      playerId: item.playerId,
      name: item.playerName,
      kind: item.kind,
      text: item.text,
      cycle: item.cycle,
      order: item.order,
      tieBreakIndex: item.tieBreakIndex,
      supplementIndex: item.supplementIndex,
    })),
    ...(summary.history ?? []).map((entry): GameRecordEvent => {
      switch (entry.kind) {
        case "vote":
          return {
            at: entry.createdAt,
            type: "vote",
            day: entry.day,
            tieBreak: entry.tieBreak ?? false,
            votes: entry.votes.map((vote) => ({ ...vote })),
            eliminated: entry.eliminatedPlayerIds.map(nameOf),
            eliminatedIds: [...entry.eliminatedPlayerIds],
            tieBreakCandidateIds: entry.tieBreakCandidateIds,
          };
        case "night":
          return {
            at: entry.createdAt,
            type: "night",
            day: entry.day,
            actions: entry.actions.map((action) => ({ ...action })),
            eliminated: entry.eliminatedPlayerIds.map(nameOf),
            eliminatedIds: [...entry.eliminatedPlayerIds],
          };
        case "blankGuess":
          return {
            at: entry.createdAt,
            type: "blankGuess",
            day: entry.day,
            playerId: entry.playerId,
            name: nameOf(entry.playerId),
            guessedWords: [...entry.guessedWords],
            success: entry.success,
            reason: entry.reason,
            reviewed: entry.reviewed,
          };
        case "removal":
          return {
            at: entry.createdAt,
            type: "removal",
            day: entry.day,
            playerId: entry.playerId,
            name: nameOf(entry.playerId),
            reason: entry.reason,
          };
      }
    }),
  ].sort((left, right) => left.at - right.at);
  return (ctx.options.gameRecorder ?? NOOP_GAME_RECORDER).record({
    game: "faker",
    roomId: room.id,
    roomCreatedAt: room.createdAt,
    roundNumber: room.roundCount ?? 1,
    startedAt,
    endedAt: ctx.now(),
    players: Object.keys(round.assignments).flatMap((playerId) => {
      const player = room.players[playerId];
      return player
        ? [
            {
              playerId,
              userId: player.account?.userId ?? null,
              name: player.name,
              score: deltas.get(playerId) ?? 0,
            },
          ]
        : [];
    }),
    summary: {
      winner: summary.winner,
      reason: summary.reason,
      words: summary.words ?? null,
      questioner: round.questionerPlayerId ? nameOf(round.questionerPlayerId) : null,
      questionerId: round.questionerPlayerId,
      roles: summary.revealedRoles.map((item) => ({
        playerId: item.playerId,
        name: nameOf(item.playerId),
        role: item.role,
        total: room.players[item.playerId]?.score,
      })),
      revealRoleOnDeath: room.settings.revealRoleOnDeath,
      days: round.day,
    },
    timeline,
  });
};
