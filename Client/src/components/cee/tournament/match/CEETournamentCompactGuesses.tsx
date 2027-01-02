import { useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Check, Clock, EyeOff, Lightbulb, Link2, Timer, WifiOff, XCircle } from "lucide-react";
import type { CEECharacterView, CEETournamentMatchView } from "@bakagame/shared";
import {
  CEE_COMPARISON,
  CEE_FIELD_LABEL,
  CEE_TONE_CLASS,
  CEE_UNKNOWN_NUMBER,
  type CEEValueField,
} from "@/components/cee/CEEComparison";
import { CEECharacterImage } from "@/components/cee/CEECharacterImage";
import { CEEGenderMark } from "@/components/cee/CEEGenderMark";
import { AnimatedNumber } from "@/components/ui/AnimatedNumber";
import { Badge } from "@/components/ui/Badge";
import { PresenceBoundary } from "@/components/ui/PresenceBoundary";
import { useScrollFade } from "@/hooks/UseScrollFade";
import { useSecondsLeft } from "@/hooks/UseSecondsLeft";
import { listContainer, listItem, skeletonFade } from "@/lib/motion/Choreography";
import {
  clueFlip,
  clueFlipChip,
  clueFlipFade,
  clueFlipName,
  clueFlipRow,
  clueHammer,
  statusGlyphSwap,
} from "@/lib/motion/NamedMoves";
import { spring } from "@/lib/motion/Transitions";
import {
  compactClueValues,
  directorGuessColumns,
  hasTeamSeats,
  type CompactGuessColumn,
  type CompactGuessItem,
} from "@/lib/tournament/CompactGuesses";
import { TOURNAMENT_ENTRANT_STATUS_TEXT } from "@/lib/tournament/Labels";
import { clueColumns } from "@/lib/tournament/Live";
import { cn } from "@/lib/Utils";
import "../CEETournamentLive.css";

function ColumnCountdown({
  deadlineAt,
  remainingMs,
}: {
  deadlineAt: number | null;
  remainingMs: number | null;
}) {
  const secondsLeft = useSecondsLeft(deadlineAt);
  const shown =
    deadlineAt !== null ? secondsLeft : remainingMs !== null ? Math.ceil(remainingMs / 1000) : null;
  if (shown === null) return null;
  return (
    <span className="inline-flex items-center gap-0.5 tabular-nums text-muted-foreground">
      <Timer aria-hidden="true" className="size-3 shrink-0" />
      {shown}秒
    </span>
  );
}

function StatusChip({ status }: { status: CompactGuessColumn["status"] }) {
  const Icon =
    status === "solved"
      ? Check
      : status === "missed"
        ? XCircle
        : status === "playing"
          ? Clock
          : null;
  return (
    <AnimatePresence initial={false} mode="wait">
      <motion.span
        key={status}
        variants={statusGlyphSwap}
        initial="initial"
        animate="animate"
        exit="exit"
        className={cn(
          "inline-flex items-center gap-0.5 font-ui text-2xs",
          status === "solved"
            ? "text-success"
            : status === "missed"
              ? "text-destructive"
              : "text-muted-foreground"
        )}
      >
        {Icon ? <Icon aria-hidden="true" className="size-3 shrink-0" /> : null}
        {TOURNAMENT_ENTRANT_STATUS_TEXT[status]}
      </motion.span>
    </AnimatePresence>
  );
}

function guessOutcomeMark(guess: CompactGuessItem["guess"]): string | null {
  if (guess.correct) return "猜中";
  if (guess.banned) return "系列已锁";
  if (guess.franchise) return "同系列";
  return guess.partial ? "作品命中" : null;
}

function CompactGuessPortrait({
  character,
}: {
  character: CompactGuessItem["guess"]["character"];
}) {
  if (character) return <CEECharacterImage character={character} className="h-10 w-8 shrink-0" />;
  return (
    <span
      aria-hidden="true"
      className="flex h-10 w-8 shrink-0 items-center justify-center rounded-md bg-foreground/8 text-muted-foreground"
    >
      <EyeOff className="size-3.5" />
    </span>
  );
}

