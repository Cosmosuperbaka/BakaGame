import { useMemo, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Network } from "lucide-react";
import type { CEETournamentDrawView, CEETournamentStageView } from "@bakagame/shared";
import { PresenceBoundary } from "@/components/ui/PresenceBoundary";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { useMinWidth } from "@/hooks/UseMinWidth";
import { useTabSearchParams } from "@/hooks/UseTabSearchParams";
import { phaseSwap } from "@/lib/motion/Choreography";
import { fadeSwap } from "@/lib/motion/NamedMoves";
import { stageDraw } from "@/lib/tournament/Draws";
import { flowTrack } from "@/lib/tournament/Flow";
import { headStartTexts, stageFacts, TOURNAMENT_FORMAT_TEXT } from "@/lib/tournament/Labels";
import { ruleVariants, stageContest, variantText } from "@/lib/tournament/Rules";
import { openingCard, stageCards, type StageCard } from "@/lib/tournament/StageCards";
import { CEETournamentDrawStage } from "../draw/CEETournamentDrawStage";
import { CEETournamentPairing } from "../draw/CEETournamentPairing";
import { useCEETournamentScope } from "../CEETournamentScope";
import { CEETournamentEmpty } from "../CEETournamentShell";
import { CEETournamentFlowBoard } from "./CEETournamentFlowBoard";
import { CEETournamentStageBoard } from "./CEETournamentStageBoard";
import { CEETournamentExhibitionTag, CEETournamentStageChart } from "./CEETournamentStageChart";
import { CEETournamentTable } from "./CEETournamentTable";

type BracketViewMode = "flow" | "stage";

const VIEW_OPTIONS: { value: BracketViewMode; label: string }[] = [
  { value: "flow", label: "完整流程" },
  { value: "stage", label: "仅当前阶段" },
];

/**
 * 没点过阶段时看哪个：进来时挑好就停在那里，正看着的不会因为打完、抽完被换走，换个页签再回来才重新挑。
 * 只有别处开抽了才跟过去；正看着一处抽签时，另一处开抽也不走。
 */
function useOpeningStage(
  cards: readonly StageCard[],
  stages: readonly CEETournamentStageView[]
): StageCard | undefined {
  const [seen, setSeen] = useState<{ id?: string; drawing: readonly string[] }>({ drawing: [] });
  const drawing = cards.flatMap(({ id }) =>
    stages.some((stage) => stage.id === id && stageDraw(stage)?.status === "drawing") ? [id] : []
  );
  const fresh =
    seen.id !== undefined && drawing.includes(seen.id)
      ? undefined
      : drawing.find((id) => !seen.drawing.includes(id));
  const card = cards.find(({ id }) => id === (fresh ?? seen.id)) ?? openingCard(cards);
  if (card?.id !== seen.id || drawing.join() !== seen.drawing.join())
    setSeen({ id: card?.id, drawing });
  return card;
}

/** 离约好的抽签不到这么久，窄屏上就先摆抽签台。 */
const LEAD_MS = 3_600_000;

/** 台上摆的是哪一轮。看着抽完的，结果留在台上，下一轮开抽、或换个页签再回来才收起。 */
function useStageDraw(stage: CEETournamentStageView | undefined): CEETournamentDrawView | null {
  const [watched, setWatched] = useState<string | null>(null);
  if (!stage) return null;
  const keyOf = ({ round }: CEETournamentDrawView) => `${stage.id} ${round}`;
  const current = stageDraw(stage);
  const drawing = current?.status === "drawing";
  if (drawing && keyOf(current) !== watched) setWatched(keyOf(current));
  return drawing ? current : (stage.draws.find((draw) => keyOf(draw) === watched) ?? current);
}

/** 阶段标题与右侧稳定不闪烁的视图切换控件。 */
function StageHeader({ card, switcher }: { card: StageCard; switcher: ReactNode }) {
  return (
    <div className="flex min-h-8 flex-wrap items-center gap-x-3 gap-y-2">
      <div className="min-w-0 flex-1">
        <AnimatePresence initial={false} mode="popLayout">
          <motion.div
            key={card.id}
            variants={phaseSwap}
            initial="initial"
            animate="animate"
            exit="exit"
            className="flex flex-wrap items-center gap-x-3 gap-y-1"
          >
            <h2 className="min-w-0 truncate text-lg font-semibold">{card.name}</h2>
            <div className="min-w-0 font-ui text-sm text-muted-foreground tabular-nums">
              {[TOURNAMENT_FORMAT_TEXT[card.format.kind], ...stageFacts(card)].join(" · ")}
            </div>
          </motion.div>
        </AnimatePresence>
      </div>
      {switcher ? <div className="ml-auto flex shrink-0 items-center">{switcher}</div> : null}
    </div>
  );
}

/** 抽签台加上这个阶段的对阵（完整流程模式下只摆抽签台与排对阵控制）。 */
function StageContent({
  stage,
  draw,
  showBoard,
}: {
  stage: CEETournamentStageView;
  draw: CEETournamentDrawView | null;
  showBoard: boolean;
}) {
  return (
    <>
      {draw ? <CEETournamentDrawStage key={draw.round} draw={draw} stage={stage} /> : null}
      <CEETournamentPairing stage={stage} />
      {/* 分组的结果已经摆在抽签台上了。 */}
      {!showBoard || (draw && stage.format.kind === "split") ? null : (
        <CEETournamentStageBoard stage={stage} />
      )}
    </>
  );
}

