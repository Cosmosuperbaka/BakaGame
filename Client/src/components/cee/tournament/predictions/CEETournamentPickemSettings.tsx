import { useMemo } from "react";
import { Lock, TriangleAlert, Trophy } from "lucide-react";
import { Link } from "react-router";
import type {
  CEETournamentPickem,
  CEETournamentPickemStage,
  CEETournamentPredictionsView,
  CEETournamentStageView,
} from "@bakagame/shared";
import {
  CEE_TOURNAMENT_COINS as COINS,
  CEE_TOURNAMENT_PURSE as PURSE,
} from "@bakagame/shared/values";
import { SettingSwitchRow } from "@/components/common/room/settings/ChoiceFields";
import { SettingStepper } from "@/components/common/room/settings/NumberFields";
import { Button } from "@/components/ui/Button";
import { CollapsibleRegion } from "@/components/ui/Collapsible";
import { useCEETournamentDraft } from "@/hooks/UseCEETournamentDraft";
import { tournamentManagePath } from "@/lib/tournament/Labels";
import {
  advancingOf,
  COIN_TEXT,
  defaultPickemStage,
  defaultTiers,
  fitPickemStage,
  fitTiers,
  isPickemLocked,
  isStageBegun,
  pickableStages,
  pickCount,
  pickemOf,
  pickemStages,
  type PickemPrediction,
} from "@/lib/tournament/Pickem";
import { useCEEStore } from "@/stores/UseCEEStore";
import { CEETournamentDraftBar } from "../manage/CEETournamentDraftBar";
import { CEETournamentFieldSection } from "../manage/CEETournamentFieldSection";
import { useCEETournamentScope } from "../CEETournamentScope";
import { CEETournamentEmpty } from "../CEETournamentShell";
import { CEETournamentCoin } from "./CEETournamentCoin";

const Warning = ({ children }: { children: string }) => (
  <p role="status" className="flex items-start gap-1.5 text-sm text-warning">
    <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
    {children}
  </p>
);

/** 一个阶段放不放进来，放进来的要挑几个、猜对几个算过。 */
function StageFields({
  stage,
  entry,
  needed,
  prediction,
  onChange,
}: {
  stage: CEETournamentStageView;
  /** 没放进来为 undefined。 */
  entry: CEETournamentPickemStage | undefined;
  /** 不能再去掉阶段的缘由，还能去掉为 null。 */
  needed: string | null;
  /** 已经开着的那一项。 */
  prediction: PickemPrediction | undefined;
  onChange: (entry: CEETournamentPickemStage | null) => void;
}) {
  const { view } = useCEETournamentScope();
  const seats = stage.seats.length;
  const begun = isStageBegun(view, stage.id);
  const advancing = advancingOf(stage, view.stages);
  const kept = entry && needed;
  const note = begun ? (entry ? "已经开打，不能再改" : "已经开打，放不进来了") : kept;
  const shown = entry ?? defaultPickemStage(stage, view.stages);
  const set = (patch: Partial<CEETournamentPickemStage>) =>
    onChange(fitPickemStage({ ...shown, ...patch }, seats));
  const spec = prediction?.spec;
  // 名额变了，挑好的对不上，那个阶段就得重新来过。
  const redo =
    prediction &&
    prediction.backers > 0 &&
    !(
      entry &&
      spec &&
      entry.cut === spec.cut &&
      entry.perfect === spec.perfect &&
      entry.winless === spec.winless
    );
  return (
    <li className="space-y-3 border-b py-4 first:pt-0 last:border-b-0 last:pb-0">
      <SettingSwitchRow
        label={stage.name}
        icon={begun ? Lock : undefined}
        description={note ? `${seats} 方参加；${note}` : `${seats} 方参加`}
        checked={!!entry}
        disabled={begun || !!kept}
        onCheckedChange={(checked) => onChange(checked ? shown : null)}
      />
      <CollapsibleRegion open={!!entry}>
        <div role="group" aria-label={stage.name} className="space-y-3 border-l pl-4">
          <SettingStepper
            label="出线几方"
            value={shown.cut}
            minimum={1}
            maximum={seats - 1}
            disabled={begun}
            onChange={(cut) => set({ cut })}
          />
          {stage.format.kind === "swiss" ? (
            <>
              <SettingStepper
                label="其中全胜"
                value={shown.perfect}
                minimum={0}
                maximum={shown.cut}
                disabled={begun}
                onChange={(perfect) => set({ perfect })}
              />
              <SettingStepper
                label="另外全败"
                value={shown.winless}
                minimum={0}
                maximum={seats - shown.cut}
                disabled={begun}
                onChange={(winless) => set({ winless })}
              />
            </>
          ) : null}
          <SettingStepper
            label="猜对几个算过"
            description={`一共挑 ${pickCount(shown)} 个`}
            value={shown.pass}
            minimum={1}
            maximum={pickCount(shown)}
            disabled={begun}
            onChange={(pass) => set({ pass })}
          />
          {advancing !== null && advancing !== shown.cut ? (
            <Warning>{`这个阶段实际出线 ${advancing} 方，这样设的话按前 ${shown.cut} 名算猜对。`}</Warning>
          ) : null}
        </div>
      </CollapsibleRegion>
      {redo ? (
        <Warning>
          {entry
            ? `名额变了，已经挑好的 ${prediction.backers} 人要重新挑。`
            : `去掉之后，${prediction.backers} 人挑好的会清掉。`}
        </Warning>
      ) : null}
    </li>
  );
}