function CompactValueChip({
  field,
  data,
  flip,
}: {
  field: CEEValueField;
  data: ReturnType<typeof compactClueValues>[number]["data"];
  flip: boolean;
}) {
  const { label, icon: Icon, tone } = CEE_COMPARISON[data.comparison];
  const missing = data.value === "" || data.value === "?" || data.value === CEE_UNKNOWN_NUMBER;
  return (
    <motion.span
      variants={flip ? clueFlipChip : undefined}
      title={`${CEE_FIELD_LABEL[field]}：${label}`}
      className={cn(
        "inline-flex h-5 items-center gap-0.5 rounded border px-1 text-2xs tabular-nums",
        CEE_TONE_CLASS[tone]
      )}
    >
      {field === "gender" ? (
        <CEEGenderMark gender={missing ? "?" : (data.value as CEECharacterView["gender"])} />
      ) : (
        <span>{missing ? "未知" : data.value}</span>
      )}
      <Icon className="size-3 shrink-0" role="img" aria-label={label} />
    </motion.span>
  );
}

function CompactGuessClues({
  guess,
  allowedFields,
  showTags,
  fresh,
}: {
  guess: CompactGuessItem["guess"];
  allowedFields: readonly CEEValueField[];
  showTags: boolean;
  fresh: boolean;
}) {
  const { feedback } = guess;
  if (!feedback) {
    return guess.banned ? (
      <motion.p
        variants={fresh ? clueFlipFade : undefined}
        className="cee-compact-clues mt-1 text-2xs text-muted-foreground"
      >
        已锁系列，不给线索
      </motion.p>
    ) : null;
  }
  const matchedTags = showTags ? feedback.tags.filter((tag) => tag.matched && !tag.hidden) : [];
  const sharedCount = showTags ? feedback.sharedAppearances.length : 0;
  return (
    <div className="cee-compact-clues mt-1.5 space-y-1">
      {allowedFields.length ? (
        <div className="flex flex-wrap gap-1">
          {compactClueValues(feedback, allowedFields).map(({ field, data }) => (
            <CompactValueChip key={field} field={field} data={data} flip={fresh} />
          ))}
        </div>
      ) : null}
      {matchedTags.length || sharedCount ? (
        <motion.div variants={fresh ? clueFlipFade : undefined} className="flex flex-wrap gap-1">
          {matchedTags.map((tag, index) => (
            <Badge key={`${tag.kind}:${index}`} size="sm" variant="matched">
              {tag.text}
            </Badge>
          ))}
          {sharedCount ? (
            <Badge size="sm" variant="matched" className="gap-0.5">
              <Link2 aria-hidden="true" className="size-2.5" />
              共同 {sharedCount}
            </Badge>
          ) : null}
        </motion.div>
      ) : null}
    </div>
  );
}

function CompactGuessCard({
  item: { guess, attemptIndex },
  allowedFields,
  showTags,
  showActor,
  screen,
  fresh,
}: {
  item: CompactGuessItem;
  allowedFields: readonly CEEValueField[];
  showTags: boolean;
  showActor: boolean;
  /** 直播画面上没有悬停可看全名：角色名最多写两行，序号让到下一行。 */
  screen: boolean;
  fresh: boolean;
}) {
  const { character } = guess;
  const order = (
    <span className="shrink-0 font-mono text-2xs text-muted-foreground tabular-nums">
      #{attemptIndex}
    </span>
  );
  const title = character ? character.nameCn || character.name : "暂不公开";
  const mark = guessOutcomeMark(guess);
  const OutcomeIcon = guess.correct ? Check : Lightbulb;

  return (
    <motion.li
      layout="position"
      transition={clueFlip.push}
      variants={fresh ? clueFlipRow : undefined}
      initial={fresh ? "initial" : false}
      animate="animate"
      custom={guess.correct}
      className={cn(
        "cee-compact-card relative overflow-hidden rounded-md bg-card p-2 text-xs",
        guess.correct ? "border-[max(2px,0.125rem)] border-success" : "border"
      )}
    >
      <motion.div variants={fresh ? clueFlipName : undefined} className="flex items-start gap-2">
        <CompactGuessPortrait character={character} />
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="flex items-baseline justify-between gap-1.5">
            <span
              className={cn(
                "min-w-0 font-medium leading-tight",
                screen ? "line-clamp-2 break-words" : "truncate",
                !character && "text-muted-foreground"
              )}
            >
              {title}
            </span>
            {screen ? null : order}
          </div>
          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-2xs text-muted-foreground">
            {screen ? order : null}
            {showActor ? <span className="truncate">{guess.playerName}</span> : null}
            {mark ? (
              <motion.span
                {...(fresh && guess.correct ? clueHammer : {})}
                className={cn(
                  "inline-flex items-center gap-0.5 font-medium",
                  guess.correct ? "text-success" : "text-warning"
                )}
              >
                <OutcomeIcon aria-hidden="true" className="size-3 shrink-0" />
                {mark}
              </motion.span>
            ) : null}
          </div>
        </div>
      </motion.div>
      <CompactGuessClues
        guess={guess}
        allowedFields={allowedFields}
        showTags={showTags}
        fresh={fresh}
      />
    </motion.li>
  );
}

