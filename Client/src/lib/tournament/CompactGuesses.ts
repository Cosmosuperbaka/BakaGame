import type {
  CEEFeedback,
  CEEFeedbackValue,
  CEETournamentEntrantView,
  CEETournamentGuess,
  CEETournamentMatchView,
} from "@bakagame/shared";
import type { CEEValueField } from "@/components/cee/CEEComparison";
import { liveSides } from "./Live";
import { formatSeatMember } from "./Substitutions";

// ==================== 导播竖排精简猜测视角派生 ====================
// 导播可在原视角与类似 CCB 的按队伍/按个人竖排精简视角间切换；这里只做纯数据分组与裁剪。

export type DirectorGuessView = "classic" | "team" | "player";

export const DIRECTOR_GUESS_VIEWS: readonly DirectorGuessView[] = ["classic", "team", "player"];

export const DIRECTOR_GUESS_VIEW_OPTIONS: { value: DirectorGuessView; label: string }[] = [
  { value: "classic", label: "原视角" },
  { value: "team", label: "按队伍" },
  { value: "player", label: "按个人" },
];

export function parseDirectorGuessView(raw: string | null): DirectorGuessView {
  return DIRECTOR_GUESS_VIEWS.includes(raw as DirectorGuessView)
    ? (raw as DirectorGuessView)
    : "classic";
}

export function nextDirectorGuessView(current: DirectorGuessView): DirectorGuessView {
  const index = DIRECTOR_GUESS_VIEWS.indexOf(current);
  return DIRECTOR_GUESS_VIEWS[(index + 1) % DIRECTOR_GUESS_VIEWS.length]!;
}

/** 是否有任一方包含多名选手（仅组队赛在按队伍视角下标注出手人、在按个人视角下标注所属队名）。 */
export function hasTeamSeats(match: Pick<CEETournamentMatchView, "entrants" | "seats">): boolean {
  const counts = new Map<string, number>();
  for (const seat of match.seats) {
    counts.set(seat.entrantId, (counts.get(seat.entrantId) ?? 0) + 1);
    if ((counts.get(seat.entrantId) ?? 0) > 1) return true;
  }
  return false;
}

export interface CompactGuessItem {
  guess: CEETournamentGuess;
  /** 本列内按出手先后从 1 起编号（显示时最新在上）。 */
  attemptIndex: number;
}

export interface CompactGuessColumn {
  key: string;
  label: string;
  /** 个人视角在组队赛下显示所属队名；队伍视角在多席位时为空。 */
  teamName: string | null;
  score: number | null;
  rank: number | null;
  status: CEETournamentEntrantView["status"];
  attempts: number | null;
  deadlineAt: number | null;
  remainingMs: number | null;
  /** 仅个人视角有意义：该席位当前是否在线。 */
  online: boolean | null;
  /** 仅队伍视角有意义：队内成员名列表（个人赛为空）。 */
  members: string[];
  /** 按最新在前排列。 */
  guesses: CompactGuessItem[];
}

function indexedNewestFirst(guesses: readonly CEETournamentGuess[]): CompactGuessItem[] {
  return guesses.map((guess, index) => ({ guess, attemptIndex: index + 1 })).reverse();
}

/** 按队伍或按个人构造竖排猜测列。 */
export function directorGuessColumns(
  match: CEETournamentMatchView,
  mode: "team" | "player"
): CompactGuessColumn[] {
  const allGuesses = match.question?.guesses ?? [];
  const sides = liveSides(match);
  const teamMatch = hasTeamSeats(match);

  if (mode === "team") {
    return sides.map((side) => ({
      key: `team:${side.entrantId}`,
      label: side.name,
      teamName: null,
      // 一对一打进加时后写总分，与比分板最大的数字一致。
      score: sides.length === 2 ? side.score + (side.extra ?? 0) : side.score,
      rank: side.rank,
      status: side.progress.status,
      attempts: side.progress.attempts,
      deadlineAt: side.progress.deadlineAt,
      remainingMs: side.progress.remainingMs,
      online: null,
      members:
        teamMatch || side.members.some((member) => member.original)
          ? side.members.map((member) => formatSeatMember(member, side.name))
          : [],
      guesses: indexedNewestFirst(allGuesses.filter((guess) => guess.entrantId === side.entrantId)),
    }));
  }

  const sideById = new Map(sides.map((side) => [side.entrantId, side]));
  const knownSeatIds = new Set(match.seats.map((seat) => seat.id));
  const columns: CompactGuessColumn[] = match.seats.map((seat) => {
    const side = sideById.get(seat.entrantId);
    const guesses = allGuesses.filter((guess) => guess.playerId === seat.id);
    const subNote = seat.original ? `代 ${seat.original.label}` : null;
    const teamName =
      teamMatch && side ? (subNote ? `${side.name} · ${subNote}` : side.name) : subNote;
    return {
      key: `seat:${seat.id}`,
      label: seat.label,
      teamName,
      score: side?.score ?? null,
      rank: side?.rank ?? null,
      status: side?.progress.status ?? "waiting",
      attempts: guesses.length || side?.progress.attempts !== null ? guesses.length : null,
      deadlineAt: side?.progress.deadlineAt ?? null,
      remainingMs: side?.progress.remainingMs ?? null,
      online: seat.online,
      members: [],
      guesses: indexedNewestFirst(guesses),
    };
  });

  // 兜底：若存在不在当前 seats 里的猜测记录（例如换人或历史席位），仍单列展示不丢数据。
  const extraPlayers = new Map<string, CEETournamentGuess[]>();
  for (const guess of allGuesses) {
    if (knownSeatIds.has(guess.playerId)) continue;
    const list = extraPlayers.get(guess.playerId) ?? [];
    list.push(guess);
    extraPlayers.set(guess.playerId, list);
  }
  for (const [playerId, guesses] of extraPlayers) {
    const first = guesses[0]!;
    const side = sideById.get(first.entrantId);
    columns.push({
      key: `extra:${playerId}`,
      label: first.playerName,
      teamName: teamMatch ? (side?.name ?? null) : null,
      score: side?.score ?? null,
      rank: side?.rank ?? null,
      status: side?.progress.status ?? "waiting",
      attempts: guesses.length,
      deadlineAt: side?.progress.deadlineAt ?? null,
      remainingMs: side?.progress.remainingMs ?? null,
      online: null,
      members: [],
      guesses: indexedNewestFirst(guesses),
    });
  }

  return columns;
}

/** 精简卡片只展示已放行的数值比较项，顺序固定便于导播扫读。 */
export function compactClueValues(
  feedback: CEEFeedback,
  allowedFields: readonly CEEValueField[]
): Array<{ field: CEEValueField; data: CEEFeedbackValue }> {
  return allowedFields.map((field) => ({ field, data: feedback[field] }));
}
