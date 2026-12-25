import { useId, useState, type ReactNode } from "react";
import { LayoutGroup, motion } from "framer-motion";
import { Check, Plus, TriangleAlert, X } from "lucide-react";
import type { CEETournamentPicks, CEETournamentWalletView } from "@bakagame/shared";
import { Button } from "@/components/ui/Button";
import { useCEETournamentAction } from "@/hooks/UseCEETournamentAction";
import { useCEETournamentPickDraft } from "@/hooks/UseCEETournamentPickDraft";
import { playerRelayout } from "@/lib/motion/Choreography";
import { tappable } from "@/lib/motion/Feedback";
import {
  nextTray,
  NO_PICKS,
  PICK_TRAY_TEXT,
  pickClashes,
  pickHit,
  pickShareText,
  pickTrays,
  trayRule,
  withoutPick,
  type PickTray,
} from "@/lib/tournament/Betting";
import { ownPickOf, pickCount, type OwnPick, type PickemPrediction } from "@/lib/tournament/Pickem";
import { predictionOption } from "@/lib/tournament/Predictions";
import { cn } from "@/lib/Utils";
import { useCEEStore } from "@/stores/UseCEEStore";
import { CEETournamentClosing } from "./CEETournamentClosing";
import { useCEETournamentScope } from "../CEETournamentScope";
import "../CEETournament.css";

/** 参赛方的一张小牌：在下面待选，点了飞进格子里；再点回来。 */
function Tag({
  layoutId,
  name,
  share,
  hit,
  picked = false,
  label,
  onClick,
}: {
  layoutId: string;
  name: string;
  /** 放在格子里的。 */
  picked?: boolean;
  /** 有多少人猜它出线；放进格子里就不写了。 */
  share?: string | null;
  /** 有结果之后猜对没有。 */
  hit?: boolean;
  label: string;
  /** 截止了就不能动。 */
  onClick: (() => void) | null;
}) {
  return (
    <motion.button
      type="button"
      layoutId={layoutId}
      transition={playerRelayout}
      {...(onClick ? tappable : {})}
      disabled={!onClick}
      aria-label={label}
      onClick={onClick ?? undefined}
      className={cn(
        "cee-tag flex w-full items-center gap-2 rounded-md border px-3 text-left",
        onClick && "cursor-pointer shadow-sm hover:border-primary/40",
        // 截止之后，没挑的那些只剩名字；挑了的还在格子里。
        onClick || picked ? "bg-background" : "border-transparent text-muted-foreground",
        hit === true && "border-success/50",
        hit === false && "text-muted-foreground"
      )}
    >
      <span className="min-w-0 flex-1">
        <span
          className={cn(
            "block truncate font-serif text-base leading-tight",
            (onClick || picked) && "font-semibold"
          )}
        >
          {name}
        </span>
        {share ? (
          <span className="block truncate font-ui text-xs text-muted-foreground tabular-nums">
            {share}
          </span>
        ) : null}
      </span>
      {hit === true ? (
        <Check aria-hidden="true" className="size-4 shrink-0 text-success" />
      ) : hit === false ? (
        <X aria-hidden="true" className="size-4 shrink-0" />
      ) : null}
    </motion.button>
  );
}

