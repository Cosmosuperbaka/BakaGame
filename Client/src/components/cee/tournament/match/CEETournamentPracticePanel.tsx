import { useId, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Check, Link2, RotateCcw, Users, X } from "lucide-react";
import type { CEETournamentMatchView } from "@bakagame/shared";
import { protocolErrorCode } from "@bakagame/shared/values";
import { ClientRequiredHint } from "@/components/ClientRequiredHint";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { CollapsibleRegion, DisclosureChevron } from "@/components/ui/Collapsible";
import { Switch } from "@/components/ui/Switch";
import { useCEETournamentAction } from "@/hooks/UseCEETournamentAction";
import { useCEETournamentConfirm } from "@/hooks/UseCEETournamentForm";
import { useCopyFeedback } from "@/hooks/UseCopyFeedback";
import { useOriginTracker } from "@/hooks/UseOriginTracker";
import { usePageNavigate } from "@/hooks/UsePageTransition";
import { isBakaClient } from "@/lib/BakaChannel";
import { iconToggle } from "@/lib/motion/NamedMoves";
import { siteOrigin } from "@/lib/SiteOrigin";
import { tournamentMatchPath, tournamentPath } from "@/lib/tournament/Labels";
import { emptyPracticeSeatIds, reportTournamentError } from "@/lib/tournament/Practice";
import { useCEEStore } from "@/stores/UseCEEStore";
import { CEETournamentPracticeSeats, type PracticeSeatAction } from "./CEETournamentPracticeSeats";

type RoomConfirm = "restart" | "close";

const SEAT_ACTIONS: readonly PracticeSeatAction[] = ["sit", "leave", "clear", "bot"];

