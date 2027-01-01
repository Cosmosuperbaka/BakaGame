import { useMemo, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Cable, LayoutTemplate, MousePointerClick, Plus } from "lucide-react";
import { useLocation } from "react-router";
import {
  CEE_TOURNAMENT_FORMATS,
  CEE_TOURNAMENT_LIMITS as LIMITS,
  planCEETournament,
} from "@bakagame/shared/values";
import { FormAlert } from "@/components/account/FormAlert";
import { Button } from "@/components/ui/Button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/Dialog";
import { PresenceBoundary } from "@/components/ui/PresenceBoundary";
import { Sheet } from "@/components/ui/Sheet";
import type { CEETournamentDraft } from "@/hooks/UseCEETournamentDraft";
import { useMinWidth } from "@/hooks/UseMinWidth";
import { useOriginTracker } from "@/hooks/UseOriginTracker";
import { useTabSearchParams } from "@/hooks/UseTabSearchParams";
import { optionTappable } from "@/lib/motion/Feedback";
import { fadeSwap } from "@/lib/motion/NamedMoves";
import { RULES_FOCUS, SEEDS_FOCUS } from "@/lib/tournament/Labels";
import { draftCards, freeSeatsText, stageNotes, type StageCard } from "@/lib/tournament/StageCards";
import {
  addStage,
  fromTemplate,
  linkProblem,
  linkStages,
  stageProblems,
  stageRemarks,
  type StageDraft,
} from "@/lib/tournament/StageDraft";
import { cn } from "@/lib/Utils";
import { useCEEStore } from "@/stores/UseCEEStore";
import { CEETournamentDraftBar } from "../manage/CEETournamentDraftBar";
import { CEETournamentForceDialog } from "../CEETournamentForceDialog";
import { useCEETournamentScope } from "../CEETournamentScope";
import { StageChartCanvas, StageChartCard } from "../bracket/CEETournamentStageChart";
import { CEETournamentLinkButton } from "./CEETournamentLinkButton";
import { CEETournamentLockBar } from "./CEETournamentLockBar";
import { CEETournamentStageList } from "./CEETournamentStageList";
import { CEETournamentStageNotes } from "./CEETournamentStageNotes";
import { CEETournamentStagePanel } from "./CEETournamentStagePanel";
import { CEETournamentTemplates } from "./CEETournamentTemplates";
import { CEETournamentTips, type CEETournamentTip } from "../CEETournamentTips";
import { useCEEStageLinking, type StageLinking, type StagePull } from "./UseCEEStageLinking";

// ==================== 赛制图编辑器 ====================
// 左边是和赛事页上同一张赛制图，点一张卡在右边改它；卡片右缘的圆点用来往后接。
// 改的都是草稿，保存前别人看不到；每一步都能撤销。

/** 图上最后一张虚线卡：另起一条赛程。它不是真的阶段，不会进草稿。 */
const LOOK_TIPS: readonly CEETournamentTip[] = [
  { icon: MousePointerClick, lead: "点卡片", text: "看这个阶段怎么打" },
];
const EDIT_TIPS: readonly CEETournamentTip[] = [
  { icon: MousePointerClick, lead: "点卡片", text: "改这个阶段" },
  { icon: Plus, lead: "点加号", text: "往后接一个" },
  { icon: Cable, lead: "拖加号", text: "连到别的阶段" },
];

const NEW = "+";
const NEW_CARD: StageCard = {
  id: NEW,
  name: "新阶段",
  unit: "team",
  format: CEE_TOURNAMENT_FORMATS.single,
  entries: [],
  pairing: "seeded",
  rules: {},
  layer: 0,
  entrants: 0,
  matches: 0,
  progress: null,
  exhibitions: [],
  special: "",
  problems: [],
  remarks: [],
  parting: false,
};

/** 图上的一张卡；拖着线的时候，接不了的变淡，停在上面就写出原因。 */
function EditorCard({
  card,
  selected,
  locked,
  frozen,
  pull,
  handleProps,
  problemOf,
  onSelect,
}: {
  card: StageCard;
  selected: boolean;
  /** 已经抽过签、排过对阵或排过对局。 */
  locked: boolean;
  /** 整个赛制已经锁定，不能再往后接。 */
  frozen: boolean;
  pull: StagePull | null;
  handleProps: StageLinking["handleProps"];
  problemOf: (from: string, to: string) => string | null;
  onSelect: () => void;
}) {
  const problem = pull && pull.from !== card.id ? problemOf(pull.from, card.id) : null;
  const over = pull?.over === card.id && pull.from !== card.id;
  return (
    <>
      <StageChartCard
        card={card}
        selected={selected}
        locked={locked}
        free={freeSeatsText(card)}
        tight
        onSelect={onSelect}
        className={cn(
          problem && "opacity-50",
          over && !problem && "border-primary ring-2 ring-primary/40"
        )}
      />
      {frozen ? null : (
        <CEETournamentLinkButton
          {...handleProps(card.id)}
          name={card.name}
          pulling={pull?.from === card.id}
        />
      )}
      <AnimatePresence>
        {over && problem ? (
          <motion.p
            variants={fadeSwap}
            initial="initial"
            animate="animate"
            exit="exit"
            className="cee-refusal pointer-events-none absolute inset-x-0 mt-1 text-xs text-destructive"
          >
            {problem}
          </motion.p>
        ) : null}
      </AnimatePresence>
    </>
  );
}

