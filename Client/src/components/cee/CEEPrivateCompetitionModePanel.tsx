import { useEffect, useId, useRef, useState, type FormEvent } from "react";

import { Badge } from "@/components/ui/Badge";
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
import { isCEECount, toCEERecord } from "@/lib/CEEPrivateDuelView";

const modes = [
  ["duel", "双队对抗"],
  ["teamQualifier", "多队晋级赛"],
  ["individualQualifier", "单人晋级赛"],
] as const;
type Mode = (typeof modes)[number][0];
const requirements: Record<Mode, string> = {
  duel: "须恰好两队，所有选手都需分队。",
  teamQualifier: "须至少三队，所有选手都需分队。",
  individualQualifier: "须至少三个选手席位。",
};
interface Config {
  mode: Mode | null;
  qualifierQuestions: number;
  matchPoint: number;
}
interface Envelope {
  config: Config;
  availableModes: readonly Mode[];
  editable: boolean;
  fixedForRecovery: boolean;
  revision: number;
}
interface Draft {
  mode: Mode | null;
  qualifierQuestions: string;
  matchPoint: string;
}

function isMode(mode: unknown): mode is Mode {
  return modes.some(([key]) => key === mode);
}

function bounded(value: unknown, max: number): value is number {
  return isCEECount(value) && value > 0 && value <= max;
}

function configFrom(raw: unknown): Config | null {
  const input = toCEERecord(raw);
  if (!input) return null;
  const { mode, qualifierQuestions, matchPoint } = input;
  return (isMode(mode) || mode === null) &&
    bounded(qualifierQuestions, 1000) &&
    bounded(matchPoint, 100_000)
    ? { mode, qualifierQuestions, matchPoint }
    : null;
}

function decode(raw: unknown): Envelope | null {
  const input = toCEERecord(raw);
  if (!input) return null;
  const { editable, availableModes, revision, fixedForRecovery } = input;
  const config = configFrom(input.config);
  if (
    !config ||
    typeof editable !== "boolean" ||
    !isCEECount(revision) ||
    !Array.isArray(availableModes) ||
    !availableModes.every(isMode)
  )
    return null;
  if (config.mode && !availableModes.includes(config.mode)) return null;
  if (fixedForRecovery === true && (editable || config.mode === null || config.mode === "duel")) {
    return null;
  }
  return {
    config,
    availableModes,
    editable,
    revision,
    fixedForRecovery: fixedForRecovery === true,
  };
}

function toDraft({ mode, qualifierQuestions, matchPoint }: Config): Draft {
  return { mode, qualifierQuestions: String(qualifierQuestions), matchPoint: String(matchPoint) };
}

function readDraft(draft: Draft, official: Config): Config | null {
  if (draft.mode === "duel") return { ...official, mode: "duel" };
  const integer = (value: string) => (/^\d+$/u.test(value) ? Number(value) : NaN);
  return configFrom({
    mode: draft.mode,
    qualifierQuestions: integer(draft.qualifierQuestions),
    matchPoint: integer(draft.matchPoint),
  });
}

interface FieldsProps {
  draft: Draft;
  availableModes: readonly Mode[];
  setDraft: (draft: Draft) => void;
  disabled: boolean;
}

function UnavailableModes({ available }: { available: readonly Mode[] }) {
  const unavailable = modes.filter(([mode]) => !available.includes(mode));
  if (!unavailable.length) return null;
  return (
    <ul aria-label="暂不可用的比赛模式" className="space-y-1 text-sm text-muted-foreground">
      {unavailable.map(([mode, label]) => (
        <li key={mode}>
          {label}：{requirements[mode]}
        </li>
      ))}
    </ul>
  );
}

