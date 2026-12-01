import type { GameRecordEvent, RecordedGame } from "../domain/GameRecord";
import type {
  StoredGameRecordDetail,
  StoredGameRecordRound,
} from "../infrastructure/db/GameRecordRepository";
import type { GameReplay } from "../shared/Index";
import { isRecord } from "../shared/Json";
import { ceeGuessResultLabel } from "../shared/CEEGuessResult";
import { SONG_ATTEMPT_LABELS } from "../shared/SonGuessrValues";
import {
  ABSTAIN_TARGET_ID,
  FAKER_ROLE_LABELS,
  FAKER_WINNER_LABELS,
  FAKER_REMOVAL_REASON_TEXT,
} from "../shared/WhoIsFakerValues";

type ReplayRound = GameReplay["rounds"][number];
type ReplayEvent = ReplayRound["events"][number];
type JsonObject = Record<string, unknown>;

const text = (value: unknown) => (typeof value === "string" ? value : "");
const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
const objects = (value: unknown): JsonObject[] =>
  Array.isArray(value) ? value.filter(isRecord) : [];
const localizedName = (value: unknown) =>
  isRecord(value) ? text(value.nameCn) || text(value.name) : "";

function label(key: unknown, labels: Record<string, string>): string {
  return typeof key === "string" && Object.hasOwn(labels, key) ? labels[key]! : "";
}

function roundResult(
  game: RecordedGame,
  summary: JsonObject,
  publicName: (value: unknown) => string
): string {
  if (game === "faker") {
    const winner = label(summary.winner, FAKER_WINNER_LABELS);
    const words = isRecord(summary.words) ? summary.words : {};
    const roles = objects(summary.roles).flatMap(({ name, role }) => {
      const title = label(role, FAKER_ROLE_LABELS);
      return title ? [`${publicName(name)}（${title}）`] : [];
    });
    return [
      winner,
      text(summary.reason),
      text(words.civilianWord) && `平民词「${text(words.civilianWord)}」`,
      text(words.undercoverWord) && `卧底词「${text(words.undercoverWord)}」`,
      roles.join("、"),
    ]
      .filter(Boolean)
      .join(" · ");
  }
  if (game === "song") {
    const song = isRecord(summary.song) ? summary.song : {};
    const track = [text(song.title), text(song.artist)].filter(Boolean).join(" - ");
    const anime = localizedName(summary.anime);
    const guessAnime = summary.questionType === "anime";
    const answer = guessAnime ? anime : track;
    return [
      summary.skipped === true ? "本轮已跳过" : "",
      answer && `答案「${answer}」`,
      guessAnime && track ? `题曲「${track}」` : "",
    ]
      .filter(Boolean)
      .join(" · ");
  }
  const answer = localizedName(summary.answer);
  const winners = objects(summary.winners).map(({ name }) => publicName(name));
  return [answer && `答案「${answer}」`, winners.length && `猜中：${winners.join("、")}`]
    .filter(Boolean)
    .join(" · ");
}

function withEliminations(
  actions: string[],
  eliminated: unknown,
  publicName: (value: unknown) => string,
  empty: string
): string {
  if (Array.isArray(eliminated)) {
    const names = strings(eliminated).map(publicName);
    actions.push(names.length ? `${names.join("、")} 出局` : empty);
  }
  return actions.join("；");
}