interface ColumnHeaderProps {
  column: CompactGuessColumn;
  mode: "team" | "player";
  maxAttempts: number;
}

function OfflineMark() {
  return (
    <span className="inline-flex shrink-0 items-center gap-0.5 font-ui text-2xs text-warning">
      <WifiOff aria-hidden="true" className="size-3" />
      离线
    </span>
  );
}

function ColumnAttempts({ column, maxAttempts }: Omit<ColumnHeaderProps, "mode">) {
  return column.attempts === null ? null : (
    <span className="shrink-0 text-muted-foreground">
      {column.attempts}/{maxAttempts} 次
    </span>
  );
}

/**
 * 直播画面的列头尽量排成一行，把高度留给猜测。按队伍看时，比分、次数与读秒紧挨着就在比分板上，
 * 这里不再写一遍；按个人看时次数是各人自己的，照写。
 */
function ScreenColumnHeader({ column, mode, maxAttempts }: ColumnHeaderProps) {
  const note = column.teamName ?? column.members.join("、");
  return (
    <header className="flex flex-wrap items-baseline gap-x-2 border-b bg-muted/40 px-2.5 py-1 text-2xs tabular-nums">
      <h3 className="max-w-full truncate font-serif text-sm font-semibold">{column.label}</h3>
      {note ? (
        <p className="min-w-20 flex-1 truncate font-ui text-muted-foreground">{note}</p>
      ) : null}
      <StatusChip status={column.status} />
      {mode === "player" ? (
        <>
          <ColumnAttempts column={column} maxAttempts={maxAttempts} />
          <ColumnCountdown deadlineAt={column.deadlineAt} remainingMs={column.remainingMs} />
          {column.online === false ? <OfflineMark /> : null}
        </>
      ) : null}
    </header>
  );
}

