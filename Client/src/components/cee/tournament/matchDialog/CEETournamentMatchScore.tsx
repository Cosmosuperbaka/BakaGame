import { CircleCheck, Crown } from "lucide-react";
import type { CEETournamentGameScore } from "@bakagame/shared";
import { AnimatedNumber } from "@/components/ui/AnimatedNumber";
import { Badge } from "@/components/ui/Badge";
import {
  duelGame,
  type Matchup,
  type MatchupLine,
  type MatchupRow,
} from "@/lib/tournament/Matchup";
import { cn } from "@/lib/Utils";
import { CEETournamentDuelScore } from "../CEETournamentDuelScore";
import { CEETournamentName } from "../CEETournamentName";
import { CEETournamentOvertime } from "../CEETournamentOvertime";
import { useCEETournamentScope } from "../CEETournamentScope";

type Lines = ReadonlyMap<string, MatchupLine>;

/** 赢了的一方：深浅之外再给一个皇冠，不用比分也看得出是谁。 */
const WinnerMark = ({ className }: { className: string }) => (
  <>
    <Crown aria-hidden="true" className={cn("text-primary", className)} />
    <span className="sr-only">获胜：</span>
  </>
);
/** 前几名都算胜的混战：谁也不是冠军，不戴皇冠。 */
const PassMark = ({ className }: { className: string }) => (
  <>
    <CircleCheck aria-hidden="true" className={cn("text-success", className)} />
    <span className="sr-only">胜出：</span>
  </>
);

/** 一对一的一方：名字、成员，赢家头上带皇冠、输家变淡。另一边空出同样高的一行，两边又都从上往下排，名字才在同一条线上。 */
function Side({
  row,
  line,
  own,
  marked,
}: {
  row: MatchupRow;
  line: MatchupLine | undefined;
  own: boolean;
  /** 有一边是我方。 */
  marked: boolean;
}) {
  return (
    <div className="min-w-0 space-y-1 text-center">
      <p className={cn((row.won === false || !row.entrantId) && "text-muted-foreground")}>
        {row.won === null ? null : (
          <span className="flex h-6 items-center justify-center">
            {row.won ? <WinnerMark className="size-5" /> : null}
          </span>
        )}
        <CEETournamentName name={row.name} className="text-base sm:text-lg" />
      </p>
      {line?.text ? (
        <p className="cee-names text-xs text-muted-foreground text-balance">{line.text}</p>
      ) : null}
      {line?.tag ? <Badge size="xs">{line.tag}</Badge> : null}
      {marked ? (
        <span className="flex min-h-7 items-center justify-center">
          {own ? <Badge variant="active">我方</Badge> : null}
        </span>
      ) : null}
    </div>
  );
}

function Duel({ matchup, lines }: { matchup: Matchup; lines: Lines }) {
  const { own } = useCEETournamentScope();
  const [left, right] = matchup.rows;
  if (!left || !right) return null;
  const isOwn = ({ entrantId }: MatchupRow) => entrantId !== null && own.has(entrantId);
  const marked = isOwn(left) || isOwn(right);
  const lineOf = ({ entrantId }: MatchupRow) =>
    entrantId === null ? undefined : lines.get(entrantId);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-start gap-2 py-2 sm:gap-4">
      <Side row={left} line={lineOf(left)} own={isOwn(left)} marked={marked} />
      <span className="cee-detail-middle">
        <CEETournamentDuelScore matchup={matchup} size="dialog" />
      </span>
      <Side row={right} line={lineOf(right)} own={isOwn(right)} marked={marked} />
    </div>
  );
}