export function CEETournamentStageEditor({ draft }: { draft: CEETournamentDraft<StageDraft> }) {
  const { view, entrants } = useCEETournamentScope();
  const wide = useMinWidth("lg");
  const drawn = useMinWidth("md");
  const { value: stages, change, form, revision } = draft;
  // 锁定以后来源、名额与打法都定了；站点管理员点了「强行修改」才又放开。
  const [forcing, setForcing] = useState(false);
  const frozen = view.locked && !forcing;
  const plan = useMemo(() => planCEETournament(stages), [stages]);
  const problems = useMemo(() => stageProblems(stages, plan, entrants), [stages, plan, entrants]);
  const remarks = useMemo(() => stageRemarks(stages), [stages]);
  const cards = useMemo(
    () => [
      ...draftCards(stages, { base: view.rules, plan, problems, remarks }),
      ...(frozen ? [] : [NEW_CARD]),
    ],
    [stages, view.rules, plan, problems, remarks, frozen]
  );
  // 正在改哪个阶段写在地址里：别处的「去改」能直接指过来，刷新也还在。
  const [params, setParams] = useTabSearchParams();
  // 每改一笔都会走到这里：地址没变就不重写，有的浏览器短时间内只许改写一百次。
  const setSelected = (stageId: string) => {
    if (params.get("stage") !== stageId) setParams({ stage: stageId }, { replace: true });
  };
  const [sheet, setSheet] = useState(false);
  // 从别处点过来补名额或改规则时，窄屏先拉开阶段面板；每点一次都算，所以认的是这一次导航。
  const { key, search } = useLocation();
  const seeking = search.includes(SEEDS_FOCUS) || search.includes(RULES_FOCUS) ? key : null;
  const [sought, setSought] = useState<string | null>(null);
  if (seeking && seeking !== sought) {
    setSought(seeking);
    setSheet(true);
  }
  // 不属于哪个阶段的（整个赛程的场数超了）没有卡片可挂，写在图上方。
  const overall = problems.flatMap(({ stageId, message }) => (stageId === null ? [message] : []));
  const alerts = useRef<HTMLDivElement>(null);
  const editor = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();
  const [templates, setTemplates] = useState(false);
  const { origin, capture } = useOriginTracker();

  const stage =
    stages.find(({ id }) => id === params.get("stage")) ??
    stages.find(({ id }) => id === problems[0]?.stageId) ??
    stages[0];
  const locked = new Set(view.stages.flatMap(({ id, locked: fixed }) => (fixed ? [id] : [])));
  const full = stages.length >= LIMITS.stages;
  const matches = cards.reduce((total, card) => total + card.matches, 0);

  const select = (stageId: string) => {
    setSelected(stageId);
    setSheet(true);
  };
  const add = (after?: string) => {
    if (full) return;
    const next = addStage(stages, { after, saved: view.stages });
    change(next.stages);
    select(next.id);
  };
  const problemOf = (from: string, to: string) =>
    to === NEW ? null : linkProblem(stages, from, to);
  const { pull, surface, path, handleProps } = useCEEStageLinking({
    accepts: (from, to) => problemOf(from, to) === null,
    onLink: (from, to) => {
      if (to === NEW) return add(from);
      change(linkStages(stages, from, to));
      select(to);
    },
    onAdd: add,
  });
  const pick = (template: StageDraft) => {
    const next = fromTemplate(template, view.stages);
    change(next);
    if (next[0]) setSelected(next[0].id);
    setTemplates(false);
  };
  const save = async (force?: true) => {
    const done = await form.submit("cee.tournament.stages", {
      tournamentId: view.id,
      revision,
      stages: [...stages],
      force,
    });
    if (!done) return;
    setForcing(false);
    useCEEStore.getState().showToast("赛制已保存", "success");
  };
  const counts = { team: view.teams.length, solo: view.players.length };
  /** 选中这个阶段并滚到它的卡；已经选中的也要滚过去，不属于哪个阶段的看图上方那几句。 */
  const go = (stageId: string | null) => {
    if (stageId) select(stageId);
    const target = stageId
      ? editor.current?.querySelector(`[data-stage="${stageId}"]`)
      : alerts.current;
    target?.scrollIntoView({
      block: "center",
      inline: "nearest",
      behavior: reduced ? "auto" : "smooth",
    });
  };

  if (!stage)
    return (
      <div className="space-y-6 pt-6">
        <div className="space-y-1">
          <h2 className="text-lg font-semibold">从一套常见赛制开始</h2>
          <p className="text-sm text-muted-foreground">挑好后每一处都能再改。</p>
        </div>
        <CEETournamentTemplates counts={counts} onPick={pick} />
        <Button variant="outline" onClick={() => add()}>
          <Plus aria-hidden="true" />
          都不合适，自己从头搭
        </Button>
      </div>
    );

  const current = cards.find(({ id }) => id === stage.id);
  const panel = (
    <CEETournamentStagePanel
      key={stage.id}
      stages={stages}
      stage={stage}
      frozen={frozen}
      problems={current?.problems ?? []}
      remarks={current?.remarks ?? []}
      onChange={(next, { select: following, merge } = {}) => {
        change(next, merge);
        setSelected(following ?? stage.id);
      }}
      onSelect={select}
    />
  );
  return (
    <div>
      <CEETournamentDraftBar
        draft={draft}
        subject="赛制"
        problems={problems.length}
        onSave={() => void save()}
      >
        {frozen ? null : (
          <Button
            variant="ghost"
            size="sm"
            onClick={(event) => {
              capture(event);
              setTemplates(true);
            }}
          >
            <LayoutTemplate aria-hidden="true" />
            换成常见赛制
          </Button>
        )}
        <div className="cee-toolbar-note flex flex-wrap items-center gap-x-1">
          <p className="px-2 text-sm whitespace-nowrap text-muted-foreground tabular-nums">
            {stages.length} 个阶段，最多 {matches} 场
          </p>
          <CEETournamentStageNotes notes={stageNotes(stages, { problems, remarks })} onGo={go} />
        </div>
      </CEETournamentDraftBar>
      <CEETournamentLockBar
        dirty={draft.dirty}
        problems={problems.length}
        forcing={forcing}
        onForcing={setForcing}
      />
      {overall.length ? (
        <div ref={alerts} className="space-y-1 pt-4">
          {overall.map((message) => (
            <FormAlert key={message} className="text-sm">
              {message}
            </FormAlert>
          ))}
        </div>
      ) : null}
      <div ref={editor} className="cee-editor">
        <div className="min-w-0">
          {drawn ? (
            <>
              <StageChartCanvas
                cards={cards}
                label="正在编辑的赛制图"
                className="cee-canvas"
                focused={stage.id}
                onLink={({ to }) => select(to)}
                renderCard={(card) =>
                  card.id === NEW ? (
                    <motion.button
                      type="button"
                      {...optionTappable}
                      disabled={full}
                      onClick={() => add()}
                      className={cn(
                        "flex h-14 w-full cursor-pointer items-center justify-center gap-2 rounded-md border border-dashed font-ui text-sm text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50",
                        pull?.over === NEW && "border-primary text-primary"
                      )}
                    >
                      <Plus aria-hidden="true" className="size-4" />
                      {pull ? "接到新阶段" : "新阶段"}
                    </motion.button>
                  ) : (
                    <EditorCard
                      card={card}
                      selected={card.id === stage.id}
                      locked={locked.has(card.id)}
                      frozen={frozen}
                      pull={pull}
                      handleProps={handleProps}
                      problemOf={problemOf}
                      onSelect={() => select(card.id)}
                    />
                  )
                }
                overlay={
                  <svg
                    ref={surface}
                    aria-hidden="true"
                    className="cee-pull pointer-events-none absolute inset-0 size-full overflow-visible text-primary"
                    fill="none"
                    stroke="currentColor"
                  >
                    {pull ? <motion.path d={path} strokeWidth={1.5} strokeDasharray="5 4" /> : null}
                  </svg>
                }
              />
              <CEETournamentTips inline tips={frozen ? LOOK_TIPS : EDIT_TIPS} className="pb-4" />
            </>
          ) : (
            <CEETournamentStageList
              cards={cards.filter(({ id }) => id !== NEW)}
              selected={stage.id}
              locked={locked}
              frozen={frozen}
              full={full}
              onSelect={select}
              onAdd={add}
            />
          )}
        </div>
        {wide ? (
          <aside aria-label="阶段设置" className="cee-panel scrollbar-hidden border-l">
            <AnimatePresence initial={false} mode="wait">
              <motion.div
                key={stage.id}
                variants={fadeSwap}
                initial="initial"
                animate="animate"
                exit="exit"
              >
                <PresenceBoundary>{panel}</PresenceBoundary>
              </motion.div>
            </AnimatePresence>
          </aside>
        ) : null}
      </div>
      {wide ? null : (
        <Sheet open={sheet} onOpenChange={setSheet} title="阶段设置">
          {panel}
        </Sheet>
      )}
      <CEETournamentForceDialog
        loss={form.loss}
        title="强行改动赛制？"
        description="赛制已经锁定，保存后大家看到的赛程会立刻跟着变。"
        confirmLabel="强行保存"
        busy={form.busy}
        onCancel={form.reset}
        onConfirm={() => void save(true)}
      />
      <Dialog open={templates} onOpenChange={setTemplates} origin={origin}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>换成常见赛制</DialogTitle>
            <DialogDescription>现在这张赛制图会整个换掉，换完还可以撤销。</DialogDescription>
          </DialogHeader>
          <CEETournamentTemplates counts={counts} onPick={pick} />
        </DialogContent>
      </Dialog>
    </div>
  );
}
