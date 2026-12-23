import type { ReactNode } from "react";
import {
  Check,
  CircleCheck,
  Clock3,
  DoorOpen,
  Flag,
  MessageCircle,
  Moon,
  PencilLine,
  Puzzle,
  Vote,
  type LucideIcon,
} from "lucide-react";
import { gridColumns } from "@/components/admin/GridColumns";
import type {
  ChapterView,
  EntryContent,
  EntryView,
  GuessOutcome,
  StrikeView,
} from "@/lib/AdminGameRecord";
import { cn } from "@/lib/Utils";
import { GUTTER, GUTTER_COLUMNS } from "./RecordGutter";

const BALLOT_COLUMNS = gridColumns("minmax(0,1fr) auto", "fit-content(14rem) auto minmax(0,1fr)");

/** `0:12`、`12:40`、`1:02:03` */
const clockOf = (offset: number) => {
  const seconds = Math.round(offset / 1000);
  const pad = (value: number) => String(value).padStart(2, "0");
  const minutes = Math.floor(seconds / 60);
  return minutes < 60
    ? `${minutes}:${pad(seconds % 60)}`
    : `${Math.floor(minutes / 60)}:${pad(minutes % 60)}:${pad(seconds % 60)}`;
};

interface Mark {
  /** 不给图标的是一枚小圆点：没猜中是常态，不值得一个图标。 */
  icon?: LucideIcon;
  tone: string;
}

const GUESS: Record<GuessOutcome, Mark & { label: string; text: string }> = {
  first: {
    icon: CircleCheck,
    tone: "text-primary",
    label: "最先猜中",
    text: "text-primary font-medium",
  },
  correct: { icon: Check, tone: "text-foreground", label: "猜中", text: "text-foreground" },
  close: {
    icon: Puzzle,
    tone: "text-muted-foreground",
    label: "同一部作品",
    text: "text-muted-foreground",
  },
  wrong: { tone: "text-muted-foreground", label: "没猜中", text: "text-muted-foreground" },
  timeout: {
    icon: Clock3,
    tone: "text-muted-foreground",
    label: "超时",
    text: "text-muted-foreground",
  },
  gaveUp: {
    icon: Flag,
    tone: "text-muted-foreground",
    label: "放弃",
    text: "text-muted-foreground",
  },
};

const MARKS: Record<Exclude<EntryContent["kind"], "guess">, Mark> = {
  speech: { icon: MessageCircle, tone: "text-muted-foreground" },
  vote: { icon: Vote, tone: "text-foreground" },
  night: { icon: Moon, tone: "text-foreground" },
  blankGuess: { icon: PencilLine, tone: "text-foreground" },
  removal: { icon: DoorOpen, tone: "text-muted-foreground" },
};

const Name = ({ children }: { children: ReactNode }) => (
  <span className="font-medium text-foreground">{children}</span>
);

/** 人名与内容之间的空当。用空格而不是外边距：折到下一行时空当留在上一行末尾，不会缩进。 */
const Gap = () => <span className="whitespace-pre-wrap">{"  "}</span>;

/** 一批人名，用顿号隔开。 */
const Names = ({ names }: { names: string[] }) => <Name>{names.join("、")}</Name>;

/** 一段经过的结论：谁出局，或者没有人出局。 */
function Verdict({ out, otherwise }: { out: string[]; otherwise: string }) {
  return out.length ? (
    <p>
      <Names names={out} /> 出局
    </p>
  ) : (
    <p className="text-muted-foreground">{otherwise}</p>
  );
}

function Guess({ entry }: { entry: Extract<EntryContent, { kind: "guess" }> }) {
  const { label, text } = GUESS[entry.outcome];
  const solved = entry.outcome === "first" || entry.outcome === "correct";
  return (
    // 窄屏结果接在这句话后面：单独占一列会把长名字挤成两三个字一行。
    <div className="break-words sm:flex sm:items-baseline sm:gap-3">
      <p className="inline sm:block sm:min-w-0 sm:flex-1">
        {entry.name ? <Name>{entry.name}</Name> : null}
        {entry.name && entry.answer ? <Gap /> : null}
        {entry.answer ? (
          <span className={solved ? undefined : "text-muted-foreground"}>{entry.answer}</span>
        ) : null}
        <Gap />
      </p>
      <span className={cn("shrink-0 text-xs whitespace-nowrap", text)}>{label}</span>
    </div>
  );
}

function Speech({ entry }: { entry: Extract<EntryContent, { kind: "speech" }> }) {
  return (
    <p className="break-words">
      <Name>{entry.name}</Name>
      {entry.note ? (
        <span className="ml-1.5 text-xs text-muted-foreground">{entry.note}</span>
      ) : null}
      <Gap />
      {entry.text ? `「${entry.text}」` : <span className="text-muted-foreground">没有说话</span>}
    </p>
  );
}

function BallotRow({
  target,
  count,
  voters,
}: {
  target: ReactNode;
  count: string;
  voters: string[];
}) {
  return (
    <li className="col-span-full grid grid-cols-subgrid items-baseline">
      <span className="break-words">{target}</span>
      <span className="text-xs tabular-nums">{count}</span>
      <span className="text-xs break-words text-muted-foreground max-sm:col-span-full">
        {voters.join("、")}
      </span>
    </li>
  );
}

