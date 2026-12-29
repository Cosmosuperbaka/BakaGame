import type {
  CEETournamentClue,
  CEETournamentEntrantView,
  CEETournamentGuess,
  CEETournamentMatchView,
  CEETournamentMotionView,
  CEETournamentOutcome,
  CEETournamentRuling,
  CEETournamentRulingEntry,
  CEETournamentScoreRow,
} from "@bakagame/shared";
import {
  CEE_ALL_COLUMNS,
  type CEEFeedbackColumns,
  type CEEValueField,
} from "@/components/cee/CEEComparison";
import type { CEEFeedbackEntry } from "@/components/cee/CEEFeedbackTable";
import { cutAfter, duelGame, ranksOf } from "./Matchup";
import { formatMatchTime, formatPlanned, formatTournamentMoment } from "./Time";

// ==================== 一场对局此刻的样子 ====================
// 选手、裁判、观众与直播画面读同一份：比分板的每一行、此刻在等什么、猜测怎样进表。

/** 一句话里最多点名几方，再多就只报数。 */
const NAMED_SIDES = 4;
/** 混战里猜中的不超过这么多方才点名。 */
const NAMED_WINNERS = 2;

// ---------- 断线 ----------

/** 和服务器断开之后：从哪一刻起画面不再更新，以及怎么说。 */
export interface LiveLoss {
  at: number;
  text: string;
}

/** 约好掉线也不停的场次，选手断线时服务端的计时照走：这边也得照走，停住的数会让人以为时间也停了。 */
export const ticksOffline = ({ seatId, rules }: CEETournamentMatchView): boolean =>
  seatId !== null && !rules.flow.pauseOnDisconnect;

/** 断线那一刻的样子：计时停住（照走的除外），也不能再猜；连上以后换回服务端推来的那一份。 */
export function haltedMatch(match: CEETournamentMatchView, at: number): CEETournamentMatchView {
  const { board, entrants, pause } = match;
  const { clock } = board;
  const halted = { ...match, autoStartAt: null, actions: { ...match.actions, guess: false } };
  if (ticksOffline(match)) return halted;
  return {
    ...halted,
    pause: pause && { resumeAt: null },
    entrants: entrants.map((entrant) =>
      entrant.deadlineAt === null
        ? entrant
        : { ...entrant, deadlineAt: null, remainingMs: Math.max(0, entrant.deadlineAt - at) }
    ),
    board:
      clock === null || clock.runningSince === null
        ? board
        : {
            ...board,
            clock: {
              ...clock,
              usedMs: clock.usedMs + Math.max(0, at - clock.runningSince),
              runningSince: null,
            },
          },
  };
}

// ---------- 比分板 ----------

export interface LiveSide extends CEETournamentScoreRow {
  name: string;
  /** 队伍里的人；个人参赛且无替补的就是他自己，不另列。 */
  members: {
    id: string;
    label: string;
    online: boolean;
    original?: { id: string; label: string };
  }[];
  /** 这一方有几个人在场，一共几个人。 */
  present: number;
  size: number;
  /** 比赛中掉线的人，练习房的空席位不算；整方都掉线时只有队名。 */
  absent: string[];
  progress: CEETournamentEntrantView;
  /** 本人在这一方。 */
  own: boolean;
  /** 有了赛果之后算不算胜；没有名次线的混战不分胜负。 */
  won: boolean | null;
}

/** 本人出场的那一方；不上场的人没有。 */
export const ownSideId = ({ seats, seatId }: CEETournamentMatchView): string | null =>
  seats.find((seat) => seat.id === seatId)?.entrantId ?? null;

/** 混战加赛里名次已定的选手，服务端给的是观众视角。赛果公布后恢复选手视角。 */
export function hasPlayerView(match: CEETournamentMatchView): boolean {
  if (match.seatId === null) return false;
  const own = ownSideId(match);
  return (
    match.result !== null || !match.board.rows.some((row) => row.entrantId === own && row.benched)
  );
}

/** 练习房里没人坐的席位；正式对局的席位都有主，恒为假。 */
export const isVacantSeat = (
  { practice }: Pick<CEETournamentMatchView, "practice">,
  seatId: string
): boolean =>
  practice?.occupants.some((entry) => entry.seatId === seatId && entry.kind === "empty") ?? false;

