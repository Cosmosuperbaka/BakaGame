import type {
  CEECharacterView,
  CEEGuess,
  CEEPhase,
  CEEPlayer,
  CEERoundSummary,
  CEEScoreDetail,
  CEESettings,
  ChatMessage,
  RoomVisibility,
} from "../shared/Index";

export interface CEEPlayerRecord extends CEEPlayer {
  sessionToken: string;
  connectionId?: string;
  /** 开局时冻结在席位上的出题方权限。旧停机快照没有该字段。 */
  setsRound?: boolean;
  joinedAt: number;
  /** 最近一次在线的时刻：入座、每次绑定、转离线时更新；离线席位清理以它起算。 */
  lastSeenAt: number;
}
export interface CEEUnit {
  id: string;
  memberIds: string[];
  attempts: number;
  marks: string;
  completed: boolean;
  ended: boolean;
  deadlineAt: number | null;
}
export interface CEEWinner {
  playerId: string;
  unitId: string;
  attempts: number;
  rank: number;
  detail: CEEScoreDetail;
}
/** 一次不靠猜测发生的消耗：放弃本局，或超时被扣掉次数。猜测记录里看不到它们，对局记录要补上。 */
export interface CEEForfeit {
  at: number;
  kind: "surrender" | "timeout";
  playerIds: string[];
  /** 超时扣掉的次数；放弃为 0。 */
  used: number;
}
/** 结算与回放归属所需的最小席位信息，不保存连接、会话凭据和头像。 */
export type CEEScoringSeat = Pick<CEEPlayer, "id" | "name" | "team" | "score"> & {
  account?: { userId: string };
};
export interface CEERound {
  id: string;
  answer: CEECharacterView;
  settings: CEESettings;
  hints: string[];
  units: Map<string, CEEUnit>;
  participants: string[];
  /** 只在参赛者永久离席时保存，随本局停机快照恢复，不进客户端视图。 */
  departedSeats?: Record<string, CEEScoringSeat>;
  guesses: CEEGuess[];
  forfeits: CEEForfeit[];
  characters: Map<number, CEECharacterView>;
  winners: CEEWinner[];
  syncRound: number;
  roundStartRank: number;
  initialCount: number;
  startedAt: number;
  tagOwners: Map<string, Set<string>>;
  pendingTagOwners: Map<string, Set<string>>;
}
export interface CEERoom {
  id: string;
  name: string;
  visibility: RoomVisibility;
  passwordHash?: string;
  allowSpectators: boolean;
  hostPlayerId: string;
  players: Map<string, CEEPlayerRecord>;
  settings: CEESettings;
  phase: CEEPhase;
  roundNumber: number;
  setterPlayerId: string | null;
  phaseDeadlineAt: number | null;
  preparationId?: string;
  round: CEERound | null;
  summary: CEERoundSummary | null;
  chat: ChatMessage[];
  /**
   * 反作弊房里等待房主批准的旁观请求：玩家 ID → 发起时刻。
   * 申请随席位撤销，审批与巡检都按原申请时刻检查超时。
   */
  spectatorRequests: Map<string, number>;
  createdAt: number;
  lastActivityAt: number;
  emptySinceAt?: number;
  hostReconnectDeadlineAt?: number;
}
export const ceeUnitId = (player: Pick<CEEPlayer, "id" | "team">): string =>
  player.team === null ? player.id : `team:${player.team}`;
