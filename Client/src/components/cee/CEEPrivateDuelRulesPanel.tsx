import { useEffect, useId, useRef, useState, type FormEvent } from "react";

import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { SettingRow, SettingsFields } from "@/components/common/room/settings/Layout";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/Select";
import { Switch } from "@/components/ui/Switch";
import { isCEECount, toCEERecord } from "@/lib/CEEPrivateDuelView";

type DuelRules = {
  bestOf?: 1 | 3 | 5;
  resetBPBetweenGames?: boolean;
  seriesPoints: number;
  exactPoints: number;
  matchPoint: number;
  resetBPOnOvertime: boolean;
  overtime: { mode: "race"; target: number } | { mode: "cs" };
};

type RuleDocument = { rules: DuelRules; revision: number; editable: boolean; bestOfLocked?: true };
type RuleDraft = {
  bestOf: 1 | 3 | 5;
  resetBPBetweenGames: boolean;
  seriesPoints: string;
  exactPoints: string;
  matchPoint: string;
  mode: "race" | "cs";
  target: string;
  resetBPOnOvertime: boolean;
};

const fields = [
  ["seriesPoints", "同系列得分", 0, 1000],
  ["exactPoints", "精确命中得分", 1, 1000],
  ["matchPoint", "赛点门槛", 1, 100_000],
] as const;

function within(value: unknown, min: number, max: number): value is number {
  return isCEECount(value) && value >= min && value <= max;
}

function rulesFrom(value: unknown): DuelRules | null {
  const rule = toCEERecord(value);
  const overtime = toCEERecord(rule?.overtime);
  if (
    !rule ||
    (rule.bestOf !== undefined && rule.bestOf !== 1 && rule.bestOf !== 3 && rule.bestOf !== 5) ||
    (rule.resetBPBetweenGames !== undefined && typeof rule.resetBPBetweenGames !== "boolean") ||
    !within(rule.seriesPoints, 0, 1000) ||
    !within(rule.exactPoints, 1, 1000) ||
    !within(rule.matchPoint, 1, 100_000) ||
    rule.exactPoints < rule.seriesPoints ||
    (rule.resetBPOnOvertime !== undefined && typeof rule.resetBPOnOvertime !== "boolean")
  )
    return null;
  const { seriesPoints, exactPoints, matchPoint, resetBPOnOvertime = true } = rule;
  const series =
    rule.bestOf === 3 || rule.bestOf === 5
      ? ({ bestOf: rule.bestOf, resetBPBetweenGames: rule.resetBPBetweenGames === true } as const)
      : {};
  if (overtime?.mode === "cs")
    return {
      ...series,
      seriesPoints,
      exactPoints,
      matchPoint,
      resetBPOnOvertime,
      overtime: { mode: "cs" },
    };
  if (overtime?.mode !== "race" || !within(overtime.target, 1, 1000)) return null;
  return {
    ...series,
    seriesPoints,
    exactPoints,
    matchPoint,
    resetBPOnOvertime,
    overtime: { mode: "race", target: overtime.target },
  };
}

function decodeDocument(value: unknown): RuleDocument | null {
  const row = toCEERecord(value);
  if (!row || !isCEECount(row.revision) || typeof row.editable !== "boolean") return null;
  const rules = rulesFrom(row.rules);
  return rules
    ? {
        rules,
        revision: row.revision,
        editable: row.editable,
        ...(row.bestOfLocked === true ? { bestOfLocked: true as const } : {}),
      }
    : null;
}

function draftFrom(rules: DuelRules): RuleDraft {
  return {
    bestOf: rules.bestOf ?? 1,
    resetBPBetweenGames: rules.resetBPBetweenGames ?? false,
    seriesPoints: String(rules.seriesPoints),
    exactPoints: String(rules.exactPoints),
    matchPoint: String(rules.matchPoint),
    mode: rules.overtime.mode,
    target: rules.overtime.mode === "race" ? String(rules.overtime.target) : "4",
    resetBPOnOvertime: rules.resetBPOnOvertime,
  };
}