/** 一对一两行不换位置，看的人不用重新找；混战按此刻的名次排。 */
export function liveSides(match: CEETournamentMatchView): LiveSide[] {
  const { board, entrants, result, question } = match;
  const own = ownSideId(match);
  const ranks = ranksOf(result?.ranking ?? []);
  const line = board.cuts[0];
  const sides = board.rows.map((row): LiveSide => {
    const progress = entrants.find(({ id }) => id === row.entrantId)!;
    const seats = match.seats.filter((seat) => seat.entrantId === row.entrantId);
    const offline = seats.filter((seat) => !seat.online);
    const absent = offline.filter(({ id }) => !isVacantSeat(match, id));
    const solo = seats.length === 1 && !seats[0]!.original && seats[0]!.label === progress.name;
    const rank = ranks.get(row.entrantId) ?? row.rank;
    return {
      ...row,
      rank,
      name: progress.name,
      members: solo
        ? []
        : seats.map(({ id, label, online, original }) => ({
            id,
            label,
            online,
            ...(original && { original }),
          })),
      present: seats.length - offline.length,
      size: seats.length,
      absent:
        !question || result || row.benched
          ? []
          : absent.length === seats.length
            ? [progress.name]
            : absent.map(({ label }) => label),
      progress,
      own: row.entrantId === own,
      won: result && line !== undefined ? rank <= line : null,
    };
  });
  return sides.length > 2 ? sides.sort((left, right) => left.rank - right.rank) : sides;
}

/**
 * 名次线画在第几行下面、写什么。并列的几方跨在线上时画到整组并列之后，写明是几方并列：
 * 分数一样的两方中间不能穿过去一条「谁获胜」的线。还没开打，或首题尚未结算且各方均为 0 分时不画。
 */
export function rankCut(
  sides: readonly LiveSide[],
  { board, question, result }: Pick<CEETournamentMatchView, "board" | "question" | "result">
): { after: number; text: string } | null {
  const [line] = board.cuts;
  if (line === undefined) return null;
  if (!question && !result) return null;
  if (!result && board.questions === 0 && sides.every((side) => side.score === 0)) return null;
  const text = line === 1 ? "第一名获胜" : `前 ${line} 名胜出`;
  const { rank } = sides[line - 1]!;
  const places = sides.map((side) => side.rank);
  const after = cutAfter(places, line);
  const tied = places.filter((place) => place === rank).length;
  return { after, text: after > line ? `${text} · ${tied} 方并列第 ${rank}` : text };
}

// ---------- 此刻在等什么 ----------

const DELIBERATING = "裁判正在商量";
const AWAY = "你还没到场";

/** 一题的结果：题号之后各方各说各的，换行只在两方之间。 */
export interface LiveOutcomes {
  lead: string;
  sides: string[];
}
export type LiveText = string | LiveOutcomes;
/** 念出来的整句。 */
export const spokenText = (text: LiveText): string =>
  typeof text === "string" ? text : text.lead + text.sides.join("，");

export interface LiveNotice {
  tone: "info" | "warning" | "success";
  text: LiveText;
  /** 接下来在等什么；没有要等的，或正在读秒时为 null。 */
  next: LiveText | null;
  /** 正在读秒的下一步，接在「几秒后」之后读。 */
  countdown: { label: string; at: number } | null;
}
const notice = (
  tone: LiveNotice["tone"],
  text: LiveText,
  { next = null, countdown = null }: Partial<Pick<LiveNotice, "next" | "countdown">> = {}
): LiveNotice => ({ tone, text, next, countdown });
const sentence = (...parts: (string | null)[]): string | null =>
  parts.filter((part) => part !== null).join("，") || null;

const namesOf = ({ entrants }: CEETournamentMatchView, ids: readonly string[]) => {
  const names = ids
    .slice(0, NAMED_SIDES)
    .map((id) => entrants.find((entrant) => entrant.id === id)?.name ?? "");
  return names.join("、") + (ids.length > NAMED_SIDES ? ` 等 ${ids.length} 方` : "");
};

