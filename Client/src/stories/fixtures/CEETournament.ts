import type {
  CEETournamentArchivePage,
  CEETournamentDuty,
  CEETournamentGuess,
  CEETournamentLobbyView,
  CEETournamentMatchLog,
  CEETournamentMatchView,
  CEETournamentPackedStats,
  CEETournamentPredictionsView,
  CEETournamentQuestionLog,
  CEETournamentSelfView,
  CEETournamentStatsView,
  CEETournamentView,
  CEETournamentWalletView,
} from "@bakagame/shared";
import cupJson from "./tournament/cup.json?raw";
import formatsJson from "./tournament/formats.json?raw";
import lobbyJson from "./tournament/lobby.json?raw";
import matchesJson from "./tournament/matches.json?raw";
import panelsJson from "./tournament/panels.json?raw";
import replaysJson from "./tournament/replays.json?raw";
import sheetsJson from "./tournament/sheets.json?raw";

// ==================== 锦标赛的故事数据 ====================
// 全部由 Server/scripts/ExportTournamentStories.ts 用真实的赛事服务打出来，契约变了就重跑它。
// 这里只把时间挪到现在，并从管理员那份裁出别的身份看到的样子。

/** 主角赛事的编号。 */
export const TOURNAMENT_ID = "7KQ2MXWA";
/** 主角赛事里打得最久的一名选手。 */
export const TOURNAMENT_PLAYER = "雾切";

/** 主角赛事的四个时刻：报名中、小组赛、淘汰赛打到一半、已决出冠军。 */
type CupMoment = "signup" | "groups" | "playoffs" | "finished";
/**
 * 其他赛制：瑞士轮、抽签（分组的约好、抽到一半、抽完，循环赛签位的约好、抽到一半）、三组循环赛、混战双败，
 * 以及主办方自己排对阵的一届（第一阶段还没排、第一阶段打完）。
 */
type FormatMoment =
  | "major"
  | "drawPlanned"
  | "drawing"
  | "drawn"
  | "placesPlanned"
  | "placesDrawing"
  | "league"
  | "brawls"
  | "unplaced"
  | "placed";
export type TournamentMoment = CupMoment | FormatMoment;
export type TournamentRole = "guest" | "applicant" | "player" | "referee" | "director" | "manager";
/** 对局的各种局面与身份；没写身份的是观众看到的。 */
export type MatchMoment =
  | "before"
  | "beforeReferee"
  | "hidden"
  | "xray"
  | "director"
  | "player"
  | "web"
  | "settled"
  | "betweenGames"
  | "live"
  | "referee"
  | "motion"
  | "motionAuthor"
  | "motionRejected"
  | "paused"
  | "pausedReferee"
  | "overtime"
  | "finished"
  | "brawl"
  | "brawlReferee"
  | "brawlFinished"
  | "clock"
  | "picking"
  | "pickMotion";
export type PanelMoment =
  "betting" | "playoffs" | "finished" | "pickemOpen" | "pickem" | "pickemPassed" | "pickemFinished";

interface Moment<T> {
  now: number;
  view: T;
}
interface TournamentScene extends Moment<CEETournamentView> {
  self: CEETournamentSelfView;
}
interface PanelScene {
  now: number;
  stats: CEETournamentStatsView;
  predictions: CEETournamentPredictionsView;
  wallet: CEETournamentWalletView | null;
}
interface LobbyScene {
  now: number;
  lobby: CEETournamentLobbyView;
  archive: CEETournamentArchivePage;
}

const tournaments = {
  ...(JSON.parse(cupJson) as Record<CupMoment, TournamentScene>),
  ...(JSON.parse(formatsJson) as Record<FormatMoment, TournamentScene>),
};
const matches = JSON.parse(matchesJson) as Record<MatchMoment, Moment<CEETournamentMatchView>>;
const panels = JSON.parse(panelsJson) as Record<PanelMoment, PanelScene>;
const lobby = JSON.parse(lobbyJson) as LobbyScene;

/** 视图里这么大的数只会是时刻，分数与编号都远小于它。 */
const EARLIEST = Date.UTC(2020, 0);
/** 把导出时的时刻挪到 `now`，倒计时与「还有多久」才对得上。每次都给一份新的，改了不影响别处。 */
function arrive<T extends { now: number }>(scene: T, now: number): T {
  const shift = now - scene.now;
  const move = (value: unknown): unknown => {
    if (typeof value === "number") return value > EARLIEST ? value + shift : value;
    if (Array.isArray(value)) return value.map(move);
    if (value === null || typeof value !== "object") return value;
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, move(entry)]));
  };
  return move(scene) as T;
}