/** 对阵图页：上面是整张赛制图，多阶段连通赛程默认在下方铺开跨阶段完整流程图。 */
export function CEETournamentBracketTab() {
  const { view, entrants, now } = useCEETournamentScope();
  const wide = useMinWidth("md");
  const cards = useMemo(() => stageCards(view, entrants), [view, entrants]);
  // 看的是哪个阶段与视图模式写进地址，刷新与分享都停在原处。
  const [params, setParams] = useTabSearchParams();
  const opening = useOpeningStage(cards, view.stages);
  const card = cards.find(({ id }) => id === params.get("stage")) ?? opening;
  const stage = view.stages.find(({ id }) => id === card?.id);
  const draw = useStageDraw(stage);
  const track = useMemo(
    () => (stage ? flowTrack(view.stages, stage.id) : []),
    [view.stages, stage]
  );
  if (!card || !stage)
    return <CEETournamentEmpty icon={Network}>赛制还没排好。</CEETournamentEmpty>;

  const hasFlow = track.length > 1;
  const viewMode: BracketViewMode = params.get("view") === "stage" ? "stage" : "flow";
  const showFlow = hasFlow && viewMode === "flow";
  const selectStage = (stageId: string) => {
    const next = new URLSearchParams(params);
    next.set("stage", stageId);
    setParams(next, { replace: true });
  };
  const setViewMode = (mode: BracketViewMode) => {
    const next = new URLSearchParams(params);
    if (mode === "flow") next.delete("view");
    else next.set("view", "stage");
    setParams(next, { replace: true });
  };
  const special = ruleVariants(view.rules, stage.rules, stageContest(stage));
  const headStarts = headStartTexts(stage.entries, view.stages);
  const chart =
    cards.length > 1 ? (
      <CEETournamentStageChart
        key="chart"
        cards={cards}
        compact
        selected={card.id}
        onSelect={selectStage}
      />
    ) : null;
  const switcher = hasFlow ? (
    <SegmentedControl
      size="sm"
      aria-label="对阵视图"
      value={viewMode}
      options={VIEW_OPTIONS}
      onValueChange={setViewMode}
    />
  ) : null;
  const hasTable =
    (stage.format.kind === "swiss" || stage.format.kind === "league") && stage.table.length > 0;
  const stageBody = (
    <AnimatePresence initial={false} mode="popLayout">
      <motion.div
        key={card.id}
        variants={phaseSwap}
        initial="initial"
        animate="animate"
        exit="exit"
        className="space-y-3"
      >
        <PresenceBoundary>
          {special.length ? (
            <p className="font-ui text-sm text-muted-foreground tabular-nums">
              这个阶段另有规定。{special.map(variantText).join("；")}
            </p>
          ) : null}
          {headStarts.length ? (
            <p className="font-ui text-sm tabular-nums">{headStarts.join("；")}</p>
          ) : null}
          <StageContent stage={stage} draw={draw} showBoard={!showFlow} />
          {!showFlow && card.exhibitions.length ? (
            <div className="flex flex-wrap justify-end gap-2">
              {card.exhibitions.map((match) => (
                <CEETournamentExhibitionTag key={match.id} match={match} className="rounded-md" />
              ))}
            </div>
          ) : null}
        </PresenceBoundary>
      </motion.div>
    </AnimatePresence>
  );
  const flowBoard = (
    <div className="space-y-8">
      <CEETournamentFlowBoard
        track={track}
        cards={cards}
        selectedId={card.id}
        activeDrawStageId={draw ? stage.id : null}
        onSelectStage={selectStage}
      />
      <AnimatePresence initial={false} mode="popLayout">
        {hasTable ? (
          <motion.div
            key={stage.id}
            variants={fadeSwap}
            initial="initial"
            animate="animate"
            exit="exit"
          >
            <PresenceBoundary>
              <CEETournamentTable stage={stage} />
            </PresenceBoundary>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
  const content = (
    <section key="stage" className="space-y-3">
      <StageHeader card={card} switcher={switcher} />
      {!hasFlow || showFlow ? stageBody : null}
    </section>
  );
  const body = hasFlow ? (
    <AnimatePresence key="view" initial={false} mode="popLayout">
      <motion.div
        key={showFlow ? "flow" : "stage"}
        variants={phaseSwap}
        initial="initial"
        animate="animate"
        exit="exit"
      >
        <PresenceBoundary>{showFlow ? flowBoard : stageBody}</PresenceBoundary>
      </motion.div>
    </AnimatePresence>
  ) : null;
  // 窄屏上签和它要落进去的格子得同屏：快开抽时赛制图就让到后面，不等开抽那一刻才挪。
  const drawFirst =
    !wide && draw !== null && (draw.status !== "scheduled" || draw.at! - now <= LEAD_MS);
  return (
    <div className="space-y-6">{drawFirst ? [content, body, chart] : [chart, content, body]}</div>
  );
}