/** 一方这一题怎么样；没得分的不写分数。 */
function outcomeText(match: CEETournamentMatchView, outcome: CEETournamentOutcome): string {
  const name = namesOf(match, [outcome.entrantId]);
  const gain = outcome.gain ? ` +${outcome.gain}` : "";
  switch (outcome.kind) {
    case "exact":
      return `${name}第 ${outcome.attempt} 次猜中${gain}`;
    case "franchise":
      return `${name}猜到同系列${gain}`;
    case "miss":
      return `${name}没猜中`;
    case "idle":
      return `${name}超时没猜`;
  }
}

/** 一题的结果：谁猜中了、各加几分。混战只说猜中的，人多了只报数。 */
export function questionResult(match: CEETournamentMatchView): LiveOutcomes | null {
  const { question, entrants } = match;
  if (question?.phase !== "settled") return null;
  const { number, outcomes } = question;
  const of = (kind: CEETournamentOutcome["kind"]) => outcomes.filter((each) => each.kind === kind);
  const winners = of("exact");
  const near = of("franchise");
  const group = (list: CEETournamentOutcome[], verb: string) => {
    const names = list.map(({ entrantId }) => entrantId);
    const who = list.length > NAMED_WINNERS ? `${list.length} 方` : namesOf(match, names);
    return `${who}${verb}${list[0]!.gain ? ` +${list[0]!.gain}` : ""}`;
  };
  const sides =
    !winners.length && !near.length
      ? ["没有人猜中"]
      : entrants.length === 2
        ? outcomes.map((outcome) => outcomeText(match, outcome))
        : winners.length
          ? [group(winners, "猜中")]
          : ["没有人猜中", group(near, "猜到同系列")];
  return { lead: `第 ${number} 题：`, sides };
}

/** 赛果一句话：谁赢了；名次线后面还有人能胜出的，把胜出的几方都写上。 */
function resultNotice(match: CEETournamentMatchView): LiveNotice | null {
  const { result, board } = match;
  if (!result) return null;
  const line = board.cuts[0];
  const winners =
    line === undefined ? (result.ranking[0] ?? []) : result.ranking.flat().slice(0, line);
  const verb = line === undefined ? "拿下第一" : winners.length > 1 ? "胜出" : "获胜";
  const text = `${namesOf(match, winners)} ${verb}`;
  if (result.reason === "awarded" || result.note)
    return notice("success", result.note ? `${text}（裁定：${result.note}）` : text);
  return notice("success", text, { next: questionResult(match) });
}

/** 和服务器断开了：来看的人还要知道画面停在什么时候，选手只要知道正在重连。 */
const lossNotice = ({ seatId }: CEETournamentMatchView, { at, text }: LiveLoss): LiveNotice =>
  notice("warning", text, {
    next: seatId === null ? `画面停在 ${formatTournamentMoment(at)}` : null,
  });

function pauseNotice({
  pause,
  waitingFor,
  deliberating,
}: CEETournamentMatchView): LiveNotice | null {
  if (!pause) return null;
  if (pause.resumeAt !== null)
    return notice("warning", "比赛暂停中", { countdown: { label: "继续", at: pause.resumeAt } });
  if (waitingFor.length)
    return notice("warning", `比赛暂停，等${waitingFor.join("、")}回来`, {
      next: deliberating ? DELIBERATING : null,
    });
  return notice("warning", deliberating ? `比赛暂停，${DELIBERATING}` : "比赛暂停，等裁判继续");
}

function windowNotice(match: CEETournamentMatchView): LiveNotice | null {
  const { phase, startAt } = match;
  switch (phase) {
    case "before":
      return notice("info", `${formatMatchTime(startAt)} 开始`, {
        next: isAway(match) ? AWAY : null,
        countdown: { label: "开始", at: startAt },
      });
    case "closed":
      return notice("warning", "到时没有分出胜负，等主办方裁定");
    case "draining":
      return notice("warning", "已到结束时间，打完这一题为止");
    case "open":
      return null;
  }
}

/** 本人要上场却不算在场：用网页打开的，或刚连上还没认出客户端。 */
export const isAway = ({ seats, seatId }: CEETournamentMatchView): boolean =>
  seats.some(({ id, online }) => id === seatId && !online);