// 旧记录里的离场人名可能由生产方退回成座位 ID。复盘只从当轮名单解析这类字段。
function fakerEvent(
  event: GameRecordEvent,
  names: ReadonlyMap<string, string>,
  publicName: (value: unknown) => string
): Pick<ReplayEvent, "title" | "detail"> | null {
  const seatName = (id: unknown) => names.get(text(id)) ?? "已离场玩家";
  const day = typeof event.day === "number" ? `第 ${event.day} 天 · ` : "";
  switch (event.type) {
    case "description": {
      const kind = label(event.kind, {
        description: "发言",
        supplement: "补充发言",
        tieBreak: "平票发言",
      });
      return {
        title: [text(event.name), kind || "发言"].filter(Boolean).join(" · "),
        detail: text(event.text),
      };
    }
    case "vote": {
      const votes = objects(event.votes).map(({ voterId, targetId }) =>
        targetId === ABSTAIN_TARGET_ID
          ? `${seatName(voterId)} 弃票`
          : `${seatName(voterId)} 投给 ${seatName(targetId)}`
      );
      const empty =
        Array.isArray(event.votes) && !event.votes.length ? "无人投票，无人出局" : "无人出局";
      return {
        title: day + (event.tieBreak === true ? "平票 PK 投票" : "投票"),
        detail: withEliminations(votes, event.eliminated, publicName, empty),
      };
    }
    case "night": {
      const actions = objects(event.actions).map(({ actorId, actorRole, targetId }) => {
        const role = label(actorRole, FAKER_ROLE_LABELS);
        const actor = seatName(actorId) + (role ? `（${role}）` : "");
        return targetId ? `${actor} 对 ${seatName(targetId)} 出刀` : `${actor} 未行动`;
      });
      return {
        title: day + "夜晚行动",
        detail: withEliminations(actions, event.eliminated, publicName, "平安夜，无人出局"),
      };
    }
    case "blankGuess": {
      const words = strings(event.guessedWords).join("、");
      const result = typeof event.success === "boolean" ? (event.success ? "猜中" : "未猜中") : "";
      return {
        title: day + "白板猜词",
        detail: [publicName(event.name), words, result].filter(Boolean).join(" · "),
      };
    }
    case "removal": {
      const reason = label(event.reason, FAKER_REMOVAL_REASON_TEXT);
      return {
        title: day + "离场",
        detail: [publicName(event.name), reason].filter(Boolean).join(" · "),
      };
    }
    default:
      return null;
  }
}

function guessEvent(
  game: "cee" | "song",
  event: GameRecordEvent
): Pick<ReplayEvent, "title" | "detail"> | null {
  if (event.type !== "guess") return null;
  const name = text(event.name);
  const result =
    game === "song"
      ? label(event.result, SONG_ATTEMPT_LABELS)
      : typeof event.correct === "boolean"
        ? ceeGuessResultLabel(event.correct, event.partial === true)
        : "";
  return {
    title: [name, result || "猜测"].filter(Boolean).join(" · "),
    detail:
      game === "song"
        ? [text(event.song), text(event.anime)].filter(Boolean).join(" · ")
        : text(event.character),
  };
}

function projectRound(game: RecordedGame, round: StoredGameRecordRound): ReplayRound {
  const names = new Map(round.players.map(({ playerId, name }) => [playerId, name]));
  const roster = new Set(names.values());
  const publicName = (value: unknown) => (roster.has(text(value)) ? text(value) : "已离场玩家");
  const startedAt = round.startedAt.getTime();
  const events: ReplayEvent[] = [];
  for (const event of round.timeline) {
    if (!isRecord(event) || !Number.isFinite(event.at)) continue;
    if (event.type === "truncated") {
      // 若单条事件已经超过记录上限，写入侧会用零作为空前缀的时间戳。
      events.push({
        at: event.at || startedAt,
        title: "后续记录已截断",
        detail: typeof event.omitted === "number" ? `未收录 ${event.omitted} 条事件` : "",
      });
      continue;
    }
    const view = game === "faker" ? fakerEvent(event, names, publicName) : guessEvent(game, event);
    if (view) events.push({ at: event.at, ...view });
  }
  return {
    number: round.number,
    startedAt,
    endedAt: round.endedAt.getTime(),
    events: events.sort((a, b) => a.at - b.at),
    result: roundResult(game, round.summary, publicName) || "本回合已结算",
    scores: round.players.map(({ name, score }) => ({ name, score })),
  };
}

/** 回合参赛身份在结算时确定；房间累计名单不能授予其他回合的查看权。 */
export function projectGameReplay(
  record: Pick<StoredGameRecordDetail, "game" | "roomId" | "rounds">,
  userId: string
): GameReplay | null {
  if (!userId) return null;
  const rounds = record.rounds
    .filter((round) => round.players.some((player) => player.userId === userId))
    .map((round) => projectRound(record.game, round));
  return rounds.length ? { game: record.game, roomId: record.roomId, rounds } : null;
}
