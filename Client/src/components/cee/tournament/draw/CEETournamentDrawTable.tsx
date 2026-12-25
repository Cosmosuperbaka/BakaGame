import { useState } from "react";
import { AnimatePresence, motion, useIsPresent } from "framer-motion";
import { Check } from "lucide-react";
import type { CEETournamentDrawView, CEETournamentStageView } from "@bakagame/shared";
import { CEE_TOURNAMENT_LIMITS, type ceeTournamentDrawOrder } from "@bakagame/shared/values";
import { Button } from "@/components/ui/Button";
import { useCEETournamentAction } from "@/hooks/UseCEETournamentAction";
import { useSecondsLeft } from "@/hooks/UseSecondsLeft";
import { fuseBurn, receiptMark, slipFlip } from "@/lib/motion/NamedMoves";
import { spring } from "@/lib/motion/Transitions";
import { drawPlace, drawSpot, type DrawGroup } from "@/lib/tournament/Draws";
import { drawTitle } from "@/lib/tournament/Labels";
import {
  formatMatchTime,
  formatTournamentClock,
  formatTournamentWait,
} from "@/lib/tournament/Time";
import { cn } from "@/lib/Utils";
import { serverNow } from "@/stores/UseServerClock";
import { useCEETournamentScope } from "../CEETournamentScope";

const STEP_SECONDS = CEE_TOURNAMENT_LIMITS.drawStepMs / 1000;
const DAY_SECONDS = 86_400;
/** 一叠签最多露出几层纸边。 */
const PILE_EDGES = 3;
/** 名字多长就换小一号的字。 */
const LONG_NAME = 7;

const Seal = () => (
  <span aria-hidden="true" className="cee-slip-back">
    <span className="cee-slip-seal">签</span>
  </span>
);

interface SlipFace {
  id: string;
  name: string;
  /** 抽到了哪里。 */
  place: string;
}

/** 翻开的签：名字，与盖上去的去处。收走时名字已经往格子里飞了，纸上不再留一份。 */
function OpenSlip({ id, name, place }: SlipFace) {
  const present = useIsPresent();
  return (
    <motion.div className="cee-slip cee-slip-open" {...slipFlip.open}>
      <span className="cee-slip-face">
        {present ? (
          <motion.span
            layoutId={id}
            transition={spring.settle}
            data-long={[...name].length > LONG_NAME || undefined}
            className="cee-slip-name font-serif font-semibold"
          >
            {name}
          </motion.span>
        ) : null}
        <motion.span {...slipFlip.stamp} className="cee-slip-stamp font-serif font-semibold">
          {place}
        </motion.span>
      </span>
      <Seal />
    </motion.div>
  );
}