function Tray({
  tray,
  count,
  rule,
  clashes,
  active,
  filled,
  onActivate,
  children,
}: {
  tray: PickTray;
  count: number;
  /** 怎样才算对。 */
  rule: string;
  /** 首轮就碰上、不可能都对的几方。 */
  clashes: readonly string[];
  active: boolean;
  filled: number;
  /** 截止了就不能再挑。 */
  onActivate: (() => void) | null;
  children: ReactNode;
}) {
  const name = PICK_TRAY_TEXT[tray];
  return (
    <section aria-label={name} className="space-y-2">
      <div className="space-y-0.5 text-xs text-muted-foreground tabular-nums">
        <h4 className="flex items-baseline gap-2">
          <span className="text-sm font-semibold text-foreground">{name}</span>
          <span className="ml-auto">
            {filled} / {count}
          </span>
        </h4>
        {rule ? <p>{rule}</p> : null}
      </div>
      <ul className="cee-tags">
        {children}
        {Array.from({ length: count - filled }, (_, index) => (
          <li key={`empty ${index}`}>
            <button
              type="button"
              disabled={!onActivate}
              aria-pressed={active}
              aria-label={`往「${name}」里挑`}
              onClick={onActivate ?? undefined}
              className={cn(
                "cee-tag flex w-full items-center justify-center rounded-md border border-dashed text-sm text-muted-foreground transition-colors",
                onActivate && "cursor-pointer hover:border-primary/40",
                active && "border-primary/50 bg-primary/5 text-primary"
              )}
            >
              {onActivate ? <Plus aria-hidden="true" className="size-4" /> : "没挑"}
            </button>
          </li>
        ))}
      </ul>
      {clashes.map((clash) => (
        <p key={clash} className="flex items-start gap-1.5 text-xs text-warning">
          <TriangleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
          {clash}
        </p>
      ))}
    </section>
  );
}

/** 截止前说改没改、存没存；有了结果说猜对几个、过没过。 */
function statusText(
  { status, note, spec }: PickemPrediction,
  own: OwnPick | undefined,
  { dirty, saved, missing }: { dirty: boolean; saved: boolean; missing: number }
): string {
  switch (status) {
    case "settled":
      if (!own) return "这个阶段你没参加";
      return own.passed
        ? `猜对 ${own.right} 个，过了`
        : `猜对 ${own.right} 个，还差 ${spec.pass - (own.right ?? 0)} 个`;
    case "void":
      return note ?? "这个阶段作废了";
    case "closed":
      return saved ? "已截止，打完就知道猜对几个" : "已截止";
    default:
      if (dirty) return missing ? `还没保存，还能再挑 ${missing} 个` : "还没保存";
      return saved ? "已保存，截止前都能改" : "没挑满也能先保存";
  }
}

