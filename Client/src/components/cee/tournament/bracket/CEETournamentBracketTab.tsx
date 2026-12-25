import { useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Network } from "lucide-react";
import type { CEETournamentDrawView, CEETournamentStageView } from "@bakagame/shared";
import { PresenceBoundary } from "@/components/ui/PresenceBoundary";
import { useMinWidth } from "@/hooks/UseMinWidth";
import { useTabSearchParams } from "@/hooks/UseTabSearchParams";
import { phaseSwap } from "@/lib/motion/Choreography";
import { stageDraw } from "@/lib/tournament/Draws";
import { headStartTexts, stageFacts, TOURNAMENT_FORMAT_TEXT } from "@/lib/tournament/Labels";
import { ruleVariants, stageContest, variantText } from "@/lib/tournament/Rules";
import { openingCard, stageCards, type StageCard } from "@/lib/tournament/StageCards";
import { CEETournamentDrawStage } from "../draw/CEETournamentDrawStage";
import { CEETournamentPairing } from "../draw/CEETournamentPairing";
import { useCEETournamentScope } from "../CEETournamentScope";
import { CEETournamentEmpty, CEETournamentSection } from "../CEETournamentShell";
import { CEETournamentStageBoard } from "./CEETournamentStageBoard";
import { CEETournamentExhibitionTag, CEETournamentStageChart } from "./CEETournamentStageChart";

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

/** 抽签台加上这个阶段的对阵。 */
function StageContent({
  stage,
  draw,
}: {
  stage: CEETournamentStageView;
  draw: CEETournamentDrawView | null;
}) {
  return (
    <>
      {draw ? <CEETournamentDrawStage key={draw.round} draw={draw} stage={stage} /> : null}
      <CEETournamentPairing stage={stage} />
      {/* 分组的结果已经摆在抽签台上了。 */}
      {draw && stage.format.kind === "split" ? null : <CEETournamentStageBoard stage={stage} />}
    </>
  );
}

/** 对阵图页：上面是整张赛制图，点哪个阶段下面就换成哪个阶段的对阵。 */
export function CEETournamentBracketTab() {
  const { view, entrants, now } = useCEETournamentScope();
  const wide = useMinWidth("md");
  const cards = useMemo(() => stageCards(view, entrants), [view, entrants]);
  // 看的是哪个阶段写进地址，刷新与分享都停在原处。
  const [params, setParams] = useTabSearchParams();
  const opening = useOpeningStage(cards, view.stages);
  const card = cards.find(({ id }) => id === params.get("stage")) ?? opening;
  const stage = view.stages.find(({ id }) => id === card?.id);
  const draw = useStageDraw(stage);
  if (!card || !stage)
    return (
      <CEETournamentEmpty icon={Network}>
        主办方还没有排好赛制，排好后对阵会出现在这里。
      </CEETournamentEmpty>
    );
  const special = ruleVariants(view.rules, stage.rules, stageContest(stage));
  const headStarts = headStartTexts(stage.entries, view.stages);
  const chart =
    cards.length > 1 ? (
      <CEETournamentStageChart
        key="chart"
        cards={cards}
        compact
        selected={card.id}
        onSelect={(stageId) => setParams({ stage: stageId }, { replace: true })}
      />
    ) : null;
  const content = (
    <AnimatePresence key="stage" initial={false} mode="popLayout">
      <motion.div
        key={card.id}
        variants={phaseSwap}
        initial="initial"
        animate="animate"
        exit="exit"
      >
        <PresenceBoundary>
          <CEETournamentSection
            title={card.name}
            hint={[TOURNAMENT_FORMAT_TEXT[card.format.kind], ...stageFacts(card)].join(" · ")}
          >
            {special.length ? (
              <p className="font-ui text-sm text-muted-foreground tabular-nums">
                这个阶段另有规定。{special.map(variantText).join("；")}
              </p>
            ) : null}
            {headStarts.length ? (
              <p className="font-ui text-sm tabular-nums">{headStarts.join("；")}</p>
            ) : null}
            <StageContent stage={stage} draw={draw} />
            {card.exhibitions.length ? (
              <div className="flex flex-wrap justify-end gap-2">
                {card.exhibitions.map((match) => (
                  <CEETournamentExhibitionTag key={match.id} match={match} className="rounded-md" />
                ))}
              </div>
            ) : null}
          </CEETournamentSection>
        </PresenceBoundary>
      </motion.div>
    </AnimatePresence>
  );
  // 窄屏上签和它要落进去的格子得同屏：快开抽时赛制图就让到后面，不等开抽那一刻才挪。
  const drawFirst =
    !wide && draw !== null && (draw.status !== "scheduled" || draw.at! - now <= LEAD_MS);
  return <div className="space-y-6">{drawFirst ? [content, chart] : [chart, content]}</div>;
}