function Ballots({ entry }: { entry: Extract<EntryContent, { kind: "vote" }> }) {
  return (
    <div className="grid gap-1.5">
      <p className="font-medium">{entry.title}</p>
      {entry.ballots.length || entry.abstained.length ? (
        <ul
          className="grid grid-cols-(--narrow) gap-x-3 gap-y-1 sm:grid-cols-(--columns)"
          style={BALLOT_COLUMNS}
        >
          {entry.ballots.map((ballot, index) => (
            <BallotRow
              key={index}
              target={ballot.target}
              count={`${ballot.voters.length} 票`}
              voters={ballot.voters}
            />
          ))}
          {entry.abstained.length ? (
            <BallotRow
              target={<span className="text-muted-foreground">弃票</span>}
              count={`${entry.abstained.length} 人`}
              voters={entry.abstained}
            />
          ) : null}
        </ul>
      ) : null}
      <Verdict out={entry.out} otherwise={entry.verdict} />
    </div>
  );
}

function Strike({ strike }: { strike: StrikeView }) {
  return (
    <p className="break-words">
      <Name>{strike.actor}</Name>
      {strike.role ? <span className="text-muted-foreground">（{strike.role}）</span> : null}
      {strike.backfired ? " 想刀 " : " 刀了 "}
      <Name>{strike.target}</Name>
      {strike.backfired ? "，出局的是自己" : null}
    </p>
  );
}

function Night({ entry }: { entry: Extract<EntryContent, { kind: "night" }> }) {
  return (
    <div className="grid gap-1">
      {entry.strikes.map((strike, index) => (
        <Strike key={index} strike={strike} />
      ))}
      {entry.idle.length ? (
        <p className="break-words text-muted-foreground">{entry.idle.join("、")} 没有动手</p>
      ) : null}
      <Verdict out={entry.out} otherwise="平安夜，没有人出局" />
    </div>
  );
}

function BlankGuess({ entry }: { entry: Extract<EntryContent, { kind: "blankGuess" }> }) {
  return (
    <p className="break-words">
      <Name>{entry.name}</Name> 是白板，猜词
      {entry.words.map((word) => `「${word}」`).join("和")}
      {entry.success === null ? null : entry.success ? (
        <>
          ，<Name>猜对了</Name>
        </>
      ) : (
        "，没猜对"
      )}
    </p>
  );
}

function EntryBody({ entry }: { entry: EntryContent }) {
  switch (entry.kind) {
    case "guess":
      return <Guess entry={entry} />;
    case "speech":
      return <Speech entry={entry} />;
    case "vote":
      return <Ballots entry={entry} />;
    case "night":
      return <Night entry={entry} />;
    case "blankGuess":
      return <BlankGuess entry={entry} />;
    case "removal":
      return (
        <p className="break-words text-muted-foreground">
          <Name>{entry.name}</Name> {entry.reason}
        </p>
      );
  }
}

function Entry({ entry, first, last }: { entry: EntryView; first: boolean; last: boolean }) {
  const { icon: Icon, tone } = entry.kind === "guess" ? GUESS[entry.outcome] : MARKS[entry.kind];
  return (
    <li className={cn(GUTTER, "text-sm")} style={GUTTER_COLUMNS}>
      <span className="py-1 font-mono text-xs leading-5 tabular-nums text-muted-foreground">
        {entry.offset === null ? null : clockOf(entry.offset)}
      </span>
      <div className="flex gap-x-3">
        <span aria-hidden="true" className="relative flex w-4 shrink-0 justify-center">
          {/* 细线穿过每一行的正中，图标用卡片底色把它断开；头尾两行只画到自己的图标为止，只有一行就不画。 */}
          {first && last ? null : (
            <span
              className={cn(
                "absolute w-px bg-border",
                first ? "top-3.5 bottom-0" : last ? "top-0 h-3.5" : "inset-y-0"
              )}
            />
          )}
          <span
            className={cn("relative mt-1 grid h-5 place-items-center self-start bg-card", tone)}
          >
            {Icon ? (
              <Icon className="size-3.5" />
            ) : (
              <span className="size-1.5 rounded-full bg-muted-foreground/55" />
            )}
          </span>
        </span>
        <div className="min-w-0 flex-1 py-1">
          <EntryBody entry={entry} />
        </div>
      </div>
    </li>
  );
}

/** 一个回合的经过：一列时间、一条细线、一句人话；分昼夜的游戏按天断开。 */
export function RecordTimeline({ chapters }: { chapters: ChapterView[] }) {
  return (
    <div className="grid gap-3">
      {chapters.map((chapter) => (
        <section key={chapter.key} aria-label={chapter.title ?? "经过"}>
          {chapter.title ? (
            <h5 className="mb-1 text-xs font-semibold text-muted-foreground">{chapter.title}</h5>
          ) : null}
          <ol>
            {chapter.entries.map((entry, index) => (
              <Entry
                key={entry.key}
                entry={entry}
                first={index === 0}
                last={index === chapter.entries.length - 1}
              />
            ))}
          </ol>
        </section>
      ))}
    </div>
  );
}
