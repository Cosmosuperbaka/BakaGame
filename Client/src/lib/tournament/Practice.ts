import type {
  CEETournamentEntrantView,
  CEETournamentMatchEntry,
  CEETournamentMatchView,
  CEETournamentPayload,
  CEETournamentPracticeEntry,
  CEETournamentPracticeView,
  CEETournamentSeatView,
} from "@bakagame/shared";
import { antiCheatMessage, isLoginRequiredCode } from "@/lib/AntiCheatCopy";
import { isProtocolError } from "@/lib/WebsocketClient";
import { ceeErrorMessage, useCEEStore } from "@/stores/UseCEEStore";
import { isVacantSeat } from "./Live";
import { matchName, type MatchName } from "./Locate";

// ==================== 练习房纯派生与错误文案 ====================

type PracticeSource = CEETournamentPayload<"cee.tournament.practiceCreate">["source"];

/** 赛事与练习房命令的错误码兜底文案；服务端已带具体中文说明时保留原句，不覆盖细化原因。 */
const TOURNAMENT_ERROR_MESSAGES: Readonly<Record<string, string>> = {
  LOGIN_REQUIRED: "请先登录后再操作",
  FORBIDDEN: "当前身份没有权限执行这项操作",
  AGENTS_NOT_ALLOWED: "赛事不支持 Agent 进入",
  PRACTICE_LIMIT: "练习房数量已达上限，请先关闭用不上的练习房",
  NODE_NOT_FOUND: "赛程已经变化，请重新选择要模拟的场次",
  MATCH_NOT_FOUND: "对局或练习房不存在，或者你没有观看权限",
  MATCH_NOT_OPEN: "请先进入这间练习房",
  SEAT_NOT_FOUND: "这个席位不存在",
  SEAT_OCCUPIED: "这个席位已经有人了",
  ALREADY_SEATED: "你已经坐在别的席位，请先离席",
  SEAT_CHANGED: "这个席位已经换人了",
  MATCH_CHANGED: "练习房状态已变化，请确认后再试",
  MATCH_NOT_FINISHED: "这场还没打完，打完才能看",
  MATCH_NOT_PLAYED: "这场没有开过题，没有可看的回放",
};

/**
 * 把赛事/练习房命令的失败转成玩家看得懂的中文一句：
 * - 不走房间反作弊的 LOGIN_REQUIRED 文案（那一句写着「创建、加入或旁观该房间」）；
 * - 保留服务端给出的细分中文原因（如赛事上限 vs 个人上限），服务端没给时按错误码兜底。
 */
export function tournamentErrorMessage(error: unknown): string {
  if (!isProtocolError(error)) return ceeErrorMessage(error);
  if (error.code === "INVALID_MESSAGE") return "填的内容不对，检查一下再试";
  if (error.code === "LOGIN_REQUIRED")
    return error.message.trim() || TOURNAMENT_ERROR_MESSAGES.LOGIN_REQUIRED!;
  const antiCheat = antiCheatMessage(error.code);
  if (antiCheat) return antiCheat;
  if (error.message.trim()) return error.message;
  if (Object.hasOwn(TOURNAMENT_ERROR_MESSAGES, error.code))
    return TOURNAMENT_ERROR_MESSAGES[error.code]!;
  return "操作失败，请重试";
}

/** 统一上报赛事/练习房命令失败：弹中文提示，需要登录时顺带打开登录弹窗。 */
export function reportTournamentError(error: unknown): void {
  const store = useCEEStore.getState();
  store.showToast(tournamentErrorMessage(error), "error");
  if (isProtocolError(error) && isLoginRequiredCode(error.code)) store.promptLogin();
}

/** 场次沿用赛程图的标题，不带阶段标签。表演赛只传对局编号。 */
export function practiceSourceOf({
  nodeId,
  title,
  match,
}: {
  nodeId: string | null | undefined;
  title: string;
  match?: Pick<CEETournamentMatchEntry, "id"> | null;
}): PracticeSource | null {
  if (nodeId) return { nodeId, title };
  if (match) return { matchId: match.id };
  return null;
}

/** 列表与房内都用开房时的场次名，阶段与表演赛另作标签。 */
export function practiceSourceName(
  { title, stageName, exhibition }: CEETournamentPracticeEntry["source"],
  stages: number
): MatchName {
  const name = matchName(title, stageName, stages);
  if (!exhibition || title.includes("表演赛")) return name;
  return { title, tag: [name.tag, "表演赛"].filter(Boolean).join(" · ") };
}

/** 练习房列表卡片上的一句进度说明。 */
export function practiceStatusText({
  status,
  game,
  question,
}: Pick<CEETournamentPracticeEntry, "status" | "game" | "question">): string {
  switch (status) {
    case "waiting":
      return "等待开题";
    case "playing": {
      const part = game > 1 ? `第 ${game} 局` : "";
      const step = question === null ? "" : `第 ${question} 题`;
      return [part, step].filter(Boolean).join(" · ") || "进行中";
    }
    case "paused":
      return question === null ? "已暂停" : `第 ${question} 题 · 已暂停`;
    case "betweenGames":
      return `第 ${game} 局结束`;
    case "done":
      return "已打完";
  }
}

export type PracticeOccupant = CEETournamentPracticeView["occupants"][number];

export interface PracticeSeatRow {
  seat: CEETournamentSeatView;
  occupant: PracticeOccupant;
  mine: boolean;
}

export interface PracticeSeatGroup {
  entrant: CEETournamentEntrantView;
  seats: PracticeSeatRow[];
  occupied: number;
}

/** 按参赛各方分组席位，附上占用者信息与是否本人所在席位。 */
export function practiceSeatGroups(
  match: Pick<CEETournamentMatchView, "entrants" | "seats" | "seatId" | "practice">
): PracticeSeatGroup[] {
  const occupants = new Map(
    (match.practice?.occupants ?? []).map((entry) => [entry.seatId, entry])
  );
  return match.entrants.map((entrant) => {
    const seats = match.seats
      .filter((seat) => seat.entrantId === entrant.id)
      .map((seat) => ({
        seat,
        occupant: occupants.get(seat.id) ?? ({ seatId: seat.id, kind: "empty" } as const),
        mine: match.seatId === seat.id,
      }));
    const occupied = seats.filter(({ occupant }) => occupant.kind !== "empty").length;
    return { entrant, seats, occupied };
  });
}

/** 仍为空位的席位编号，按界面顺序排列，供一键填满模拟选手逐席发送。 */
export function emptyPracticeSeatIds(
  match: Pick<CEETournamentMatchView, "seats" | "practice">
): string[] {
  return match.seats.filter(({ id }) => isVacantSeat(match, id)).map(({ id }) => id);
}