/** 第一题之前，一个人都没到的几方。 */
const emptyEntrants = ({ entrants, seats }: CEETournamentMatchView): string[] =>
  entrants
    .map(({ id }) => id)
    .filter((id) => !seats.some(({ entrantId, online }) => entrantId === id && online));

/** 下一步要谁来推动。 */
function waitingText(match: CEETournamentMatchView): string {
  const { deliberating, waitingFor, rules } = match;
  if (deliberating) return DELIBERATING;
  if (waitingFor.length) return `等${waitingFor.join("、")}回来`;
  const step = rulingText(match, nextRuling(match));
  // 裁判出题的场次总要裁判先选好角色，开着自动开题也一样。
  return rules.flow.autoStart && !refereePicks(match) ? `人到齐后自动${step}` : `等裁判${step}`;
}
const countdownOf = (match: CEETournamentMatchView): LiveNotice["countdown"] =>
  match.autoStartAt === null
    ? null
    : { label: rulingText(match, nextRuling(match)), at: match.autoStartAt };

/** 第一题之前在等什么：先看人到没到，再看谁来开题。 */
export function openingWait(match: CEETournamentMatchView): { text: string; next: string | null } {
  const { flow } = match.rules;
  const missing = namesOf(match, emptyEntrants(match));
  if (!missing) return { text: waitingText(match), next: null };
  // 掉线也不停的场次，人没到裁判照样能开题；自动开题的总要等人到齐，裁判出题的不会自动开。
  return flow.pauseOnDisconnect || (flow.autoStart && !refereePicks(match))
    ? { text: `等${missing}到场`, next: match.deliberating ? DELIBERATING : null }
    : { text: `${missing}还没到场`, next: waitingText(match) };
}
/** 过了预定的时刻还没开始：原定几点、过了多久；还没到点，或过了不到一分钟为 null。 */
export function overdueText({ startAt }: CEETournamentMatchView, now: number): string | null {
  const minutes = Math.floor((now - startAt) / 60_000);
  if (minutes < 1) return null;
  const hours = Math.floor(minutes / 60);
  const passed = [hours && `${hours} 小时`, minutes % 60 && `${minutes % 60} 分钟`];
  return `${formatPlanned("原定", startAt, now)}，已经过了 ${passed.filter(Boolean).join(" ")}`;
}
/** 有一方一直不来会怎样；人都到了为 null。 */
export function noShowText(match: CEETournamentMatchView): string | null {
  const missing = namesOf(match, emptyEntrants(match));
  if (!missing) return null;
  return match.rules.flow.pauseOnDisconnect
    ? `${missing}一直不来的话，由裁判决定继续等，还是判弃赛。`
    : `${missing}一直不来的话，由裁判决定继续等、不等人直接开题，还是判弃赛。`;
}

function openingNotice(match: CEETournamentMatchView): LiveNotice {
  if (isAway(match)) return notice("warning", AWAY);
  const countdown = countdownOf(match);
  if (countdown) return notice("info", "各方已到场", { countdown });
  const { text, next } = openingWait(match);
  return notice("info", text, { next });
}

/** 名次线上打平：加赛里比分另记，说清是谁在争，免得看着像分数丢了。 */
function playoffText(match: CEETournamentMatchView): string | null {
  const { question } = match;
  const { phase, rows } = match.board;
  if (phase !== "overtime") return null;
  const again = question?.overtime ?? false;
  if (rows.length === 2) return again ? "继续加时" : "进入加时";
  const names = namesOf(
    match,
    rows.filter(({ benched }) => !benched).map(({ entrantId }) => entrantId)
  );
  return again ? `${names} 还没分出先后，继续加赛` : `${names} 打平，加赛分先后`;
}

/** 一局打完：谁赢了、打到几比几；比分的左右和上面的比分板一致。 */
function gameText({ board, entrants }: CEETournamentMatchView): string {
  const [left, right] = board.rows as [CEETournamentScoreRow, CEETournamentScoreRow];
  const winner = left.rank < right.rank ? left : right;
  const won = `第 ${board.game} 局 ${entrants.find(({ id }) => id === winner.entrantId)!.name}胜`;
  const { totals } = duelGame({
    scores: [left.score, right.score],
    extra: left.extra === null ? null : [left.extra, right.extra],
  });
  const overtime = left.extra === null ? "" : `（加时 ${left.extra} : ${right.extra}）`;
  return `${won}，${totals.join(" : ")}${overtime}`;
}