function parseDraft(draft: RuleDraft): DuelRules | null {
  const integer = (value: string) => (/^\d+$/u.test(value) ? Number(value) : NaN);
  return rulesFrom({
    bestOf: draft.bestOf,
    resetBPBetweenGames: draft.resetBPBetweenGames,
    seriesPoints: integer(draft.seriesPoints),
    exactPoints: integer(draft.exactPoints),
    matchPoint: integer(draft.matchPoint),
    resetBPOnOvertime: draft.resetBPOnOvertime,
    overtime:
      draft.mode === "race" ? { mode: "race", target: integer(draft.target) } : { mode: "cs" },
  });
}

function ruleEndpoint(matchId: string) {
  return `/api/cee/private-matches/${encodeURIComponent(matchId)}/duel-rules`;
}

function sameRules(left: DuelRules, right: DuelRules) {
  return (
    (left.bestOf ?? 1) === (right.bestOf ?? 1) &&
    (left.resetBPBetweenGames ?? false) === (right.resetBPBetweenGames ?? false) &&
    left.seriesPoints === right.seriesPoints &&
    left.exactPoints === right.exactPoints &&
    left.matchPoint === right.matchPoint &&
    left.resetBPOnOvertime === right.resetBPOnOvertime &&
    left.overtime.mode === right.overtime.mode &&
    (left.overtime.mode === "cs" ||
      (right.overtime.mode === "race" && left.overtime.target === right.overtime.target))
  );
}

async function readRuleDocument(matchId: string, signal: AbortSignal) {
  const response = await fetch(ruleEndpoint(matchId), {
    signal,
    credentials: "same-origin",
    cache: "no-store",
  });
  return response.ok ? decodeDocument(await response.json()) : null;
}

function RulesFields({
  id,
  draft,
  setDraft,
  disabled,
  bestOfLocked,
}: {
  id: string;
  draft: RuleDraft;
  setDraft: (draft: RuleDraft) => void;
  disabled: boolean;
  bestOfLocked?: boolean;
}) {
  return (
    <fieldset disabled={disabled}>
      <SettingsFields>
        <SettingRow label="系列赛赛制" htmlFor={id + "best-of"} disabled={disabled || bestOfLocked}>
          <Select
            value={String(draft.bestOf)}
            disabled={disabled || bestOfLocked}
            onValueChange={(v) => {
              if (v === "1" || v === "3" || v === "5")
                setDraft({ ...draft, bestOf: Number(v) as 1 | 3 | 5 });
            }}
          >
            <SelectTrigger id={id + "best-of"}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="1">BO1 · 单局决胜</SelectItem>
              <SelectItem value="3">BO3 · 三局两胜</SelectItem>
              <SelectItem value="5">BO5 · 五局三胜</SelectItem>
            </SelectContent>
          </Select>
        </SettingRow>
        {draft.bestOf !== 1 ? (
          <SettingRow
            label="小局之间保留作品 BP"
            htmlFor={id + "keep-game-bp"}
            disabled={disabled}
            description="默认保留。关闭后，开始下一小局时清空两队的作品封锁；不改变本小局的加时规则。"
          >
            <Switch
              id={id + "keep-game-bp"}
              checked={!draft.resetBPBetweenGames}
              disabled={disabled}
              onCheckedChange={(keep) => setDraft({ ...draft, resetBPBetweenGames: !keep })}
            />
          </SettingRow>
        ) : null}
        {fields.map(([key, title, min, max]) => (
          <SettingRow key={key} label={title} htmlFor={id + key} disabled={disabled}>
            <Input
              id={id + key}
              className="w-24 text-right tabular-nums"
              type="number"
              min={min}
              max={max}
              step={1}
              value={draft[key]}
              onChange={(event) => setDraft({ ...draft, [key]: event.target.value })}
            />
          </SettingRow>
        ))}
        <SettingRow label="加时方式" htmlFor={id + "overtime"} disabled={disabled}>
          <Select
            value={draft.mode}
            disabled={disabled}
            onValueChange={(mode) => {
              if (mode === "cs" || mode === "race") setDraft({ ...draft, mode });
            }}
          >
            <SelectTrigger id={id + "overtime"}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="race">精确命中竞速</SelectItem>
              <SelectItem value="cs">CS 式加时</SelectItem>
            </SelectContent>
          </Select>
        </SettingRow>
        {draft.mode === "race" ? (
          <SettingRow label="加时命中目标" htmlFor={id + "target"} disabled={disabled}>
            <Input
              id={id + "target"}
              className="w-24 text-right tabular-nums"
              type="number"
              min={1}
              max={1000}
              step={1}
              value={draft.target}
              onChange={(event) => setDraft({ ...draft, target: event.target.value })}
            />
          </SettingRow>
        ) : null}
        <SettingRow
          label="进入加时时清空作品 BP"
          htmlFor={id + "reset-bp"}
          disabled={disabled}
          descriptionId={id + "reset-bp-description"}
          description="两种加时规则均适用。关闭后，常规赛的作品封锁会带入加时；不影响按题数重置或手动重置。"
        >
          <Switch
            id={id + "reset-bp"}
            aria-describedby={id + "reset-bp-description"}
            checked={draft.resetBPOnOvertime}
            disabled={disabled}
            onCheckedChange={(resetBPOnOvertime) => setDraft({ ...draft, resetBPOnOvertime })}
          />
        </SettingRow>
      </SettingsFields>
    </fieldset>
  );
}

