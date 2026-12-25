import { memo, useCallback, useId, useMemo, useState } from "react";
import { motion } from "framer-motion";
import { Check } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { CollapsibleRegion, DisclosureChevron } from "@/components/ui/Collapsible";
import { EmptyNote } from "@/components/admin/AdminParts";
import { gridColumns } from "@/components/admin/GridColumns";
import { ROLE_COLORS, WINNER_TONE } from "@/config/WhoIsFakerPresentation";
import { formatSpan } from "@/lib/AdminFormat";
import type { GainView, RoundView } from "@/lib/AdminGameRecord";
import { headerTappable } from "@/lib/motion/Feedback";
import { cn } from "@/lib/Utils";
import { GUTTER, GUTTER_COLUMNS } from "./RecordGutter";
import { RecordTimeline } from "./RecordTimeline";

/** 减号用数学负号，和加号一样宽。 */
const signed = (score: number) => (score > 0 ? `+${score}` : `−${Math.abs(score)}`);

function Gains({ gains }: { gains: GainView[] }) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-0.5">
      {gains.map((gain) => (
        <li key={gain.key} className="min-w-0 break-words">
          {gain.name}{" "}
          <span
            className={cn(
              "whitespace-nowrap tabular-nums",
              gain.score > 0 ? "font-medium" : "text-muted-foreground"
            )}
          >
            {signed(gain.score)}
          </span>
        </li>
      ))}
    </ul>
  );
}

const TERM = "text-xs leading-5";

/** 回合的底细：谁是什么身份、拿的什么词，以及这一回合的得分。 */
function RoundFacts({ round }: { round: RoundView }) {
  if (!round.identities.length && !round.questioner && !round.gains.length) return null;
  return (
    <dl className={cn(GUTTER, "gap-y-1.5 text-sm")} style={GUTTER_COLUMNS}>
      {round.identities.map((identity) => (
        <div key={identity.role} className="contents">
          <dt className={cn(TERM, ROLE_COLORS[identity.role])}>{identity.label}</dt>
          <dd className="break-words">
            {identity.word ? <span className="mr-3 font-medium">「{identity.word}」</span> : null}
            {identity.names.join("、")}
          </dd>
        </div>
      ))}
      {round.questioner ? (
        <div className="contents">
          <dt className={cn(TERM, "text-muted-foreground")}>出题</dt>
          <dd className="break-words">{round.questioner}</dd>
        </div>
      ) : null}
      {round.gains.length ? (
        <div className="contents">
          <dt className={cn(TERM, "text-muted-foreground")}>得分</dt>
          <dd className="min-w-0">
            <Gains gains={round.gains} />
          </dd>
        </div>
      ) : null}
    </dl>
  );
}

const HEADLINE_COLUMNS = gridColumns("minmax(0,1fr) auto", "4.25rem minmax(0,1fr) auto auto");

/**
 * 战报：第几回合、答案或胜方、谁先猜中、打了多久。收起时只看这几行也知道结果。
 * 窄屏自上而下四行；宽屏把结果与用时挪到右边，各行的右缘对齐。
 */
function RoundHeadline({ round, open }: { round: RoundView; open: boolean }) {
  const { result } = round;
  return (
    <span
      className="grid grid-cols-(--narrow) gap-x-3 text-left text-xs leading-5 text-muted-foreground sm:grid-cols-(--columns)"
      style={HEADLINE_COLUMNS}
    >
      <span className="col-start-1 row-start-1 whitespace-nowrap">第 {round.number} 回合</span>
      <span
        className={cn(
          "col-span-full row-start-2 break-words sm:col-span-1 sm:col-start-2 sm:row-start-1",
          round.titleKnown && "text-sm leading-5 font-semibold",
          round.titleKnown && (round.winner ? WINNER_TONE[round.winner] : "text-foreground")
        )}
      >
        {round.title}
      </span>
      {round.details ? (
        <span className="col-span-full row-start-3 break-words sm:col-span-1 sm:col-start-2 sm:row-start-2">
          {round.details}
        </span>
      ) : null}
      {result ? (
        <span className="col-span-full row-start-4 flex min-w-0 gap-x-2 sm:col-span-1 sm:col-start-3 sm:row-span-2 sm:row-start-1 sm:flex-col sm:items-end">
          <span
            className={cn(
              "flex shrink-0 items-center gap-1",
              !result.quiet && "font-medium text-foreground"
            )}
          >
            {result.quiet ? null : <Check aria-hidden="true" className="size-3.5 text-primary" />}
            {result.text}
          </span>
          {result.first ? (
            <span className="flex min-w-0 sm:max-w-40">
              <span className="truncate">{result.first}</span>
              <span className="shrink-0">先猜中</span>
            </span>
          ) : null}
        </span>
      ) : null}
      <span className="col-start-2 row-start-1 flex items-center justify-end gap-2 sm:col-start-4">
        {round.duration === null ? null : (
          <span className="text-right tabular-nums sm:min-w-18">{formatSpan(round.duration)}</span>
        )}
        {round.expandable ? (
          <DisclosureChevron open={open} />
        ) : (
          <span aria-hidden="true" className="w-4" />
        )}
      </span>
    </span>
  );
}