function ModeFields({ draft, setDraft, availableModes, disabled }: FieldsProps) {
  const id = useId();
  const isQualifier = draft.mode === "teamQualifier" || draft.mode === "individualQualifier";
  return (
    <fieldset disabled={disabled} className="space-y-4">
      <SettingRow label="比赛模式" htmlFor={id + "mode"} disabled={disabled}>
        <Select
          disabled={disabled}
          value={draft.mode ?? ""}
          onValueChange={(mode) => {
            if (isMode(mode) && availableModes.includes(mode)) setDraft({ ...draft, mode });
          }}
        >
          <SelectTrigger id={id + "mode"}>
            <SelectValue placeholder="选择比赛模式" />
          </SelectTrigger>
          <SelectContent>
            {modes.map(([key, label]) => (
              <SelectItem key={key} value={key} disabled={!availableModes.includes(key)}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </SettingRow>
      <UnavailableModes available={availableModes} />
      {isQualifier ? (
        <>
          <SettingsFields>
            <SettingRow label="预选赛题数" htmlFor={id + "questions"} disabled={disabled}>
              <Input
                id={id + "questions"}
                className="w-24 text-right tabular-nums"
                type="number"
                min={1}
                max={1000}
                step={1}
                value={draft.qualifierQuestions}
                onChange={(event) => setDraft({ ...draft, qualifierQuestions: event.target.value })}
              />
            </SettingRow>
            <SettingRow label="决赛赛点门槛" htmlFor={id + "point"} disabled={disabled}>
              <Input
                id={id + "point"}
                className="w-24 text-right tabular-nums"
                type="number"
                min={1}
                max={100_000}
                step={1}
                value={draft.matchPoint}
                onChange={(event) => setDraft({ ...draft, matchPoint: event.target.value })}
              />
            </SettingRow>
          </SettingsFields>
          <p className="text-sm text-muted-foreground">
            预选赛取前半晋级，人数为奇数时向上取整。决赛积分清零，达到赛点后从下一题起可争冠。
          </p>
        </>
      ) : null}
    </fieldset>
  );
}

function endpoint(matchId: string) {
  return `/api/cee/private-matches/${encodeURIComponent(matchId)}/competition-config`;
}

async function fetchConfig(
  matchId: string,
  signal: AbortSignal,
  submission?: { config: Config; expectedRevision: number }
) {
  const response = await fetch(endpoint(matchId), {
    credentials: "same-origin",
    cache: "no-store",
    signal,
    ...(submission
      ? {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(submission),
        }
      : {}),
  });
  if (!response.ok) return null;
  return decode(await response.json());
}

function FixedQualifierRules({ config }: { config: Config }) {
  const label = config.mode === "teamQualifier" ? "多队晋级赛" : "单人晋级赛";
  return (
    <div className="space-y-3 rounded-md border px-3 py-2">
      <div className="flex flex-wrap items-center gap-2">
        <strong>{label}</strong>
        <Badge variant="subtle">固定赛制</Badge>
      </div>
      <dl className="grid grid-cols-2 gap-3 text-sm">
        <div>
          <dt className="text-muted-foreground">预选赛题数</dt>
          <dd>{config.qualifierQuestions} 题</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">决赛赛点门槛</dt>
          <dd>{config.matchPoint} 分</dd>
        </div>
      </dl>
      <p className="text-sm text-muted-foreground">
        恢复比赛时沿用建赛时的赛制和名单。此处仅供查看。
      </p>
    </div>
  );
}

export function CEEPrivateCompetitionModePanel({
  matchId,
  locked,
  starting,
  onBlocked,
}: {
  matchId: string;
  locked: boolean;
  starting: boolean;
  onBlocked: (blocked: boolean) => void;
}) {
  const [official, setOfficial] = useState<Envelope | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [notice, setNotice] = useState("");
  const pending = useRef<AbortController | null>(null);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      pending.current?.abort();
    };
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    let disposed = false;
    const timeout = setTimeout(() => controller.abort(), 10_000);
    void fetchConfig(matchId, controller.signal)
      .then((current) => {
        if (disposed) return;
        if (!current) throw new Error("Unavailable competition settings");
        setOfficial(current);
        setDraft((previous) =>
          locked && attempt === 0 && previous ? previous : toDraft(current.config)
        );
        setConflict(false);
        setNotice("");
      })
      .catch(() => {
        if (!disposed) setNotice("暂时无法读取比赛模式。");
      })
      .finally(() => {
        clearTimeout(timeout);
        if (!disposed) setLoading(false);
      });
    return () => {
      disposed = true;
      clearTimeout(timeout);
      controller.abort();
    };
  }, [matchId, attempt, locked]);

  const valid = draft && official ? readDraft(draft, official.config) : null;
  const changed = Boolean(
    official && draft && (!valid || JSON.stringify(valid) !== JSON.stringify(official.config))
  );
  const canEdit = Boolean(official?.editable) && !locked && !starting && !conflict;
  const needsMode = official?.config.mode === null;
  const blocksStart = !locked && (saving || conflict || needsMode || changed);
  useEffect(() => {
    onBlocked(blocksStart);
    return () => onBlocked(false);
  }, [blocksStart, onBlocked]);

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!official || !canEdit || !changed || !valid?.mode || pending.current) return;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10_000);
    pending.current = controller;
    setSaving(true);
    setNotice("");
    try {
      const committed = await fetchConfig(matchId, controller.signal, {
        config: valid,
        expectedRevision: official.revision,
      });
      if (!mounted.current) return;
      if (!committed || committed.revision < official.revision) throw new Error("Unconfirmed mode");
      setOfficial(committed);
      setDraft(toDraft(committed.config));
      setNotice("比赛模式已保存。");
    } catch {
      if (mounted.current) {
        setConflict(true);
        setNotice("未能保存比赛模式。你的草稿仍在，可重新读取服务器设置后再改。");
      }
    } finally {
      clearTimeout(timeout);
      pending.current = null;
      if (mounted.current) setSaving(false);
    }
  };

  const reload = () => {
    setLoading(true);
    setAttempt((value) => value + 1);
  };
  return (
    <Card asChild>
      <section aria-label="比赛模式">
        <CardHeader>
          <CardTitle as="h2">比赛模式</CardTitle>
          <CardDescription>确认并保存后，再开始首题。首题开始后不能切换模式。</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {loading ? <p role="status">正在读取比赛模式…</p> : null}
          {official?.fixedForRecovery ? (
            <FixedQualifierRules config={official.config} />
          ) : official && draft ? (
            <form className="space-y-4" onSubmit={(event) => void save(event)}>
              <ModeFields
                draft={locked ? toDraft(official.config) : draft}
                setDraft={setDraft}
                availableModes={official.availableModes}
                disabled={!canEdit || loading || saving}
              />
              <ModeActions
                locked={locked || !official.editable}
                canEdit={canEdit}
                valid={Boolean(valid?.mode)}
                changed={changed}
                busy={loading || saving}
                saving={saving}
                discard={() => setDraft(toDraft(official.config))}
              />
            </form>
          ) : null}
          {notice ? (
            <p role="status" className="text-sm text-muted-foreground">
              {notice}
            </p>
          ) : null}
          {!loading && (!official || conflict) ? (
            <Button variant="outline" onClick={reload}>
              {conflict ? "放弃模式草稿并重新读取" : "重新读取比赛模式"}
            </Button>
          ) : null}
        </CardContent>
      </section>
    </Card>
  );
}

function ModeActions({
  locked,
  canEdit,
  changed,
  valid,
  busy,
  saving,
  discard,
}: {
  locked: boolean;
  canEdit: boolean;
  valid: boolean;
  changed: boolean;
  busy: boolean;
  saving: boolean;
  discard: () => void;
}) {
  if (locked) return <p>比赛模式已锁定。</p>;
  if (!canEdit) return null;
  return (
    <div className="flex flex-wrap gap-2">
      <Button type="submit" disabled={!valid || !changed || busy} loading={saving}>
        保存比赛模式
      </Button>
      {changed ? (
        <Button variant="outline" disabled={busy} onClick={discard}>
          恢复已保存模式
        </Button>
      ) : null}
    </div>
  );
}