/** 训练房控制条与席位区：开打前默认展开，开打后自动收成一条，不挤占作答与裁决区。 */
export function CEETournamentPracticePanel({ match }: { match: CEETournamentMatchView }) {
  const { practice } = match;
  const id = useId();
  const navigate = usePageNavigate();
  const { run, isPending } = useCEETournamentAction();
  const confirm = useCEETournamentConfirm();
  const { copied, copy } = useCopyFeedback();
  const { origin, capture } = useOriginTracker();
  const [filling, setFilling] = useState(false);
  const [asking, setAsking] = useState<RoomConfirm | null>(null);
  const started = match.question !== null || match.result !== null;
  const [toggle, setToggle] = useState<{ started: boolean; open: boolean }>({
    started,
    open: !started,
  });
  if (!practice) return null;
  const open = toggle.started === started ? toggle.open : !started;
  const seatKey = (seatId: string, action: PracticeSeatAction) => `seat:${seatId}:${action}`;
  const pendingActionOf = (seatId: string): PracticeSeatAction | null =>
    SEAT_ACTIONS.find((action) => isPending(seatKey(seatId, action))) ?? null;
  const actSeat = (seatId: string, action: PracticeSeatAction) => {
    void run(
      "cee.tournament.practiceSeat",
      { matchId: match.id, seatId, action },
      { key: seatKey(seatId, action) }
    );
  };
  const fillBots = async () => {
    const empty = emptyPracticeSeatIds(match);
    if (filling || !empty.length) return;
    setFilling(true);
    let stopped = false;
    try {
      for (const seatId of empty) {
        if (stopped) break;
        await run(
          "cee.tournament.practiceSeat",
          { matchId: match.id, seatId, action: "bot" },
          {
            key: seatKey(seatId, "bot"),
            onError: (error) => {
              // 逐席填充途中刚好有真人抢先坐下，跳过该席继续填剩下的空位。
              if (protocolErrorCode(error) === "SEAT_OCCUPIED") return;
              stopped = true;
              reportTournamentError(error);
            },
          }
        );
      }
    } finally {
      setFilling(false);
    }
  };
  const share = async () => {
    const url = `${siteOrigin()}${tournamentMatchPath(match.tournamentId, match.id)}`;
    if (!(await copy(url))) useCEEStore.getState().showToast("复制失败，请重试", "error");
  };
  const closeRoom = async () => {
    const failure = await confirm("cee.tournament.practiceClose", {
      tournamentId: match.tournamentId,
      matchId: match.id,
    });
    if (failure) return failure;
    useCEEStore.getState().showToast("训练房已关闭", "info");
    void navigate(tournamentPath(match.tournamentId, "home"), { replace: true });
    return null;
  };
  const directorOnly =
    practice.actions.switchRole &&
    !match.duties.includes("referee") &&
    match.duties.includes("director");
  const webSeated = match.seatId !== null && !isBakaClient();
  return (
    <section
      aria-label="训练房"
      className="cee-practice overflow-hidden rounded-md border bg-panel"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 px-2 py-1.5 sm:px-3 sm:py-2">
        <Button
          variant="ghost"
          size="sm"
          aria-expanded={open}
          aria-controls={`${id}-seats`}
          className="gap-1.5 px-2 tabular-nums"
          onClick={() => setToggle({ started, open: !open })}
        >
          <Users aria-hidden="true" />
          席位 {practice.occupied} / {practice.capacity}
          {match.seatId !== null ? (
            <Badge variant="active" size="xs">
              已入座
            </Badge>
          ) : null}
          <DisclosureChevron open={open} />
        </Button>
        <div className="flex flex-wrap items-center gap-0.5 sm:gap-1">
          {practice.actions.switchRole ? (
            <label className="mr-1 flex cursor-pointer items-center gap-1.5 px-2 font-ui text-xs text-muted-foreground">
              <Switch
                checked={directorOnly}
                disabled={isPending("practiceRole")}
                onCheckedChange={(on) =>
                  void run(
                    "cee.tournament.practiceRole",
                    { matchId: match.id, role: on ? "director" : "referee" },
                    { key: "practiceRole" }
                  )
                }
                aria-label="仅当导播"
              />
              仅当导播
            </label>
          ) : null}
          <Button
            variant="ghost"
            size="sm"
            className="gap-1.5 px-2 text-muted-foreground"
            onClick={() => void share()}
          >
            <AnimatePresence initial={false} mode="wait">
              <motion.span
                key={copied ? "check" : "link"}
                variants={iconToggle}
                initial="initial"
                animate="animate"
                exit="exit"
                className="inline-flex"
              >
                {copied ? (
                  <Check aria-hidden="true" className="text-success" />
                ) : (
                  <Link2 aria-hidden="true" />
                )}
              </motion.span>
            </AnimatePresence>
            <span aria-live="polite">{copied ? "已复制" : "复制链接"}</span>
          </Button>
          {practice.actions.manage ? (
            <>
              <Button
                variant="ghost"
                size="sm"
                className="gap-1.5 px-2 text-muted-foreground"
                onClick={(event) => {
                  capture(event);
                  setAsking("restart");
                }}
              >
                <RotateCcw aria-hidden="true" />
                从头再来
              </Button>
              <Button
                variant="ghost"
                size="sm"
                className="gap-1.5 px-2 text-destructive hover:text-destructive"
                onClick={(event) => {
                  capture(event);
                  setAsking("close");
                }}
              >
                <X aria-hidden="true" />
                关闭训练房
              </Button>
            </>
          ) : null}
        </div>
      </div>
      <CollapsibleRegion open={open} id={`${id}-seats`}>
        <div className="border-t px-3 py-3">
          <CEETournamentPracticeSeats
            match={match}
            filling={filling}
            pendingActionOf={pendingActionOf}
            onSeat={actSeat}
            onFillBots={() => void fillBots()}
          />
        </div>
      </CollapsibleRegion>
      {webSeated ? (
        <div className="border-t bg-muted/30 px-3 py-2">
          <ClientRequiredHint>{practice.clientNotice}</ClientRequiredHint>
        </div>
      ) : null}
      <ConfirmDialog
        open={asking === "restart"}
        onOpenChange={(next) => !next && setAsking(null)}
        origin={origin}
        title="从头再来？"
        description="会清空本间训练房的比分、作答记录、数据和回放，当前席位会保留。正在打的内容会被清掉。"
        confirmLabel="从头再来"
        onConfirm={() =>
          confirm("cee.tournament.practiceRestart", {
            tournamentId: match.tournamentId,
            matchId: match.id,
          })
        }
      />
      <ConfirmDialog
        open={asking === "close"}
        onOpenChange={(next) => !next && setAsking(null)}
        origin={origin}
        title="关闭训练房？"
        description="关闭后房间会立即解散，正在里面的所有人都会退出，进度和回放不会保留。"
        confirmLabel="关闭训练房"
        onConfirm={closeRoom}
      />
    </section>
  );
}
