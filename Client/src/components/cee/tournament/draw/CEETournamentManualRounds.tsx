import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import type { CEETournamentManualRound, CEETournamentStageView } from "@bakagame/shared";
import { FormAlert } from "@/components/account/FormAlert";
import { Button } from "@/components/ui/Button";
import { CollapsibleRegion } from "@/components/ui/Collapsible";
import { Select, SelectContent, SelectItem, SelectTrigger } from "@/components/ui/Select";
import { useCEETournamentForm } from "@/hooks/UseCEETournamentForm";
import { readoutSwap } from "@/lib/motion/NamedMoves";
import { roundTitles } from "@/lib/tournament/Draws";
import { drawsPlaces, placingTitle } from "@/lib/tournament/Labels";
import { roundBegun, seatable, seatAt, type Seating } from "@/lib/tournament/Placing";
import { useCEEStore } from "@/stores/UseCEEStore";
import { useCEETournamentScope } from "../CEETournamentScope";
import { CEETournamentVoidButton } from "./CEETournamentVoidButton";
import "../CEETournament.css";

/** 一场（或一组）坐着谁：每个位置一个下拉框，选了坐在别处的，两方对调。 */
function Heat({
  title,
  groups,
  group,
  titles,
  pools,
  busy,
  onChange,
}: {
  title: string;
  groups: Seating;
  group: number;
  titles: readonly string[];
  pools: readonly number[];
  busy: boolean;
  onChange: (groups: string[][]) => void;
}) {
  const { entrants } = useCEETournamentScope();
  const nameOf = (id: string) => entrants.get(id)?.name ?? "已离开";
  const choices = seatable(groups, pools, group);
  return (
    <fieldset className="min-w-0 rounded-md border bg-card px-3 pb-3 pt-2 shadow-sm">
      <legend className="sr-only">{title}</legend>
      <p aria-hidden="true" className="pb-2 font-serif text-sm font-semibold">
        {title}
      </p>
      <ol className="space-y-1.5">
        {groups[group]!.map((id, slot) => (
          <li key={slot} className="flex min-w-0 items-center gap-2">
            {groups[group]!.length > 1 ? (
              <span
                aria-hidden="true"
                className="w-4 shrink-0 text-right font-ui text-xs text-muted-foreground tabular-nums"
              >
                {slot + 1}
              </span>
            ) : null}
            <Select
              value={id}
              disabled={busy}
              onValueChange={(next) => onChange(seatAt(groups, [group, slot], next))}
            >
              <SelectTrigger
                aria-label={`${title}第 ${slot + 1} 个位置：${nameOf(id)}`}
                className="h-8 min-w-0"
              >
                <span className="relative min-w-0 flex-1 text-left">
                  <AnimatePresence initial={false} mode="popLayout">
                    <motion.span
                      key={id}
                      variants={readoutSwap}
                      initial="initial"
                      animate="animate"
                      exit="exit"
                      className="block truncate"
                    >
                      {nameOf(id)}
                    </motion.span>
                  </AnimatePresence>
                </span>
              </SelectTrigger>
              <SelectContent>
                {choices.map((other) => {
                  const seat = groups.findIndex((ids) => ids.includes(other));
                  return (
                    <SelectItem key={other} value={other}>
                      {nameOf(other)}
                      {seat === group ? null : (
                        <span className="ml-2 text-xs text-muted-foreground">
                          现在在{titles[seat]}
                        </span>
                      )}
                    </SelectItem>
                  );
                })}
              </SelectContent>
            </Select>
          </li>
        ))}
      </ol>
    </fieldset>
  );
}

/** 没排成的原因；被已经安排的对局挡住时，旁边给直达。 */
function Refusal({ error, blocking }: { error: string; blocking: string | null }) {
  const { openMatch } = useCEETournamentScope();
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 pt-2">
      <FormAlert className="text-sm">{error}</FormAlert>
      {blocking ? (
        <Button
          variant="outline"
          size="xs"
          onClick={(event) => openMatch({ nodeId: null, matchId: blocking }, event)}
        >
          打开那一场
        </Button>
      ) : null}
    </div>
  );
}

/** 怎么在各个位置上坐：战绩相同的才会碰上，或者排的是签位。 */
function seatingHint(stage: CEETournamentStageView, pools: readonly number[]): string | null {
  if (pools.length > 1) return "战绩相同的才会碰上，只能在他们之间对调。";
  return drawsPlaces(stage) ? "排的是签位，一次排完，各轮对手跟着定。" : null;
}