/** 台上的一叠签：最上面那张等着揭晓时背面朝上，揭晓时翻过来；底下还剩几张看得出来。 */
function Pile({ open, order, rest }: { open: SlipFace | null; order: number; rest: number }) {
  return (
    <div className="cee-pile" data-rest={Math.min(rest, PILE_EDGES)}>
      {rest ? (
        <div className="cee-slip cee-slip-next">
          <Seal />
        </div>
      ) : null}
      <AnimatePresence initial={false}>
        {open ? (
          <OpenSlip key={open.id} {...open} />
        ) : (
          <motion.div key={`closed ${order}`} className="cee-slip" {...slipFlip.deal}>
            <Seal />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/** 约好了还没开始：大字倒数，超过一天的写日期；再写共几签、由谁揭晓。 */
function Countdown({ at, waiting, note }: { at: number; waiting: string; note: string }) {
  const left = useSecondsLeft(at);
  return (
    <>
      {left > 0 ? (
        <>
          <p className="text-sm text-muted-foreground">
            {formatMatchTime(at)} 开始{left > DAY_SECONDS ? "，还有" : ""}
          </p>
          <p className="font-serif text-4xl leading-tight font-semibold tabular-nums">
            {left > DAY_SECONDS ? formatTournamentWait(left * 1000) : formatTournamentClock(left)}
          </p>
        </>
      ) : (
        <p className="text-lg font-semibold">{waiting}</p>
      )}
      <p className="text-sm text-muted-foreground">{note}</p>
    </>
  );
}

/** 离自动翻开下一签还有多久：半路进来的从剩下的那一截烧起。 */
function Fuse({ at }: { at: number }) {
  const [left] = useState(() => Math.max(0, (at - serverNow()) / 1000));
  return (
    <span aria-hidden="true" className="cee-draw-fuse">
      <motion.span className="cee-draw-fuse-fill" {...fuseBurn(left, STEP_SECONDS)} />
    </span>
  );
}

/** 主办方在场揭晓：到了约好的时刻、人也齐了，一签一签翻。 */
function RevealButton({
  draw: { round, at, revealed, status },
  stage,
}: {
  draw: CEETournamentDrawView;
  stage: CEETournamentStageView;
}) {
  const { view } = useCEETournamentScope();
  const { run, busy } = useCEETournamentAction();
  const early = useSecondsLeft(at!) > 0;
  const ready = status === "drawing" || stage.drawable.includes(round);
  return (
    <div className="grid justify-items-center gap-2">
      <Button
        size="lg"
        loading={busy}
        disabled={early || !ready}
        onClick={() =>
          void run("cee.tournament.drawReveal", {
            tournamentId: view.id,
            stageId: stage.id,
            round,
            revealed,
          })
        }
      >
        {early ? "到点才能开始" : !ready ? "等人齐了才能抽" : revealed ? "揭晓下一签" : "抽第一签"}
      </Button>
      {early ? <p className="text-xs text-muted-foreground">想提前开始，在下面把时间改早</p> : null}
    </div>
  );
}

interface TableProps {
  draw: CEETournamentDrawView;
  stage: CEETournamentStageView;
  groups: readonly DrawGroup[];
  order: ReturnType<typeof ceeTournamentDrawOrder>;
  /** 按抽出的先后排，没揭晓的为 null。 */
  ids: readonly (string | null)[];
  /** 已经落进格子的有几签；比揭晓的少一签时，那一签正亮在台上。 */
  landed: number;
}

/** 第几签是谁、去了哪里。 */
function useSpot({ stage, groups, order, ids }: TableProps) {
  const { entrants } = useCEETournamentScope();
  return (index: number) => drawSpot(stage, groups, order[index]!, entrants.get(ids[index]!)!.name);
}

/**
 * 刚揭晓的是谁、去了哪里念给读屏听；减弱动效时不翻签，也照样念。
 * 约好还没开始时就挂在页面上：第一签揭晓的那一下才挂上去的话，读屏不会念。
 */
function Announcer(props: TableProps) {
  const { revealed } = props.draw;
  const [opened] = useState(revealed);
  const spot = useSpot(props);
  return (
    <p aria-live="polite" className="sr-only">
      {revealed > opened ? spot(revealed - 1) : null}
    </p>
  );
}

/** 下一签什么时候揭：自动的读秒，手动的等主办方。最后一签揭完就空着，不挪动别的行；读秒不念给读屏。 */
function NextUp({ draw: { reveal, nextAt, revealed, total } }: Pick<TableProps, "draw">) {
  const seconds = useSecondsLeft(nextAt);
  const text =
    revealed === total
      ? "\u00a0"
      : reveal === "manual"
        ? "等主办方揭下一签"
        : seconds
          ? `自动揭晓，${seconds} 秒后下一签`
          : "自动揭晓，马上揭下一签";
  return <p className="text-sm tabular-nums">{text}</p>;
}

/** 正在抽：下一签去哪里、什么时候揭，上一签是谁、去了哪里。翻开的那一签写在签上，这时去处都让开。 */
function Caption(props: TableProps & { host: boolean }) {
  const { draw, stage, groups, order, landed, host } = props;
  const { revealed, total } = draw;
  const spot = useSpot(props);
  const open = landed < revealed;
  return (
    <>
      <p className={cn("text-base font-semibold", open && "invisible")}>
        {revealed < total ? drawSpot(stage, groups, order[revealed]!, null) : "\u00a0"}
      </p>
      {host ? null : <NextUp draw={draw} />}
      <p className={cn("text-sm text-muted-foreground", open && "invisible")}>
        {landed ? `上一签：${spot(landed - 1)}` : "\u00a0"}
      </p>
    </>
  );
}

/** 台子左上写抽的是哪一轮（与阶段同名时不重复），右上写揭到第几签。 */
function TableHead({
  draw: { round, status, total },
  stage,
  landed,
}: Pick<TableProps, "draw" | "stage" | "landed">) {
  const title = drawTitle(round, stage);
  return (
    <div className="flex items-baseline gap-3 empty:hidden">
      {title === stage.name ? null : (
        <h4 className="min-w-0 font-serif text-lg font-semibold">{title}</h4>
      )}
      {status === "scheduled" ? null : (
        <span className="ml-auto shrink-0 text-sm text-muted-foreground tabular-nums">
          已揭晓 {landed} / {total}
        </span>
      )}
    </div>
  );
}

/** 台面：一叠签从约好的时候就摆着，到点翻开第一张。 */
function TableTop(props: TableProps & { host: boolean }) {
  const { draw, stage, groups, order, ids, landed, host } = props;
  const { entrants } = useCEETournamentScope();
  const { status, reveal, revealed, total, at } = draw;
  const manual = reveal === "manual";
  const by = manual ? (host ? "由你逐个揭晓" : "主办方逐个揭晓") : "到点自动逐个揭晓";
  const open =
    landed < revealed
      ? {
          id: ids[landed]!,
          name: entrants.get(ids[landed]!)!.name,
          place: drawPlace(stage, groups, order[landed]!),
        }
      : null;
  // 人还没到齐、不知道抽几签时，按这个阶段的名额摆。
  const rest = (total || stage.seats.length) - revealed - (open ? 0 : 1);
  return (
    <>
      <Pile open={open} order={revealed} rest={Math.max(0, rest)} />
      <div className="cee-draw-foot">
        <div className="cee-draw-caption">
          {status === "scheduled" ? (
            <Countdown
              at={at!}
              waiting={
                manual && stage.drawable.includes(draw.round) ? "等主办方开始" : "人齐了就开始"
              }
              note={total ? `共 ${total} 签，${by}` : by}
            />
          ) : (
            <Caption {...props} host={host} />
          )}
        </div>
        {host ? <RevealButton draw={draw} stage={stage} /> : null}
      </div>
    </>
  );
}

/** 抽完收走签，说明结果已经作数。 */
const Finished = () => (
  <motion.div {...receiptMark} className="space-y-1">
    <p className="flex items-center justify-center gap-2 text-lg font-semibold">
      <Check aria-hidden="true" className="size-6 text-success" />
      全部揭晓
    </p>
    <p className="text-sm text-muted-foreground">结果已经排进赛程</p>
  </motion.div>
);

/** 台子：抽着的时候摆签，抽完只留一句话。 */
export function CEETournamentDrawTable(props: TableProps) {
  const { draw, stage, landed } = props;
  const { self } = useCEETournamentScope();
  const { status, reveal, revealed, nextAt } = draw;
  const host = reveal === "manual" && Boolean(self?.manage) && status !== "done";
  return (
    <div
      data-live={status === "drawing"}
      className="cee-draw-table overflow-hidden rounded-md border bg-card shadow-sm"
    >
      <Announcer {...props} />
      <TableHead draw={draw} stage={stage} landed={landed} />
      <div className="flex flex-1 flex-col items-center justify-center gap-4 text-center">
        {status === "done" && landed === revealed ? (
          <Finished />
        ) : (
          <TableTop {...props} host={host} />
        )}
      </div>
      {nextAt === null ? null : <Fuse key={nextAt} at={nextAt} />}
    </div>
  );
}