/** 混战：一方一行，名次在前、得分在后，与其余之间一道虚线；只有一方胜出时他戴皇冠，好几方都算胜的打勾。 */
function Brawl({ matchup: { rows, cut }, lines }: { matchup: Matchup; lines: Lines }) {
  const { own } = useCEETournamentScope();
  const Mark = rows.filter(({ won }) => won).length > 1 ? PassMark : WinnerMark;
  // 只留下名单的一场谁也没有名次，不必空出那一列。
  const ranked = rows.some(({ rank }) => rank !== null);
  return (
    <ol className="font-ui">
      {rows.map((row, index) => {
        const line = row.entrantId === null ? undefined : lines.get(row.entrantId);
        return (
          <li
            key={row.entrantId ?? index}
            className={cn(
              "flex items-center gap-3 border-t py-1.5 first:border-t-0",
              index > 0 && index === cut && "border-dashed border-foreground/30"
            )}
          >
            {ranked ? (
              <span className="w-6 shrink-0 text-center font-serif text-base font-semibold text-muted-foreground tabular-nums">
                {row.rank ?? ""}
              </span>
            ) : null}
            <span
              className={cn("min-w-0 flex-1 text-sm", row.won === false && "text-muted-foreground")}
            >
              <span className={cn("flex items-center gap-1.5", row.won && "font-semibold")}>
                {row.won ? <Mark className="size-4 shrink-0" /> : null}
                <span className="min-w-0 truncate">{row.name}</span>
                {row.entrantId && own.has(row.entrantId) ? (
                  <Badge variant="active" size="xs" className="shrink-0">
                    我方
                  </Badge>
                ) : null}
              </span>
              {line?.text ? (
                <span className="block text-xs text-muted-foreground tabular-nums">
                  {line.text}
                </span>
              ) : null}
            </span>
            {row.extra === null ? null : (
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                加赛 {row.extra}
              </span>
            )}
            {row.before === null ? null : (
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                裁定时 {row.before}
              </span>
            )}
            {row.verdict ? (
              <span
                className={cn(
                  "w-12 shrink-0 text-right font-serif text-lg font-semibold",
                  row.won === false && "text-muted-foreground"
                )}
              >
                {row.verdict}
              </span>
            ) : null}
            {row.score === null ? null : (
              <AnimatedNumber
                value={row.score}
                className="w-12 shrink-0 text-right font-serif text-2xl font-semibold"
              />
            )}
          </li>
        );
      })}
    </ol>
  );
}

type Game = Pick<CEETournamentGameScore, "scores" | "extra"> & {
  /** 比分看不出谁赢了时写明。 */
  note?: string | null;
};
const pairText = (scores: readonly (number | null)[]) =>
  scores.map((score) => score ?? "–").join(" : ");
/** 打完的各局；只打一局的不必再写一遍。打到加时的大字写总分，下面是决出胜负的加时比分。 */
function Games({ games }: { games: readonly Game[] }) {
  return (
    <ol className="flex flex-wrap justify-center gap-2 font-ui">
      {games.map(({ scores, extra, note }, index) => (
        <li
          key={index}
          className="flex flex-col items-center rounded-md border px-3 py-1.5 tabular-nums"
        >
          <span className="text-xs text-muted-foreground">第 {index + 1} 局</span>
          <span className="font-serif text-lg font-semibold">
            {pairText(duelGame({ scores, extra }).totals)}
          </span>
          {extra ? <CEETournamentOvertime scores={extra} className="text-xs" /> : null}
          {note ? <span className="text-xs text-muted-foreground">{note}</span> : null}
        </li>
      ))}
    </ol>
  );
}

/** 点开一场后最先看的一块：一对一左右对着写，混战一方一行；多局制再列各局比分。 */
export function CEETournamentMatchScore({
  matchup,
  lines,
  games,
}: {
  matchup: Matchup;
  lines: Lines;
  games: readonly Game[];
}) {
  return (
    <>
      {matchup.rows.length > 2 ? (
        <Brawl matchup={matchup} lines={lines} />
      ) : (
        <Duel matchup={matchup} lines={lines} />
      )}
      {matchup.bestOf > 1 && games.length ? <Games games={games} /> : null}
    </>
  );
}
