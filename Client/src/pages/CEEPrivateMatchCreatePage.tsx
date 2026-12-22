import { useState, type FormEvent } from "react";
import { Link } from "react-router";
import { defaultTeamLabel, normalizedTeamNames } from "@/lib/CEETournamentTeams";
import { CompetitionClueFields } from "@/components/cee/CEEPrivateCompetitionClues";
import { newCompetitionClues, type CompetitionClueKey } from "@/lib/CEEPrivateCompetitionClueModel";
import {
  api,
  privatePath,
  asRecord,
  safeId,
  request,
  formText,
} from "@/lib/CEEPrivateMatchEnrollment";
import {
  PrivateShell,
  FormField,
  Notice,
  TeamNameFields,
} from "@/components/cee/CEEPrivateMatchEnrollmentUI";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/Select";
const modes = {
  duel: "双队对抗",
  teamQualifier: "多队晋级赛",
  individualQualifier: "个人晋级赛",
} as const;
type Mode = keyof typeof modes;
export function CEEPrivateMatchCreatePage() {
  const [mode, setMode] = useState<Mode>("duel");
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState("");
  const [created, setCreated] = useState<string | null>(null);
  const [clueKeys, setClueKeys] = useState<CompetitionClueKey[]>(() => [...newCompetitionClues]);
  const [count, setCount] = useState("3");
  const [labels, setLabels] = useState<string[]>([]);
  const teamCountForMode =
    mode === "duel"
      ? 2
      : mode === "teamQualifier"
        ? Math.max(0, Math.min(12, Math.floor(Number(count)) || 0))
        : 0;
  const names = Array.from(
    { length: teamCountForMode },
    (_, i) => labels[i] ?? defaultTeamLabel(i)
  );
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || created) return;
    const form = new FormData(event.currentTarget);
    const title = formText(form, "title").trim();
    const startAt = new Date(formText(form, "startAt"));
    const endAt = new Date(formText(form, "endAt"));
    const seatLimit = Number(formText(form, "seatLimit"));
    const teamCount = Number(formText(form, "teamCount"));
    if (!title || !Number.isFinite(+startAt) || !Number.isFinite(+endAt) || startAt >= endAt) {
      setNotice("请填写赛事名称，结束时间须晚于开始时间。");
      return;
    }
    const teamNames = normalizedTeamNames(names);
    if (!teamNames || names.length > seatLimit) {
      setNotice("队名不能留空、重复或超过 32 个字符，队伍数不能超过席位数。");
      return;
    }
    setPending(true);
    setNotice("");
    try {
      const result = asRecord(
        await request(api, undefined, {
          title,
          startAt: +startAt,
          endAt: +endAt,
          timeZone: timezone,
          seatLimit,
          mode,
          ...(mode === "teamQualifier" ? { teamCount } : {}),
          ...(teamNames.length ? { teamNames } : {}),
          clueKeys,
        })
      );
      if (!safeId(result?.matchId)) throw new Error("Invalid match response");
      setCreated(result.matchId);
    } catch {
      setNotice("未能创建赛事。请确认当前账号具备建赛权限，或稍后再试。");
    } finally {
      setPending(false);
    }
  }

  return (
    <PrivateShell title="创建比赛" section="锦标赛 · 主办方">
      <Card>
        <CardHeader>
          <CardTitle>赛事报名</CardTitle>
          <CardDescription>
            创建赛程、收集报名、审核与锁定名单。本阶段仅支持赛前管理，不提供比赛运行或转播。
          </CardDescription>
        </CardHeader>
        <CardContent>
          {created ? (
            <div className="grid gap-3">
              <Notice>赛事已创建，可前往审核报名。</Notice>
              <Button asChild>
                <Link to={privatePath + created + "/enrollment"}>管理报名</Link>
              </Button>
            </div>
          ) : (
            <form onSubmit={(event) => void create(event)} className="grid gap-5">
              <FormField id="cee-match-title" label="赛事名称">
                <Input
                  id="cee-match-title"
                  name="title"
                  maxLength={80}
                  required
                  disabled={pending}
                />
              </FormField>
              <FormField id="cee-match-mode" label="比赛模式">
                <Select
                  value={mode}
                  onValueChange={(value) => setMode(value as Mode)}
                  disabled={pending}
                >
                  <SelectTrigger id="cee-match-mode">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(modes).map(([value, label]) => (
                      <SelectItem key={value} value={value}>
                        {label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </FormField>
              <div className="grid gap-4 sm:grid-cols-2">
                <FormField id="cee-match-start" label="开始时间">
                  <Input
                    id="cee-match-start"
                    name="startAt"
                    type="datetime-local"
                    required
                    disabled={pending}
                  />
                </FormField>
                <FormField id="cee-match-end" label="结束时间">
                  <Input
                    id="cee-match-end"
                    name="endAt"
                    type="datetime-local"
                    required
                    disabled={pending}
                  />
                </FormField>
              </div>
              <p className="text-sm text-muted-foreground">时区：{timezone}</p>
              <div className="grid gap-4 sm:grid-cols-2">
                <FormField id="cee-match-seats" label="选手人数上限">
                  <Input
                    id="cee-match-seats"
                    name="seatLimit"
                    type="number"
                    min={mode === "individualQualifier" ? 3 : 2}
                    max={72}
                    defaultValue={8}
                    required
                    disabled={pending}
                  />
                </FormField>
                {mode === "teamQualifier" && (
                  <FormField id="cee-match-teams" label="队伍数量">
                    <Input
                      id="cee-match-teams"
                      name="teamCount"
                      type="number"
                      min={3}
                      max={12}
                      value={count}
                      onChange={(event) => setCount(event.target.value)}
                      required
                      disabled={pending}
                    />
                  </FormField>
                )}
              </div>
              <CompetitionClueFields selected={clueKeys} change={setClueKeys} disabled={pending} />
              {teamCountForMode > 0 && (
                <fieldset className="space-y-3">
                  <legend className="font-semibold">参赛队伍</legend>
                  <p className="text-sm text-muted-foreground">
                    队名用于报名、分队和锁定后的名单。
                  </p>
                  <TeamNameFields
                    names={names}
                    disabled={pending}
                    onChange={(i, v) =>
                      setLabels((prev) => {
                        const next = [...prev];
                        next[i] = v;
                        return next;
                      })
                    }
                  />
                </fieldset>
              )}
              <Button type="submit" disabled={pending}>
                {pending ? "正在创建…" : "创建比赛"}
              </Button>
              <Notice>{notice}</Notice>
            </form>
          )}
        </CardContent>
      </Card>
    </PrivateShell>
  );
}
