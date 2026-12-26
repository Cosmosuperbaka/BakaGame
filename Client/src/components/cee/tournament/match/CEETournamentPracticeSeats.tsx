import { Bot, Check, WifiOff } from "lucide-react";
import type { CEETournamentMatchView, CEETournamentPayload } from "@bakagame/shared";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { useScrollFade } from "@/hooks/UseScrollFade";
import {
  emptyPracticeSeatIds,
  practiceSeatGroups,
  type PracticeSeatRow,
} from "@/lib/tournament/Practice";
import { cn } from "@/lib/Utils";

export type PracticeSeatAction = CEETournamentPayload<"cee.tournament.practiceSeat">["action"];

function OccupantText({ seat, occupant, mine }: PracticeSeatRow) {
  if (occupant.kind !== "account") {
    if (occupant.kind === "empty")
      return <p className="font-ui text-xs text-muted-foreground">空位</p>;
    return (
      <p className="flex items-center gap-1 font-ui text-xs text-muted-foreground">
        <Bot aria-hidden="true" className="size-3.5 shrink-0" />
        模拟选手
      </p>
    );
  }
  return (
    <p className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 font-ui text-xs">
      <span className="max-w-full truncate text-foreground">{occupant.label}</span>
      {mine ? (
        <Badge variant="active" size="xs">
          本人
        </Badge>
      ) : null}
      <span
        className={cn(
          "inline-flex shrink-0 items-center gap-0.5",
          seat.online ? "text-success" : "text-warning"
        )}
      >
        {seat.online ? (
          <Check aria-hidden="true" className="size-3" />
        ) : (
          <WifiOff aria-hidden="true" className="size-3" />
        )}
        {seat.online ? "在线" : "离线"}
      </span>
    </p>
  );
}

function SeatActions({
  row: { seat, occupant, mine },
  actions,
  filling,
  pendingAction,
  onSeat,
}: {
  row: PracticeSeatRow;
  actions: NonNullable<CEETournamentMatchView["practice"]>["actions"];
  filling: boolean;
  pendingAction: PracticeSeatAction | null;
  onSeat: (seatId: string, action: PracticeSeatAction) => void;
}) {
  const locked = filling || pendingAction !== null;
  if (occupant.kind === "empty") {
    if (!actions.sit && !actions.manage) return null;
    return (
      <div className="ml-auto flex shrink-0 items-center gap-1">
        {actions.sit ? (
          <Button
            variant="outline"
            size="xs"
            loading={pendingAction === "sit"}
            disabled={locked && pendingAction !== "sit"}
            onClick={() => onSeat(seat.id, "sit")}
          >
            坐下
          </Button>
        ) : null}
        {actions.manage ? (
          <Button
            variant="ghost"
            size="xs"
            loading={pendingAction === "bot"}
            disabled={locked && pendingAction !== "bot"}
            className="text-muted-foreground"
            onClick={() => onSeat(seat.id, "bot")}
          >
            {pendingAction === "bot" ? null : <Bot aria-hidden="true" />}
            放模拟选手
          </Button>
        ) : null}
      </div>
    );
  }
  if (occupant.kind === "account" && mine && actions.leave)
    return (
      <div className="ml-auto flex shrink-0 items-center gap-1">
        <Button
          variant="outline"
          size="xs"
          loading={pendingAction === "leave"}
          disabled={locked && pendingAction !== "leave"}
          onClick={() => onSeat(seat.id, "leave")}
        >
          离席
        </Button>
      </div>
    );
  if (!actions.manage) return null;
  return (
    <div className="ml-auto flex shrink-0 items-center gap-1">
      <Button
        variant="ghost"
        size="xs"
        loading={pendingAction === "clear"}
        disabled={locked && pendingAction !== "clear"}
        className="text-muted-foreground"
        onClick={() => onSeat(seat.id, "clear")}
      >
        腾空
      </Button>
    </div>
  );
}

/** 练习房席位表：按参赛各方分组，每席显示模拟对象与当前占用，支持入座、离席与放撤模拟选手。 */
export function CEETournamentPracticeSeats({
  match,
  filling,
  pendingActionOf,
  onSeat,
  onFillBots,
}: {
  match: CEETournamentMatchView;
  filling: boolean;
  pendingActionOf: (seatId: string) => PracticeSeatAction | null;
  onSeat: (seatId: string, action: PracticeSeatAction) => void;
  onFillBots: () => void;
}) {
  const [, scrollRef] = useScrollFade<HTMLDivElement>("y");
  const { practice } = match;
  if (!practice) return null;
  const groups = practiceSeatGroups(match);
  const emptyCount = emptyPracticeSeatIds(match).length;
  return (
    <div className="space-y-3">
      {practice.actions.manage && emptyCount > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-ui text-xs text-muted-foreground tabular-nums">
            还有 {emptyCount} 个空位，开打后也能随时换人
          </p>
          <Button variant="outline" size="xs" loading={filling} onClick={onFillBots}>
            {filling ? null : <Bot aria-hidden="true" />}
            空位填满模拟选手
          </Button>
        </div>
      ) : null}
      <div
        ref={scrollRef}
        className="scrollbar-hidden scroll-fade-y cee-practice-scroll overflow-y-auto"
      >
        <div
          className="cee-practice-sides grid gap-2.5"
          data-brawl={groups.length > 2 || undefined}
        >
          {groups.map(({ entrant, seats, occupied }) => {
            // 个人赛每方只有一席且与参赛方同名，抬头已写模拟对象，行内不重复再写一遍。
            const solo = seats.length === 1 && seats[0]!.seat.label === entrant.name;
            return (
              <section
                key={entrant.id}
                aria-label={entrant.name}
                className="min-w-0 rounded-md border bg-card"
              >
                <header className="flex items-center justify-between gap-2 border-b px-3 py-1.5 font-ui text-xs">
                  <h3 className="min-w-0 truncate font-serif text-sm font-semibold text-foreground">
                    {entrant.name}
                  </h3>
                  <span className="shrink-0 text-muted-foreground tabular-nums">
                    {occupied} / {seats.length}
                  </span>
                </header>
                <ul className="divide-y">
                  {seats.map((row) => (
                    <li
                      key={row.seat.id}
                      className="flex flex-wrap items-center gap-x-2 gap-y-1.5 px-3 py-2"
                    >
                      <div className={cn(solo ? "min-w-0" : "min-w-36", "flex-1 space-y-0.5")}>
                        {solo ? null : (
                          <p className="truncate text-sm font-medium text-foreground">
                            {row.seat.label}
                          </p>
                        )}
                        <OccupantText {...row} />
                      </div>
                      <SeatActions
                        row={row}
                        actions={practice.actions}
                        filling={filling}
                        pendingAction={pendingActionOf(row.seat.id)}
                        onSeat={onSeat}
                      />
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      </div>
    </div>
  );
}