function questionNotice(match: CEETournamentMatchView, replay: boolean): LiveNotice | null {
  const { question, board } = match;
  if (!question) return openingNotice(match);
  if (question.phase === "guessing") return null;
  // 回放里没有人在等，下一题就在时间轴上。
  const countdown = replay ? null : countdownOf(match);
  const wait = replay || countdown ? null : waitingText(match);
  if (question.phase === "voided")
    return notice("warning", `第 ${question.number} 题作废：${question.voidNote}`, {
      next: wait,
      countdown,
    });
  if (board.betweenGames) return notice("info", gameText(match), { next: wait, countdown });
  // 新的一局还没开题：上一局最后一题的得分已经清掉，不能再挂着。
  if (board.game > 1 && !board.questions && board.phase === "regulation")
    return notice("info", `第 ${board.game} 局`, { next: wait, countdown });
  const answer = question.answer ? null : "等导播公布答案";
  return notice("info", questionResult(match)!, {
    next: sentence(playoffText(match), answer, wait),
    countdown,
  });
}

/** 此刻在等什么，或这场的结果；正在答题又没有别的事为 null，由各方的进度自己说明。 */
export const liveNotice = (
  match: CEETournamentMatchView,
  { loss = null, replay = false }: { loss?: LiveLoss | null; replay?: boolean } = {}
): LiveNotice | null =>
  resultNotice(match) ??
  (loss && lossNotice(match, loss)) ??
  pauseNotice(match) ??
  windowNotice(match) ??
  questionNotice(match, replay);

// ---------- 猜测 ----------

/** 反馈表的每个比较项由哪一项线索放行；登场年份一项管最早与最晚两格。 */
const FIELD_CLUE: Record<CEEValueField, CEETournamentClue> = {
  gender: "gender",
  popularity: "popularity",
  appearancesCount: "appearancesCount",
  rating: "rating",
  latestAppearance: "year",
  earliestAppearance: "year",
};
const TAG_CLUES: readonly CEETournamentClue[] = [
  "sharedAppearances",
  "subjectTags",
  "characterTags",
  "voiceActors",
  "extraTags",
];
/** 只画放行的列：没放行的数据服务端本来就没给，画出来全是「未知」。 */
export const clueColumns = (clues: readonly CEETournamentClue[]): CEEFeedbackColumns => ({
  fields: CEE_ALL_COLUMNS.fields.filter((field) => clues.includes(FIELD_CLUE[field])),
  tags: TAG_CLUES.some((clue) => clues.includes(clue)),
});

/**
 * 作答表空着时怎么说；还在答题、只是没人猜的为 null。
 * 选手看不到别人的作答，空着不等于没猜，要说清什么时候看得到。
 */
export function noGuessText(match: CEETournamentMatchView, entrantId?: string): string | null {
  const own = ownSideId(match);
  if (own !== null && !match.result && entrantId !== own)
    return `${match.entrants.length > 2 ? "别人" : "对手"}猜了什么，打完整场才公开`;
  if (match.question?.phase === "guessing") return null;
  if (own === null || entrantId !== own)
    return entrantId === undefined ? "这一题没有人作答" : "这一题没有猜";
  const team = match.seats.filter((seat) => seat.entrantId === own).length > 1;
  return `${team ? "你们" : "你"}这一题没有猜`;
}
/** `team` 只在各方混在一张表里时给，写明这一条是哪一队猜的。 */
export const guessEntry = (guess: CEETournamentGuess, team?: string): CEEFeedbackEntry => ({
  ...guess,
  playerName:
    team && team !== guess.playerName ? `${team} · ${guess.playerName}` : guess.playerName,
  mark: guess.banned ? "系列已锁" : guess.franchise ? "同系列" : null,
  blank: guess.banned ? "已锁的系列不给线索，这次照常算一次机会" : "公布答案后显示",
});

// ---------- 裁决 ----------