/** 没画出来的回合先按这个高度占位，滚动条与滚动位置才不乱跳；画过一次就按真实高度记着。 */
const estimatedHeight = (round: RoundView) => {
  const entries = round.chapters.reduce((total, chapter) => total + chapter.entries.length, 0);
  return `auto ${entries * 1.75 + round.identities.length * 1.75 + 4}rem`;
};

const RoundItem = memo(function RoundItem({
  round,
  open,
  deferred,
  onToggle,
}: {
  round: RoundView;
  open: boolean;
  /** 一次全部展开时，屏幕外的回合先不排版。 */
  deferred: boolean;
  onToggle: (key: string) => void;
}) {
  const bodyId = useId();
  const headline = <RoundHeadline round={round} open={open} />;
  return (
    <li>
      <h4>
        {round.expandable ? (
          <motion.button
            type="button"
            {...headerTappable}
            aria-expanded={open}
            aria-controls={open ? bodyId : undefined}
            onClick={() => onToggle(round.key)}
            className="block w-full cursor-pointer px-4 py-3 transition-colors hover:bg-accent/40 focus-visible:-outline-offset-2"
          >
            {headline}
          </motion.button>
        ) : (
          <span className="block px-4 py-3">{headline}</span>
        )}
      </h4>
      <CollapsibleRegion open={open} id={bodyId}>
        <div
          className={cn("grid gap-4 px-4 pt-1 pb-4", deferred && "[content-visibility:auto]")}
          style={deferred ? { containIntrinsicBlockSize: estimatedHeight(round) } : undefined}
        >
          <RoundFacts round={round} />
          {round.chapters.length ? <RecordTimeline chapters={round.chapters} /> : null}
          {round.gaps.map((gap) => (
            <p key={gap} className="text-xs text-muted-foreground">
              {gap}
            </p>
          ))}
        </div>
      </CollapsibleRegion>
    </li>
  );
});

/** 各回合的战报，点开是经过。没展开的回合不渲染经过。 */
export function RecordRounds({ rounds }: { rounds: RoundView[] }) {
  const expandable = useMemo(
    () => rounds.filter((round) => round.expandable).map((round) => round.key),
    [rounds]
  );
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set(expandable.slice(0, 1)));
  // 每次「全部展开 / 全部收起」换一代：整张列表重新挂载，几十个折叠区直接到位，不一起补间高度。
  const [bulk, setBulk] = useState({ generation: 0, open: false });
  const toggle = useCallback(
    (key: string) =>
      setOpened((current) => {
        const next = new Set(current);
        if (!next.delete(key)) next.add(key);
        return next;
      }),
    []
  );
  const allOpen = opened.size === expandable.length;
  const toggleAll = () => {
    setOpened(new Set(allOpen ? [] : expandable));
    setBulk((current) => ({ generation: current.generation + 1, open: !allOpen }));
  };
  if (!rounds.length) return <EmptyNote>这一局没有留下回合记录</EmptyNote>;
  return (
    <section aria-labelledby="record-rounds">
      <div
        className={cn(
          "mb-2 flex min-h-8 items-center justify-between",
          rounds.length === 1 && "sr-only"
        )}
      >
        <h3 id="record-rounds" className="text-sm font-semibold">
          回合
        </h3>
        {expandable.length > 1 ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="-mr-2 text-muted-foreground"
            onClick={toggleAll}
          >
            {allOpen ? "全部收起" : "全部展开"}
          </Button>
        ) : null}
      </div>
      <ol
        key={bulk.generation}
        className="divide-y divide-border overflow-hidden rounded-md border bg-card shadow-2xs"
      >
        {rounds.map((round) => (
          <RoundItem
            key={round.key}
            round={round}
            open={opened.has(round.key)}
            deferred={bulk.open}
            onToggle={toggle}
          />
        ))}
      </ol>
    </section>
  );
}