/** 过几个阶段升到哪一种，级与级之间不能一样。 */
function TierFields({
  value: { tiers, stages },
  locked,
  onChange,
}: {
  value: CEETournamentPickem;
  locked: boolean;
  onChange: (tiers: number[]) => void;
}) {
  return (
    <ul className="space-y-4">
      <li className="flex items-center gap-4">
        <CEETournamentCoin coin="bronze" large decorative className="size-11" />
        <p className="text-sm">
          {COIN_TEXT.bronze}
          <span className="block text-xs text-muted-foreground">参加就有</span>
        </p>
      </li>
      {tiers.map((tier, index) => {
        const coin = COINS[index + 1]!;
        return (
          <li key={coin} className="flex items-center gap-4">
            <CEETournamentCoin coin={coin} large decorative className="size-11" />
            <div className="min-w-0 flex-1">
              <SettingStepper
                label={`升到${COIN_TEXT[coin]}要过`}
                unit="个阶段"
                description={`升上来发 ${PURSE.upgrades[index]} 积分`}
                value={tier}
                minimum={(tiers[index - 1] ?? 0) + 1}
                maximum={(tiers[index + 1] ?? Math.max(1, stages.length) + 1) - 1}
                disabled={locked}
                onChange={(next) =>
                  onChange(tiers.map((entry, at) => (at === index ? next : entry)))
                }
              />
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/** 硬币竞猜的设置：开不开、放哪几个阶段、各要猜对几个、过几个阶段升级。 */
export function CEETournamentPickemSettings({ data }: { data: CEETournamentPredictionsView }) {
  const { view } = useCEETournamentScope();
  const saved = useMemo(() => pickemOf(data), [data]);
  const draft = useCEETournamentDraft(view.id, "pickem", saved, data.revision);
  const { value, change, form, revision } = draft;
  const running = pickemStages(data.predictions, view.stages).filter(({ cancelled }) => !cancelled);
  const locked = isPickemLocked(running);
  // 升级线动不了，去掉阶段就不能少到升不满。
  const top = value?.tiers.at(-1) ?? 0;
  const needed =
    locked && value && value.stages.length <= Math.min(top, saved?.stages.length ?? 0)
      ? `升到${COIN_TEXT[COINS[value.tiers.length]!]}要过 ${top} 个阶段，不能再少`
      : null;
  const stages = pickableStages(view);
  const fresh = stages.filter(({ id }) => !isStageBegun(view, id));
  const problem = value && !value.stages.length ? "至少放一个阶段" : null;
  const toggle = (on: boolean) =>
    change(
      on
        ? (saved ?? {
            tiers: defaultTiers(fresh.length),
            stages: fresh.map((stage) => defaultPickemStage(stage, view.stages)),
          })
        : null
    );
  const setStage = (stageId: string, entry: CEETournamentPickemStage | null) => {
    if (!value) return;
    const known = new Map(value.stages.map((stage) => [stage.stageId, stage]));
    if (entry) known.set(stageId, entry);
    else known.delete(stageId);
    const next = stages.flatMap(({ id }) => known.get(id) ?? []);
    change(
      {
        stages: next,
        tiers:
          locked || next.length === value.stages.length
            ? value.tiers
            : fitTiers(value.tiers, value.stages.length, next.length),
      },
      entry && value.stages.length === next.length ? `stage ${stageId}` : undefined
    );
  };
  const save = async () => {
    const done = await form.submit("cee.tournament.pickem", {
      tournamentId: view.id,
      revision,
      pickem: value,
    });
    if (done)
      useCEEStore.getState().showToast(value ? "硬币竞猜已保存" : "硬币竞猜关掉了", "success");
  };
  if (!saved && !value && !fresh.length)
    return (
      <CEETournamentEmpty
        icon={Trophy}
        action={
          <Button asChild variant="outline">
            <Link to={tournamentManagePath(view.id, "format")}>去看赛制</Link>
          </Button>
        }
      >
        {stages.length
          ? "各阶段都已经开打，这次来不及开硬币竞猜了。"
          : "硬币竞猜要猜每个阶段谁出线。先把赛制排好，这里就能开。"}
      </CEETournamentEmpty>
    );
  return (
    <div>
      <CEETournamentDraftBar
        draft={draft}
        subject="硬币竞猜"
        problems={problem ? 1 : 0}
        onSave={() => void save()}
      >
        <p className="cee-toolbar-note px-2 text-sm text-muted-foreground">
          {problem ?? "和 CS2 Major 的竞猜一样：不押积分，猜过的阶段越多，硬币越高级。"}
        </p>
      </CEETournamentDraftBar>
      <div className="divide-y">
        <CEETournamentFieldSection title="硬币竞猜" hint="开了之后，「立即捡钱」里会多出一页。">
          <SettingSwitchRow
            label="开硬币竞猜"
            description={locked ? "有阶段已经开打，不能再关掉" : undefined}
            checked={!!value}
            disabled={locked}
            onCheckedChange={toggle}
          />
          {!value && running.some(({ backers }) => backers) ? (
            <Warning>关掉之后，大家挑好的都会清掉。</Warning>
          ) : null}
        </CEETournamentFieldSection>
        {value ? (
          <>
            <CEETournamentFieldSection
              title="猜哪几个阶段"
              hint="每个阶段在第一场开打时截止，打完看猜对几个。"
            >
              <ul>
                {stages.map((stage) => (
                  <StageFields
                    key={stage.id}
                    stage={stage}
                    entry={value.stages.find(({ stageId }) => stageId === stage.id)}
                    needed={needed}
                    prediction={running.find(({ spec }) => spec.stageId === stage.id)}
                    onChange={(entry) => setStage(stage.id, entry)}
                  />
                ))}
              </ul>
            </CEETournamentFieldSection>
            <CEETournamentFieldSection
              title="怎么升级"
              hint={locked ? "有阶段已经开打，不能再改。" : "过的阶段越多，硬币越高级。"}
            >
              <TierFields
                value={value}
                locked={locked}
                onChange={(tiers) => change({ ...value, tiers }, "tiers")}
              />
            </CEETournamentFieldSection>
          </>
        ) : null}
      </div>
    </div>
  );
}