/** 裁判接下来要按的那一个：暂停了就继续，一局打完开下一局，不然开下一题。能不能按看 `actions` 里的同名项。 */
export function nextRuling({
  pause,
  board,
  question,
}: CEETournamentMatchView): Extract<
  CEETournamentRuling,
  { kind: "start" | "resume" | "nextGame" }
> {
  if (pause) return { kind: "resume", force: false };
  if (board.betweenGames) return { kind: "nextGame", game: board.game + 1 };
  return { kind: "start", number: (question?.number ?? 0) + 1, force: false };
}

/** 这一场的答案由裁判自己选角色，不由系统抽。 */
export const refereePicks = ({ rules }: Pick<CEETournamentMatchView, "rules">): boolean =>
  rules.settings.answerMode === "manual";

/** 裁决写成一个动作：「小岚想……」与按钮上的字共用。 */
export function rulingText(match: CEETournamentMatchView, ruling: CEETournamentRuling): string {
  switch (ruling.kind) {
    case "start":
      return `${ruling.force ? "不等没到的人，" : ""}${refereePicks(match) ? "出" : "开始"}第 ${ruling.number} 题`;
    case "void":
      return `作废第 ${ruling.number} 题`;
    case "resume":
      return `${ruling.force ? "不等没到的人，" : ""}继续比赛`;
    case "resetBans":
      return "清空已锁的系列";
    case "nextGame":
      return `开始第 ${ruling.game} 局`;
    case "award":
      return match.entrants.length === 2
        ? `判 ${namesOf(match, ruling.ranking[0] ?? [])} 获胜`
        : `按 ${namesOf(match, ruling.ranking.flat())} 的名次结束比赛`;
  }
}
/**
 * 不等没回来的人会怎样：限时的计时照走，到时没猜照样扣次数；不限时的没有「到时」，这一题会一直等着。
 * 缺的不是选手（例如导播不在）时没有后果，为 null。
 */
export function absenceText({
  seats,
  rules,
  practice,
}: Pick<CEETournamentMatchView, "seats" | "rules" | "practice">): string | null {
  if (seats.every(({ id, online }) => online || isVacantSeat({ practice }, id))) return null;
  if (!rules.settings.timeLimit)
    return "这一场不限时，没回来的人不猜，这一题就结束不了，只能作废。";
  const teams = new Set(seats.map(({ entrantId }) => entrantId)).size < seats.length;
  return `没回来的人计时照走，到时没猜照样扣次数${teams ? "；整队都不在的，每次到时扣一次" : ""}。`;
}

/** 裁判记录里的一条，写成已经发生的事。 */
export function rulingEntryText(
  match: CEETournamentMatchView,
  { kind, number, ranking }: Pick<CEETournamentRulingEntry, "kind" | "number" | "ranking">
): string {
  switch (kind) {
    case "void":
      return `第 ${number} 题作废`;
    case "start":
      return `没等人到齐，开了第 ${number} 题`;
    case "resume":
      return `没等人回来，继续第 ${number} 题`;
    case "resetBans":
      return `第 ${number} 题之后，清空已锁的系列`;
    case "award":
    case "reaward": {
      const verb = kind === "award" ? "裁定" : "改判";
      return match.entrants.length === 2
        ? `${verb} ${namesOf(match, ranking![0]!)} 获胜`
        : `${verb}名次：${namesOf(match, ranking!.flat())}`;
    }
  }
}
/** 这一条是谁裁的：几位裁判一起定的写明是谁提的；看不到是谁的为 null。 */
export function signersText(by: CEETournamentRulingEntry["by"]): string | null {
  if (!by) return null;
  const [author, ...agreed] = by;
  if (!author) return "自动";
  return agreed.length ? `${author} 提出，${agreed.join("、")} 同意` : `${author} 决定`;
}

/** 裁决没能生效的原因。 */
export function motionEndText({ reason, by }: NonNullable<CEETournamentMotionView["ended"]>) {
  switch (reason) {
    case "rejected":
      return `${by ?? "有裁判"}不同意`;
    case "withdrawn":
      return `${by ?? "提出的人"}撤回了`;
    case "expired":
      return "过了时限没有都同意";
    case "obsolete":
      return "局面已经变了";
    case "failed":
      return "都同意了，但没能执行";
  }
}