function PageColumnHeader({ column, mode, maxAttempts }: ColumnHeaderProps) {
  return (
    <header className="space-y-1 border-b bg-muted/40 px-2.5 py-2">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="min-w-0 truncate font-serif text-sm font-semibold">{column.label}</h3>
        {mode === "team" && column.score !== null ? (
          <span className="shrink-0 font-serif text-base leading-none font-semibold tabular-nums">
            <AnimatedNumber value={column.score} />
          </span>
        ) : column.online === false ? (
          <OfflineMark />
        ) : null}
      </div>
      {column.teamName ? (
        <p className="truncate font-ui text-2xs text-muted-foreground">{column.teamName}</p>
      ) : column.members.length ? (
        <p className="truncate font-ui text-2xs text-muted-foreground">
          {column.members.join("、")}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-2xs tabular-nums">
        <StatusChip status={column.status} />
        <ColumnAttempts column={column} maxAttempts={maxAttempts} />
        <ColumnCountdown deadlineAt={column.deadlineAt} remainingMs={column.remainingMs} />
      </div>
    </header>
  );
}

function CompactColumn({
  column,
  mode,
  maxAttempts,
  allowedFields,
  showTags,
  showActor,
  screen,
  isFresh,
}: {
  column: CompactGuessColumn;
  mode: "team" | "player";
  maxAttempts: number;
  allowedFields: readonly CEEValueField[];
  showTags: boolean;
  showActor: boolean;
  screen: boolean;
  isFresh: (guess: CompactGuessItem["guess"]) => boolean;
}) {
  const [, scrollRef] = useScrollFade<HTMLDivElement>("y");
  const Header = screen ? ScreenColumnHeader : PageColumnHeader;
  return (
    <motion.section
      variants={listItem}
      layout="position"
      transition={{ layout: spring.settle }}
      aria-label={`${column.label}的猜测`}
      className={cn(
        "cee-compact-column flex min-w-0 flex-col rounded-md border bg-panel",
        screen && "min-h-0 overflow-hidden"
      )}
    >
      <Header column={column} mode={mode} maxAttempts={maxAttempts} />
      <div
        ref={scrollRef}
        className={cn(
          "scrollbar-hidden scroll-fade-y",
          screen ? "min-h-0 flex-1 overflow-y-auto p-1" : "p-2"
        )}
      >
        <div className="relative grid">
          <AnimatePresence initial={false} mode="popLayout">
            {column.guesses.length ? (
              <ul
                key="list"
                className={cn("min-w-0 [grid-area:1/1]", screen ? "space-y-1" : "space-y-1.5")}
              >
                {column.guesses.map((item) => (
                  <CompactGuessCard
                    key={item.guess.id}
                    item={item}
                    allowedFields={allowedFields}
                    showTags={showTags}
                    showActor={showActor}
                    screen={screen}
                    fresh={isFresh(item.guess)}
                  />
                ))}
              </ul>
            ) : (
              <motion.p
                key="empty"
                exit={skeletonFade.exit}
                className="py-4 text-center text-2xs text-muted-foreground [grid-area:1/1]"
              >
                还没有猜
              </motion.p>
            )}
          </AnimatePresence>
        </div>
      </div>
    </motion.section>
  );
}

/** 直播画面一排最多放几列：一对一占满画面宽，混战的榜占去一边。 */
const SCREEN_COLUMNS = { duel: 6, brawl: 4 };

/** 直播画面把各列平均分到几排，每排都不超过放得下的列数。 */
function screenColumnCount(count: number, brawl: boolean): number {
  const rows = Math.ceil(count / (brawl ? SCREEN_COLUMNS.brawl : SCREEN_COLUMNS.duel));
  return Math.ceil(count / Math.max(1, rows));
}

function CompactGuessesBoard({
  match,
  mode,
  screen,
}: {
  match: CEETournamentMatchView;
  mode: "team" | "player";
  screen: boolean;
}) {
  const [, scrollRef] = useScrollFade<HTMLDivElement>("x");
  const reducedMotion = useReducedMotion();
  const [seenAtMount] = useState(
    () => new Set((match.question?.guesses ?? []).map((guess) => guess.id))
  );
  const isFresh = (guess: CompactGuessItem["guess"]) =>
    !reducedMotion && !seenAtMount.has(guess.id);

  const columns = directorGuessColumns(match, mode);
  const { fields, tags } = clueColumns(match.rules.clues);
  const showActor = mode === "team" && hasTeamSeats(match);
  const crowded = !screen && columns.length > 4;
  const perRow = screen
    ? screenColumnCount(columns.length, match.entrants.length > 2)
    : columns.length;

  return (
    <div
      ref={scrollRef}
      data-compact-view={mode}
      className={cn(
        "cee-compact-board scrollbar-hidden scroll-fade-x",
        screen && "min-h-0 min-w-0 flex-1",
        crowded ? "overflow-x-auto pb-1" : "overflow-x-visible"
      )}
    >
      <PresenceBoundary>
        <motion.div
          variants={listContainer(columns.length)}
          initial="initial"
          animate="animate"
          className={cn(
            "cee-compact-grid grid gap-2.5",
            crowded && "cee-compact-grid-scroll",
            screen && "h-full min-h-0"
          )}
          style={
            {
              "--cee-compact-cols": Math.max(1, perRow),
            } as React.CSSProperties
          }
        >
          {columns.map((column) => (
            <CompactColumn
              key={column.key}
              column={column}
              mode={mode}
              maxAttempts={match.rules.settings.maxAttempts}
              allowedFields={fields}
              showTags={tags}
              showActor={showActor}
              screen={screen}
              isFresh={isFresh}
            />
          ))}
        </motion.div>
      </PresenceBoundary>
    </div>
  );
}

/**
 * 类似 CCB 的竖排精简猜测视角：按队伍或按个人分列横向排开，每列内最新猜测在上。
 * 换题时重置已见集合；实时新到的猜测沿用与作答表一致的翻牌与落锤动效，减弱动效下直接落位。
 */
export function CEETournamentCompactGuesses({
  match,
  mode,
  screen = false,
}: {
  match: CEETournamentMatchView;
  mode: "team" | "player";
  screen?: boolean;
}) {
  return (
    <CompactGuessesBoard
      key={match.question?.number ?? 0}
      match={match}
      mode={mode}
      screen={screen}
    />
  );
}