function RuleActions({
  valid,
  editable,
  locked,
  changed,
  loading,
  saving,
  discard,
}: {
  valid: boolean;
  editable: boolean;
  locked: boolean;
  changed: boolean;
  loading: boolean;
  saving: boolean;
  discard: () => void;
}) {
  return (
    <>
      {!valid && editable ? (
        <p role="status">请输入有效的整数，精确命中得分不能低于同系列得分。</p>
      ) : null}
      {locked ? <p>比赛规则已锁定。</p> : null}
      {editable ? (
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={!valid || !changed || loading} loading={saving}>
            保存比赛规则
          </Button>
          {changed ? (
            <Button type="button" variant="outline" disabled={saving} onClick={discard}>
              恢复已保存规则
            </Button>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

/** Internal organizer view. Drafts are local until the server accepts the pinned revision. */
interface DuelRulesPanelProps {
  matchId: string;
  locked: boolean;
  starting?: boolean;
  onBlocked: (blocked: boolean) => void;
}

export function CEEPrivateDuelRulesPanel(props: DuelRulesPanelProps) {
  return <DuelRulesPanelSession key={props.matchId} {...props} />;
}

function DuelRulesPanelSession({
  matchId,
  locked,
  starting = false,
  onBlocked,
}: DuelRulesPanelProps) {
  const id = useId();
  const [latest, setLatest] = useState<RuleDocument | null>(null);
  const [draft, setDraft] = useState<RuleDraft | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [notice, setNotice] = useState("");
  const activeSave = useRef<AbortController | null>(null);
  const discardOnLoad = useRef(false);

  useEffect(() => () => activeSave.current?.abort(), []);
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    let disposed = false;
    async function load() {
      try {
        const next = await readRuleDocument(matchId, controller.signal);
        if (disposed) return;
        if (next) {
          setLatest(next);
          const discard = discardOnLoad.current;
          discardOnLoad.current = false;
          setDraft((previous) => (previous && !discard ? previous : draftFrom(next.rules)));
          setConflict(false);
          setNotice("");
        } else {
          setConflict(true);
          setNotice("暂时无法读取比赛规则。");
        }
      } catch {
        if (!disposed) setNotice("暂时无法读取比赛规则。");
      } finally {
        clearTimeout(timer);
        if (!disposed) setLoading(false);
      }
    }
    void load();
    return () => {
      disposed = true;
      controller.abort();
      clearTimeout(timer);
    };
  }, [matchId, locked, attempt]);

  const editable = Boolean(latest?.editable && !locked && !starting && !conflict);
  const parsed = draft ? parseDraft(draft) : null;
  const changed = Boolean(latest && draft && (parsed ? !sameRules(latest.rules, parsed) : true));
  const blocksStart = saving || (!locked && (conflict || (editable && changed)));
  useEffect(() => {
    onBlocked(blocksStart);
    return () => onBlocked(false);
  }, [blocksStart, onBlocked]);

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!editable || !changed || !parsed || !latest || activeSave.current) return;
    const controller = new AbortController();
    const submittedRevision = latest.revision;
    activeSave.current = controller;
    setSaving(true);
    setNotice("");
    const current = () => !controller.signal.aborted && activeSave.current === controller;
    const accepted = (next: RuleDocument | null): next is RuleDocument =>
      !!next && next.revision > submittedRevision && sameRules(next.rules, parsed);
    const adopt = (next: RuleDocument, recovered = false) => {
      setLatest(next);
      setDraft(draftFrom(next.rules));
      setConflict(false);
      setNotice(recovered ? "已向服务器核对，双队规则确已保存。" : "比赛规则已保存。");
    };
    const reconcileUnknown = async () => {
      let next: RuleDocument | null = null;
      try {
        next = await readRuleDocument(
          matchId,
          AbortSignal.any([controller.signal, AbortSignal.timeout(7000)])
        );
      } catch {
        // A failed read does not prove that an interrupted write did not commit.
      }
      if (!current()) return;
      if (accepted(next)) {
        adopt(next, true);
      } else {
        if (next) setLatest(next);
        setConflict(true);
        setNotice("未能确认本次保存。你的草稿仍在，请重新读取服务器规则后再决定是否提交。");
      }
    };
    try {
      const response = await fetch(ruleEndpoint(matchId), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ expectedRevision: submittedRevision, rules: parsed }),
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]),
        credentials: "same-origin",
        cache: "no-store",
      });
      if (!current()) return;
      if (response.ok) {
        const next = decodeDocument(await response.json());
        if (!current()) return;
        if (accepted(next)) adopt(next);
        else await reconcileUnknown();
      } else if (response.status === 409) {
        const error = toCEERecord(await response.json())?.error;
        if (!current()) return;
        setConflict(true);
        setNotice(
          error === "rules_locked"
            ? "比赛规则已锁定，你的草稿仍在，但未保存。"
            : "服务器规则版本已更新。你的草稿仍在，请重新读取后核对。"
        );
      } else if (response.status === 404) {
        setConflict(true);
        setNotice("服务器未接受修改。你的草稿仍在，请重新读取规则后核对。");
      } else {
        await reconcileUnknown();
      }
    } catch {
      if (current()) await reconcileUnknown();
    } finally {
      if (current()) {
        activeSave.current = null;
        setSaving(false);
      }
    }
  };

  const reload = (discard = false) => {
    discardOnLoad.current = discard;
    setLoading(true);
    setAttempt((value) => value + 1);
  };

  return (
    <Card asChild>
      <section aria-label="双队计分规则">
        <CardHeader>
          <CardTitle as="h2">双队计分规则</CardTitle>
          <CardDescription>首题开始后，赛事会锁定本场的计分和加时规则。</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {loading ? <p role="status">正在读取比赛规则…</p> : null}
          {latest && draft ? (
            <form onSubmit={(event) => void save(event)} className="space-y-4">
              <RulesFields
                id={id}
                draft={draft}
                setDraft={setDraft}
                disabled={!editable || saving || loading}
                bestOfLocked={latest.bestOfLocked}
              />
              {latest.bestOfLocked && (
                <p className="text-sm text-muted-foreground">
                  本场 BO 根据赛事对阵阶段锁定，其他规则仍可在首题前修改。
                </p>
              )}
              {changed && (locked || !latest.editable) ? (
                <p role="status">这些是未保存的草稿，比赛仍使用服务器已保存的规则。</p>
              ) : null}
              <RuleActions
                valid={Boolean(parsed)}
                editable={editable}
                locked={locked || !latest.editable}
                changed={changed}
                loading={loading}
                saving={saving}
                discard={() => setDraft(draftFrom(latest.rules))}
              />
            </form>
          ) : null}
          {notice ? (
            <p role="status" className="text-sm text-muted-foreground">
              {notice}
            </p>
          ) : null}
          {!loading && conflict && draft ? (
            <Button type="button" variant="outline" onClick={() => reload()}>
              重新读取并保留草稿
            </Button>
          ) : null}
          {!loading && (!latest || conflict) ? (
            <Button type="button" variant="outline" onClick={() => reload(conflict)}>
              {conflict ? "放弃草稿并重新读取" : "重新读取比赛规则"}
            </Button>
          ) : null}
        </CardContent>
      </section>
    </Card>
  );
}