const DUTIES: Record<TournamentRole, CEETournamentDuty[]> = {
  guest: [],
  applicant: ["applicant"],
  player: ["player"],
  referee: ["referee"],
  director: ["director"],
  manager: ["owner", "referee", "director"],
};
/** 各种身份在主角赛事里对应名单上的谁。 */
const MEMBERS: Partial<Record<TournamentRole, string>> = {
  applicant: "松果",
  player: TOURNAMENT_PLAYER,
  referee: "小岚",
  director: "阿树",
};

/** 把打完的一场改成裁定的，判给原来输的一方：比分与结果对不上，正是要说清楚的局面。 */
export function awardMatch(view: CEETournamentView, matchId: string, note: string | null) {
  const matches = view.matches.map((match) =>
    match.id === matchId && match.result
      ? {
          ...match,
          result: {
            ...match.result,
            ranking: [...match.result.ranking].reverse(),
            reason: "awarded" as const,
            note,
          },
        }
      : match
  );
  return { ...view, matches };
}

/** 某个时刻的赛事页：`role` 缺省是没登录的观众。 */
export function tournamentScene(
  moment: TournamentMoment,
  role: TournamentRole = "guest",
  now = Date.now()
): { view: CEETournamentView; self: CEETournamentSelfView } {
  const { view, self } = arrive(tournaments[moment], now);
  if (role === "manager") return { view, self };
  const member = view.members.find(({ label }) => label === MEMBERS[role]) ?? null;
  // 选手能进自己这一方的对局，工作人员能进每一场。
  const enter = view.matches
    .filter(
      ({ entrantIds, status }) =>
        (status === "waiting" || status === "live") &&
        (role === "referee" ||
          role === "director" ||
          (role === "player" &&
            entrantIds.some((id) => id === member?.id || id === member?.teamId)))
    )
    .map(({ id }) => id);
  return {
    view: {
      ...view,
      unsaved: false,
      members: [],
      invites: [],
      matches: view.matches.map((match) => ({ ...match, draft: null, crew: null })),
    },
    self: {
      tournamentId: view.id,
      duties: DUTIES[role],
      manage: false,
      own: false,
      admin: false,
      member,
      enter,
      canCreatePractice: role === "referee",
      practices: [],
    },
  };
}
export const matchScene = (moment: MatchMoment, now = Date.now()): CEETournamentMatchView =>
  arrive(matches[moment], now).view;
