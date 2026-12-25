import { useState } from "react";
import type { CEETournamentPredictionSpec } from "@bakagame/shared";
import { CEE_TOURNAMENT_LIMITS as LIMITS } from "@bakagame/shared/values";
import { FormAlert } from "@/components/account/FormAlert";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/Select";
import { useCEETournamentForm } from "@/hooks/UseCEETournamentForm";
import { parseLine } from "@/lib/tournament/PredictionDraft";
import {
  predictionDetail,
  predictionKey,
  predictionTitle,
  type PredictionContext,
  type SuggestedGroup,
} from "@/lib/tournament/Predictions";
import { useCEEStore } from "@/stores/UseCEEStore";
import { useCEETournamentScope } from "../CEETournamentScope";

type Spec = CEETournamentPredictionSpec;

/** 一项建议：不要的取消勾选；有界线的当场就能改。 */
function Suggestion({
  spec,
  context,
  checked,
  line,
  onCheck,
  onLine,
}: {
  spec: Spec;
  context: PredictionContext;
  checked: boolean;
  /** 正在填的以多少为界；不用填的为 null。 */
  line: string | null;
  onCheck: (checked: boolean) => void;
  onLine: (line: string) => void;
}) {
  const title = predictionTitle(spec, context);
  return (
    <li className="flex min-h-12 flex-wrap items-center gap-x-3 gap-y-1 border-t py-1.5">
      <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3">
        <input
          type="checkbox"
          checked={checked}
          onChange={(event) => onCheck(event.target.checked)}
          className="cee-check size-4 shrink-0 cursor-pointer"
        />
        <span className="min-w-0">
          <span className="block text-sm font-semibold">{title}</span>
          {line === null ? (
            <span className="block text-xs text-muted-foreground tabular-nums">
              {predictionDetail(spec, context)}
            </span>
          ) : null}
        </span>
      </label>
      {line === null ? null : (
        <label className="cee-suggestion-line flex shrink-0 items-center gap-2 whitespace-nowrap text-xs text-muted-foreground">
          以多少为界
          <Input
            value={line}
            inputMode="decimal"
            aria-label={`${title}：以多少为界`}
            aria-invalid={checked && parseLine(line) === null ? true : undefined}
            className="h-8 w-16 text-center tabular-nums"
            onChange={(event) => onLine(event.target.value)}
          />
          猜高于还是低于
        </label>
      )}
    </li>
  );
}

/** 替主办方配好的一组：选一场对局或一个阶段，勾掉不要的，一次开好。 */
export function CEETournamentPredictionSuggest({ groups }: { groups: readonly SuggestedGroup[] }) {
  const { view, entrants } = useCEETournamentScope();
  const context = { view, entrants };
  const [wanted, setWanted] = useState<string | null>(null);
  const [dropped, setDropped] = useState<ReadonlySet<string>>(new Set());
  const [lines, setLines] = useState<ReadonlyMap<string, string>>(new Map());
  const form = useCEETournamentForm(() => {});
  const group = groups.find(({ key }) => key === wanted) ?? groups[0];
  if (!group) return null;
  const chosen = group.specs.filter((spec) => !dropped.has(predictionKey(spec)));
  const lineOf = (spec: Spec) =>
    "line" in spec ? (lines.get(predictionKey(spec)) ?? `${spec.line}`) : null;
  const ready = chosen.flatMap((spec): Spec[] => {
    if (!("line" in spec)) return [spec];
    const line = parseLine(lineOf(spec)!);
    return line === null ? [] : [{ ...spec, line }];
  });
  const blocked =
    !ready.length || ready.length < chosen.length || ready.length > LIMITS.predictionsPerCommand;
  const submit = async () => {
    const done = await form.submit("cee.tournament.predictionCreate", {
      tournamentId: view.id,
      specs: ready,
    });
    if (done) useCEEStore.getState().showToast(`开了 ${ready.length} 项预测`, "success");
  };
  const check = (key: string, on: boolean) => {
    const next = new Set(dropped);
    if (on) next.delete(key);
    else next.add(key);
    setDropped(next);
  };
  return (
    <section
      aria-label="推荐"
      className="rounded-md border border-primary/40 bg-primary/5 px-4 py-3"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 pb-3">
        <h3 className="text-base font-semibold">推荐开这些</h3>
        <Select
          value={group.key}
          onValueChange={(key) => {
            form.reset();
            setWanted(key);
          }}
        >
          <SelectTrigger aria-label="给哪里推荐" className="cee-suggest w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {groups.map(({ key, name }) => (
              <SelectItem key={key} value={key}>
                {name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button
          className="ml-auto"
          loading={form.busy}
          disabled={blocked}
          onClick={() => void submit()}
        >
          {chosen.length ? `开这 ${chosen.length} 项` : "一项都没选"}
        </Button>
      </div>
      <ul className="cee-suggestions">
        {group.specs.map((spec) => {
          const key = predictionKey(spec);
          return (
            <Suggestion
              key={key}
              spec={spec}
              context={context}
              checked={!dropped.has(key)}
              line={lineOf(spec)}
              onCheck={(on) => check(key, on)}
              onLine={(line) => setLines(new Map(lines).set(key, line))}
            />
          );
        })}
      </ul>
      {ready.length < chosen.length ? (
        <FormAlert className="mt-2">以多少为界要填一个数，最多两位小数。</FormAlert>
      ) : null}
      {form.error ? <FormAlert className="mt-2">{form.error}</FormAlert> : null}
    </section>
  );
}
