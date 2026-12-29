import {
  Check,
  Clock,
  EyeOff,
  Lightbulb,
  Link2,
  Timer,
  WifiOff,
  XCircle,
} from "lucide-react";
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
import { Badge } from "@/components/ui/Badge";
import { useScrollFade } from "@/hooks/UseScrollFade";
import { useSecondsLeft } from "@/hooks/UseSecondsLeft";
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
    deadlineAt !== null
      ? secondsLeft
      : remainingMs !== null
        ? Math.ceil(remainingMs / 1000)
        : null;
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
    <span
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
    </span>
  );
}

function guessOutcomeMark(guess: CompactGuessItem["guess"]): string | null {
  if (guess.correct) return "猜中";
  if (guess.banned) return "系列已锁";
  if (guess.franchise) return "同系列";
  return guess.partial ? "作品命中" : null;
}

function CompactGuessPortrait({ character }: { character: CompactGuessItem["guess"]["character"] }) {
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
}: {
  field: CEEValueField;
  data: ReturnType<typeof compactClueValues>[number]["data"];
}) {
  const { label, icon: Icon, tone } = CEE_COMPARISON[data.comparison];
  const missing = data.value === "" || data.value === "?" || data.value === CEE_UNKNOWN_NUMBER;
  return (
    <span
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
    </span>
  );
}

function CompactGuessClues({
  guess,
  allowedFields,
  showTags,
}: {
  guess: CompactGuessItem["guess"];
  allowedFields: readonly CEEValueField[];
  showTags: boolean;
}) {
  const { feedback } = guess;
  if (!feedback) {
    return guess.banned ? (
      <p className="mt-1 text-2xs text-muted-foreground">已锁系列，不给线索</p>
    ) : null;
  }
  const matchedTags = showTags ? feedback.tags.filter((tag) => tag.matched && !tag.hidden) : [];
  const sharedCount = showTags ? feedback.sharedAppearances.length : 0;
  return (
    <div className="mt-1.5 space-y-1">
      {allowedFields.length ? (
        <div className="flex flex-wrap gap-1">
          {compactClueValues(feedback, allowedFields).map(({ field, data }) => (
            <CompactValueChip key={field} field={field} data={data} />
          ))}
        </div>
      ) : null}
      {matchedTags.length || sharedCount ? (
        <div className="flex flex-wrap gap-1">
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
        </div>
      ) : null}
    </div>
  );
}

function CompactGuessCard({
  item: { guess, attemptIndex },
  allowedFields,
  showTags,
  showActor,
}: {
  item: CompactGuessItem;
  allowedFields: readonly CEEValueField[];
  showTags: boolean;
  showActor: boolean;
}) {
  const { character } = guess;
  const title = character ? character.nameCn || character.name : "暂不公开";
  const mark = guessOutcomeMark(guess);
  const OutcomeIcon = guess.correct ? Check : Lightbulb;

  return (
    <li
      className={cn(
        "relative overflow-hidden rounded-md border bg-card p-2 text-xs",
        guess.correct && "border-success/50"
      )}
    >
      {guess.correct ? (
        <span aria-hidden="true" className="absolute inset-y-0 left-0 w-[3px] bg-success" />
      ) : null}
      <div className="flex items-start gap-2">
        <CompactGuessPortrait character={character} />
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="flex items-baseline justify-between gap-1.5">
            <span
              className={cn(
                "min-w-0 truncate font-medium leading-tight",
                !character && "text-muted-foreground"
              )}
            >
              {title}
            </span>
            <span className="shrink-0 font-mono text-2xs text-muted-foreground tabular-nums">
              #{attemptIndex}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-2xs text-muted-foreground">
            {showActor ? <span className="truncate">{guess.playerName}</span> : null}
            {mark ? (
              <span
                className={cn(
                  "inline-flex items-center gap-0.5 font-medium",
                  guess.correct ? "text-success" : "text-warning"
                )}
              >
                <OutcomeIcon aria-hidden="true" className="size-3 shrink-0" />
                {mark}
              </span>
            ) : null}
          </div>
        </div>
      </div>
      <CompactGuessClues guess={guess} allowedFields={allowedFields} showTags={showTags} />
    </li>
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
}: {
  column: CompactGuessColumn;
  mode: "team" | "player";
  maxAttempts: number;
  allowedFields: readonly CEEValueField[];
  showTags: boolean;
  showActor: boolean;
  screen: boolean;
}) {
  const [, scrollRef] = useScrollFade<HTMLDivElement>("y");
  return (
    <section
      aria-label={`${column.label}的猜测`}
      className={cn(
        "flex min-w-0 flex-col rounded-md border bg-panel",
        screen && "min-h-0 flex-1 overflow-hidden"
      )}
    >
      <header className="space-y-1 border-b bg-muted/40 px-2.5 py-2">
        <div className="flex items-baseline justify-between gap-2">
          <h3 className="min-w-0 truncate font-serif text-sm font-semibold">{column.label}</h3>
          {mode === "team" && column.score !== null ? (
            <span className="shrink-0 font-serif text-base leading-none font-semibold tabular-nums">
              {column.score}
            </span>
          ) : column.online === false ? (
            <span className="inline-flex shrink-0 items-center gap-0.5 font-ui text-2xs text-warning">
              <WifiOff aria-hidden="true" className="size-3" />
              离线
            </span>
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
          {column.attempts !== null ? (
            <span className="text-muted-foreground">
              {column.attempts}/{maxAttempts} 次
            </span>
          ) : null}
          <ColumnCountdown deadlineAt={column.deadlineAt} remainingMs={column.remainingMs} />
        </div>
      </header>
      <div
        ref={scrollRef}
        className={cn(
          "scrollbar-hidden scroll-fade-y p-2",
          screen && "min-h-0 flex-1 overflow-y-auto"
        )}
      >
        {column.guesses.length ? (
          <ul className="space-y-1.5">
            {column.guesses.map((item) => (
              <CompactGuessCard
                key={item.guess.id}
                item={item}
                allowedFields={allowedFields}
                showTags={showTags}
                showActor={showActor}
              />
            ))}
          </ul>
        ) : (
          <p className="py-4 text-center text-2xs text-muted-foreground">还没有猜</p>
        )}
      </div>
    </section>
  );
}

/**
 * 类似 CCB 的竖排精简猜测视角：按队伍或按个人分列横向排开，每列内最新猜测在上。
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
  const [, scrollRef] = useScrollFade<HTMLDivElement>("x");
  const columns = directorGuessColumns(match, mode);
  const { fields, tags } = clueColumns(match.rules.clues);
  const showActor = mode === "team" && hasTeamSeats(match);
  const crowded = columns.length > 4;

  return (
    <div
      ref={scrollRef}
      data-compact-view={mode}
      className={cn(
        "cee-compact-board scrollbar-hidden scroll-fade-x",
        screen && "min-h-0 flex-1",
        crowded ? "overflow-x-auto pb-1" : "overflow-x-visible"
      )}
    >
      <div
        className={cn(
          "cee-compact-grid grid gap-2.5",
          crowded && "cee-compact-grid-scroll",
          screen && "h-full min-h-0"
        )}
        style={
          {
            "--cee-compact-cols": Math.max(1, columns.length),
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
          />
        ))}
      </div>
    </div>
  );
}