/** 工作人员看到的裁判记录：每一条都写着是谁裁的。 */
export const signedRulings = (match: CEETournamentMatchView): CEETournamentMatchView => ({
  ...match,
  rulings: match.rulings.map((entry) => ({
    ...entry,
    by: entry.kind === "void" ? ["小岚", "周末"] : ["小岚"],
  })),
});
/** 赛事里的这一场跟着打开的对局走：选场条上的比分与比分板才对得上。 */
export function inStep(view: CEETournamentView, match: CEETournamentMatchView): CEETournamentView {
  const { question, result, board } = match;
  const matches = view.matches.map((entry) => {
    if (entry.id !== match.id) return entry;
    const rows = entry.entrantIds.map((id) =>
      board.rows.find(({ entrantId }) => entrantId === id)!
    );
    const live =
      question && !result
        ? {
            question: question.number,
            game: board.game,
            betweenGames: board.betweenGames,
            wins: rows.map(({ wins }) => wins),
            scores: rows.map(({ score }) => score),
            ranks: rows.map(({ rank }) => rank),
            extra: rows.some(({ extra }) => extra !== null) ? rows.map(({ extra }) => extra) : null,
          }
        : null;
    const status = result ? ("done" as const) : live ? ("live" as const) : ("waiting" as const);
    return { ...entry, begun: question !== null, status, live, result };
  });
  return { ...view, matches };
}
/** 答题时不公开作答的画面里没有猜测：拿另一场的错误猜测，按席位换成这一场的人。 */
function borrowedGuesses({ entrants, seats }: CEETournamentMatchView): CEETournamentGuess[] {
  const from = matchScene("xray");
  return from.question!.guesses.map((guess) => {
    const side = from.entrants.findIndex(({ id }) => id === guess.entrantId);
    const own = (match: typeof from.seats, id: string) => match.filter((s) => s.entrantId === id);
    const at = own(from.seats, guess.entrantId).findIndex(({ id }) => id === guess.playerId);
    const seat = own(seats, entrants[side]!.id)[at]!;
    return { ...guess, entrantId: seat.entrantId, playerId: seat.id, playerName: seat.label };
  });
}
/** 这一题到此为止，谁都没猜中：`kinds` 是各方猜错了，还是到时没猜。 */
export function unsolved(
  match: CEETournamentMatchView,
  kinds: readonly ("miss" | "idle")[]
): CEETournamentMatchView {
  const { entrants, question } = match;
  const guesses = question!.hidden ? borrowedGuesses(match) : question!.guesses;
  const idle = entrants.filter((_, index) => kinds[index] === "idle").map(({ id }) => id);
  return {
    ...match,
    xray: false,
    entrants: entrants.map((entrant) => ({
      ...entrant,
      status: "missed",
      deadlineAt: null,
      remainingMs: null,
    })),
    question: {
      ...question!,
      phase: "settled",
      answer: matchScene("settled").question!.answer,
      hidden: false,
      guesses: guesses.filter(({ entrantId }) => !idle.includes(entrantId)),
      outcomes: kinds.map((kind, index) => ({
        entrantId: entrants[index]!.id,
        kind,
        attempt: null,
        gain: 0,
      })),
    },
  };
}
/** 把一场混战添到这么多方，看榜单放不放得下。 */
export function crowded(match: CEETournamentMatchView, count: number): CEETournamentMatchView {
  const { entrants, board, seats } = match;
  const id = (index: number) => (index < entrants.length ? entrants[index]!.id : `more${index}`);
  const name = (index: number) =>
    index < entrants.length ? entrants[index]!.name : `选手 ${index + 1}`;
  return {
    ...match,
    seats: [
      ...seats,
      ...Array.from({ length: count - entrants.length }, (_, more) => {
        const index = entrants.length + more;
        return {
          id: `seat${index}`,
          label: name(index),
          entrantId: id(index),
          online: index % 5 !== 0,
        };
      }),
    ],
    entrants: Array.from({ length: count }, (_, index) => ({
      ...entrants[index % entrants.length]!,
      id: id(index),
      name: name(index),
    })),
    board: {
      ...board,
      rows: Array.from({ length: count }, (_, index) => ({
        ...board.rows[index % entrants.length]!,
        entrantId: id(index),
        score: Math.max(0, 12 - index),
        rank: index + 1,
      })),
    },
  };
}
/** 总计时走完了，手上这一题还没打完。 */
export const timeUp = (match: CEETournamentMatchView): CEETournamentMatchView => {
  const { clock, ...board } = match.board;
  return {
    ...match,
    board: { ...board, clock: { ...clock!, usedMs: clock!.limitMs, runningSince: null } },
  };
};
/** 这一题刚开出来，谁都还没猜。 */
export const freshQuestion = (match: CEETournamentMatchView): CEETournamentMatchView => ({
  ...match,
  question: { ...match.question!, phase: "guessing", answer: null, guesses: [], outcomes: [] },
  entrants: match.entrants.map((entrant) => ({
    ...entrant,
    status: "playing",
    remainingMs: null,
    // 看不到对手用了几次的，也看不到他还剩多久。
    ...(entrant.attempts === null
      ? null
      : { attempts: 0, deadlineAt: Date.now() + match.rules.settings.timeLimit * 1000 }),
  })),
});
/** 换成某一方的一名选手看到的开打前：`present` 是到场的几方，自己总是第一方。 */
export function seatedBefore(present: readonly number[]): CEETournamentMatchView {
  const match = matchScene("before");
  const here = new Set(present.map((index) => match.entrants[index]!.id));
  return {
    ...match,
    seatId: match.seats[0]!.id,
    seats: match.seats.map((seat) => ({ ...seat, online: here.has(seat.entrantId) })),
  };
}
export const panelScene = (moment: PanelMoment, now = Date.now()): PanelScene =>
  arrive(panels[moment], now);
/** 主角赛事里打完的各场数据，按对局编号。 */
export const finishedStats = () =>
  JSON.parse(sheetsJson) as Record<string, CEETournamentPackedStats>;
interface ReplayScene {
  log: CEETournamentMatchLog;
  questions: CEETournamentQuestionLog[];
}
/** 打完的两场：一对一三局两胜（有掉线暂停、到时没猜与作废的题），四人混战按总计时分先后。 */
export const replayScene = (kind: "duel" | "brawl"): ReplayScene =>
  (JSON.parse(replaysJson) as Record<typeof kind, ReplayScene>)[kind];
export const lobbyScene = (now = Date.now()): LobbyScene => arrive(lobby, now);