/** 赛事通行证的一个阶段：从候选里挑出谁全胜、谁出线、谁全败，猜对够多就算过。 */
export function CEETournamentPickem({
  prediction,
  late,
  wallet,
}: {
  prediction: PickemPrediction;
  /** 看着它截止的。 */
  late: boolean;
  wallet: CEETournamentWalletView | null;
}) {
  const { view, entrants } = useCEETournamentScope();
  const { run, isPending } = useCEETournamentAction();
  const { spec } = prediction;
  const group = useId();
  const [chosen, setChosen] = useState<PickTray | null>(null);
  const own = ownPickOf(wallet, prediction);
  const saved = own?.picks ?? NO_PICKS;
  const open = prediction.status === "open";
  const decided = prediction.status === "settled";
  const {
    picks,
    dirty,
    edit: change,
    discard,
  } = useCEETournamentPickDraft(view.id, prediction, saved);
  const trays = pickTrays(spec);
  const active = open ? nextTray(trays, picks, chosen) : null;
  const stage = view.stages.find(({ id }) => id === spec.stageId);
  const picked = new Set([...picks.perfect, ...picks.advance, ...picks.winless]);
  const missing = trays.reduce((sum, { tray, count }) => sum + count - picks[tray].length, 0);
  const { cancelled } = prediction;
  const name = cancelled?.place ?? stage?.name ?? "";
  const nameOf = (id: string) => predictionOption(spec, id, { view, entrants, cancelled });
  const clashesIn = (tray: PickTray) =>
    pickClashes(tray, picks[tray], stage).map(
      ({ ids, most }) =>
        `${ids.map((id) => `「${nameOf(id)}」`).join("和")}首轮就碰上，最多对 ${most} 个`
    );
  const edit = (next: CEETournamentPicks) => {
    if (wallet) change(next);
    else useCEEStore.getState().promptLogin();
  };
  const save = () =>
    void run(
      "cee.tournament.pick",
      { tournamentId: view.id, predictionId: prediction.id, picks },
      {
        key: prediction.id,
        onSuccess: () => useCEEStore.getState().showToast("已保存", "success"),
      }
    );
  return (
    <LayoutGroup id={group}>
      <section aria-label={`${name}竞猜`} className="rounded-md border bg-card font-ui">
        <header className="cee-market-head border-b px-4 py-3">
          <div className="min-w-0 flex-1 space-y-0.5">
            <h3 className="font-serif text-lg font-semibold">{name}</h3>
            <p className="text-sm text-muted-foreground tabular-nums">
              挑 {pickCount(spec)} 个，猜对 {spec.pass} 个就算过
            </p>
          </div>
          {decided && own ? (
            <p
              className={cn(
                "flex shrink-0 items-center gap-1.5 font-serif text-lg font-semibold",
                own.passed ? "text-success" : "text-muted-foreground"
              )}
            >
              {own.passed ? (
                <Check aria-hidden="true" className="size-5" />
              ) : (
                <X aria-hidden="true" className="size-5" />
              )}
              {own.passed ? "过了" : "没过"}
            </p>
          ) : (
            <CEETournamentClosing prediction={prediction} late={late} />
          )}
        </header>
        <div className="space-y-5 px-4 py-4">
          <div className="cee-trays" data-trays={trays.length}>
            {trays.map(({ tray, count }) => (
              <Tray
                key={tray}
                tray={tray}
                count={count}
                rule={trayRule(tray, stage, spec)}
                clashes={open ? clashesIn(tray) : []}
                active={active === tray}
                filled={picks[tray].length}
                onActivate={open ? () => setChosen(tray) : null}
              >
                {picks[tray].map((id) => (
                  <li key={id}>
                    <Tag
                      layoutId={id}
                      name={nameOf(id)}
                      picked
                      hit={decided ? pickHit(prediction, tray, id) : undefined}
                      label={open ? `撤下${nameOf(id)}` : nameOf(id)}
                      onClick={
                        open
                          ? () => {
                              setChosen(tray);
                              edit(withoutPick(picks, id));
                            }
                          : null
                      }
                    />
                  </li>
                ))}
              </Tray>
            ))}
          </div>
          <section aria-label="候选" className="space-y-2 border-t pt-4">
            <h4 className="flex items-baseline gap-2 text-sm">
              <span className="shrink-0 font-semibold">候选</span>
              <span className="text-xs text-muted-foreground">
                {open ? (
                  <span className="inline-block">
                    {active
                      ? `点一个，放进「${PICK_TRAY_TEXT[active]}」；`
                      : "都挑好了，点格子里的可以撤下；"}
                  </span>
                ) : null}
                <span className="inline-block tabular-nums">
                  {prediction.backers ? `一共 ${prediction.backers} 人猜过` : "还没有人猜过"}
                </span>
              </span>
            </h4>
            <ul className="cee-tags">
              {prediction.options
                .filter(({ id }) => !picked.has(id))
                .map(({ id, backers }) => {
                  const share = pickShareText(backers, prediction.backers);
                  return (
                    <li key={id}>
                      <Tag
                        layoutId={id}
                        name={nameOf(id)}
                        share={share}
                        label={[active ? `挑${nameOf(id)}` : nameOf(id), share]
                          .filter(Boolean)
                          .join("，")}
                        onClick={
                          active && (() => edit({ ...picks, [active]: [...picks[active], id] }))
                        }
                      />
                    </li>
                  );
                })}
            </ul>
          </section>
        </div>
        <footer className="flex flex-wrap items-center gap-3 border-t px-4 py-3">
          <p aria-live="polite" className="min-w-0 flex-1 text-sm text-muted-foreground">
            {statusText(prediction, own, { dirty, saved: !!own, missing })}
          </p>
          {open && dirty ? (
            <Button variant="ghost" size="sm" onClick={discard}>
              还原
            </Button>
          ) : null}
          {open ? (
            <Button size="sm" disabled={!dirty} loading={isPending(prediction.id)} onClick={save}>
              保存选择
            </Button>
          ) : null}
        </footer>
      </section>
    </LayoutGroup>
  );
}