function useSeatingDraft(round: CEETournamentManualRound, reset: () => void) {
  const [draft, setDraft] = useState<Seating | null>(null);
  const [editing, setEditing] = useState(false);
  // 参赛方没变，别的主办方也可能已整轮重排。撤回的是自己刚提交的那轮时保留原座次。
  const order = round.placed ? JSON.stringify(round.groups) : null;
  const [previous, setPrevious] = useState(order);
  if (order !== previous) {
    setPrevious(order);
    if (round.placed || editing) setDraft(null);
    setEditing(false);
    reset();
  }
  const groups = draft ?? round.groups;
  const dirty = draft !== null && JSON.stringify(groups) !== JSON.stringify(round.groups);
  return { groups, dirty, editing, setEditing, setDraft };
}

function Round({
  stage,
  round,
}: {
  stage: CEETournamentStageView;
  round: CEETournamentManualRound;
}) {
  const { view, self } = useCEETournamentScope();
  const { submit, error, blocking, busy, reset } = useCEETournamentForm();
  const { round: key, placed, pools } = round;
  const { groups, dirty, editing, setEditing, setDraft } = useSeatingDraft(round, reset);
  const begun = roundBegun(stage, key, view.matches);
  const open = !placed || editing;
  const hint = seatingHint(stage, pools);
  const title = placingTitle(key, stage);
  const titles = roundTitles(
    stage,
    groups.map(({ length }) => length),
    view.stages
  );
  const place = async (next: Seating | null) => {
    const before = round.groups;
    const done = await submit("cee.tournament.drawPlace", {
      tournamentId: view.id,
      stageId: stage.id,
      round: key,
      groups: next && next.map((ids) => [...ids]),
    });
    if (!done) return;
    // 收回以后还停在刚才那一份上：点错了，再排一次就回来。
    setDraft(next ? null : before);
    setEditing(false);
    useCEEStore.getState().showToast(`${title}${next ? "排好了" : "已收回"}`, "success");
  };
  const status = !placed
    ? "先按种子排了一份，改好后点「排好」，大家才看得到"
    : editing
      ? "保存后，大家看到的对阵跟着变"
      : begun
        ? "已经开打"
        : "已经排好";
  return (
    <li className="border-b py-2.5 last:border-b-0">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="text-sm font-semibold">{title}</span>
        <span className="text-sm text-muted-foreground">{status}</span>
        <span className="ml-auto flex flex-wrap items-center justify-end gap-2">
          {open ? (
            <>
              {placed || dirty ? (
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  onClick={() => {
                    reset();
                    setDraft(null);
                    setEditing(false);
                  }}
                >
                  {placed ? "不改了" : "还原"}
                </Button>
              ) : null}
              <Button
                size="sm"
                disabled={placed && !dirty}
                loading={busy}
                onClick={() => void place(groups)}
              >
                {placed ? "保存" : "排好"}
              </Button>
            </>
          ) : begun ? null : (
            <>
              <Button variant="ghost" size="sm" loading={busy} onClick={() => void place(null)}>
                收回
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => {
                  reset();
                  setDraft(null);
                  setEditing(true);
                }}
              >
                改对阵
              </Button>
            </>
          )}
          {self?.admin && placed && !editing && !busy ? (
            <CEETournamentVoidButton stageId={stage.id} round={key} title={title} />
          ) : null}
        </span>
      </div>
      {error ? <Refusal error={error} blocking={blocking} /> : null}
      <CollapsibleRegion open={open}>
        <div className="space-y-3 pb-1.5 pt-3">
          {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
          <div className="cee-heats grid gap-3">
            {groups.map((_, group) => (
              <Heat
                key={group}
                title={titles[group]!}
                groups={groups}
                group={group}
                titles={titles}
                pools={pools}
                busy={busy}
                onChange={setDraft}
              />
            ))}
          </div>
        </div>
      </CollapsibleRegion>
    </li>
  );
}

/** 主办方亲手排这个阶段的对阵：人齐了的轮次逐轮排，已经开打的只有站点管理员还能动。 */
export function CEETournamentManualRounds({ stage }: { stage: CEETournamentStageView }) {
  const { view, self } = useCEETournamentScope();
  const rounds = stage.manual.filter(
    ({ round }) => self?.admin || !roundBegun(stage, round, view.matches)
  );
  if (!rounds.length) return null;
  return (
    <section aria-label="排对阵" className="font-ui">
      <ul className="rounded-md border border-dashed px-4">
        {rounds.map((round) => (
          // 来的人变了（前面改判、换了种子），照旧的一份改到一半的就不能用了。
          <Round
            key={JSON.stringify([stage.id, round.round, round.pools, round.groups.flat().sort()])}
            stage={stage}
            round={round}
          />
        ))}
      </ul>
    </section>
  );
}
